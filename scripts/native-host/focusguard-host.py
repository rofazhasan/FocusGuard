#!/usr/bin/env python3
"""
FocusGuard Chrome/Firefox Native Messaging Host.
Automatically starts and supervises the local Go backend (:8080) and Web Command Center (:3001)
whenever the browser extension runs and the external server is not already up.
"""

import fcntl
import json
import os
import shutil
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request

HOST_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(HOST_DIR, "..", ".."))
PIDS_DIR = os.path.join(REPO_ROOT, ".pids")
LOCK_PATH = os.path.join(PIDS_DIR, "autostart.lock")


def augmented_env():
    env = os.environ.copy()
    extra_paths = [
        "/usr/local/bin",
        "/usr/local/go/bin",
        "/opt/homebrew/bin",
        os.path.expanduser("~/go/bin"),
        "/usr/bin",
        "/bin",
        "/usr/sbin",
        "/sbin",
    ]
    existing = env.get("PATH", "")
    parts = [p for p in extra_paths + existing.split(":") if p]
    deduped = []
    for p in parts:
        if p not in deduped:
            deduped.append(p)
    env["PATH"] = ":".join(deduped)

    # Load backend/.env if present
    env_file = os.path.join(REPO_ROOT, "backend", ".env")
    if os.path.isfile(env_file):
        try:
            with open(env_file, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    k = k.strip()
                    v = v.strip().strip('"').strip("'")
                    if k and k not in env:
                        env[k] = v
        except Exception:
            pass
    return env


def is_http_healthy(url, timeout=0.6):
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return 200 <= resp.status < 300
    except Exception:
        return False


def wait_until_healthy(url, timeout_sec=6.0):
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if is_http_healthy(url, timeout=0.5):
            return True
        time.sleep(0.15)
    return is_http_healthy(url, timeout=0.5)


def find_executable(name, env):
    return shutil.which(name, path=env.get("PATH", ""))


def ensure_backend(env):
    if is_http_healthy("http://127.0.0.1:8080/health"):
        return True, False, None

    backend_dir = os.path.join(REPO_ROOT, "backend")
    bin_dir = os.path.join(backend_dir, "bin")
    bin_path = os.path.join(bin_dir, "server")
    os.makedirs(bin_dir, exist_ok=True)

    if not os.path.isfile(bin_path) or not os.access(bin_path, os.X_OK):
        go_bin = find_executable("go", env)
        if not go_bin:
            return False, False, "Go binary not found to build backend/bin/server"
        try:
            subprocess.run(
                [go_bin, "build", "-o", bin_path, "cmd/server/main.go"],
                cwd=backend_dir,
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                check=True,
                timeout=60,
            )
        except Exception as e:
            return False, False, f"Failed building backend: {e}"

    log_path = os.path.join(PIDS_DIR, "backend.log")
    pid_path = os.path.join(PIDS_DIR, "backend.pid")
    try:
        log_file = open(log_path, "ab")
        proc = subprocess.Popen(
            [bin_path],
            cwd=backend_dir,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log_file,
            stderr=log_file,
            start_new_session=True,
            close_fds=True,
        )
        log_file.close()
        with open(pid_path, "w", encoding="utf-8") as pf:
            pf.write(str(proc.pid) + "\n")
    except Exception as e:
        return False, False, f"Failed launching backend: {e}"

    ok = wait_until_healthy("http://127.0.0.1:8080/health", timeout_sec=7.0)
    return ok, True, None if ok else "Backend started but /health did not respond in time"


def ensure_web(env):
    if is_http_healthy("http://127.0.0.1:3001/api/lan-info"):
        return True, False, None

    node_bin = find_executable("node", env)
    if not node_bin:
        return False, False, "Node.js binary not found for apps/web/server.js"

    web_dir = os.path.join(REPO_ROOT, "apps", "web")
    server_js = os.path.join(web_dir, "server.js")
    if not os.path.isfile(server_js):
        return False, False, "apps/web/server.js not found"

    web_env = env.copy()
    web_env.setdefault("PORT", "3001")

    log_path = os.path.join(PIDS_DIR, "web.log")
    pid_path = os.path.join(PIDS_DIR, "web.pid")
    try:
        log_file = open(log_path, "ab")
        proc = subprocess.Popen(
            [node_bin, server_js],
            cwd=web_dir,
            env=web_env,
            stdin=subprocess.DEVNULL,
            stdout=log_file,
            stderr=log_file,
            start_new_session=True,
            close_fds=True,
        )
        log_file.close()
        with open(pid_path, "w", encoding="utf-8") as pf:
            pf.write(str(proc.pid) + "\n")
    except Exception as e:
        return False, False, f"Failed launching web dashboard: {e}"

    ok = wait_until_healthy("http://127.0.0.1:3001/api/lan-info", timeout_sec=5.0)
    return ok, True, None if ok else "Web dashboard started but :3001 did not respond in time"


def ensure_server():
    os.makedirs(PIDS_DIR, exist_ok=True)
    env = augmented_env()
    with open(LOCK_PATH, "w", encoding="utf-8") as lock_f:
        fcntl.flock(lock_f, fcntl.LOCK_EX)
        try:
            backend_ok, backend_started, backend_err = ensure_backend(env)
            web_ok, web_started, web_err = ensure_web(env)
            return {
                "ok": bool(backend_ok),
                "backendUp": bool(backend_ok),
                "webUp": bool(web_ok),
                "startedBackend": bool(backend_started),
                "startedWeb": bool(web_started),
                "apiOrigin": "http://localhost:8080",
                "webOrigin": "http://localhost:3001",
                "error": "; ".join([e for e in (backend_err, web_err) if e]) or None,
            }
        finally:
            fcntl.flock(lock_f, fcntl.LOCK_UN)


def read_native_message():
    raw_len = sys.stdin.buffer.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len <= 0 or msg_len > 1024 * 1024:
        return None
    payload = sys.stdin.buffer.read(msg_len)
    if not payload:
        return None
    return json.loads(payload.decode("utf-8"))


def write_native_message(obj):
    encoded = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


def main():
    if "--ensure" in sys.argv:
        res = ensure_server()
        print(json.dumps(res))
        sys.exit(0 if res.get("ok") else 1)

    msg = read_native_message()
    if msg is None:
        return
    action = str(msg.get("action", "ENSURE_SERVER")).upper()
    if action == "PING":
        write_native_message({
            "ok": True,
            "backendUp": is_http_healthy("http://127.0.0.1:8080/health"),
            "webUp": is_http_healthy("http://127.0.0.1:3001/api/lan-info"),
            "apiOrigin": "http://localhost:8080",
            "webOrigin": "http://localhost:3001",
        })
        return

    res = ensure_server()
    write_native_message(res)


if __name__ == "__main__":
    main()
