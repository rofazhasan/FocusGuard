package appcontrol

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/focusguard/focusguard/backend/internal/events"
	"github.com/focusguard/focusguard/backend/internal/middleware"
	"github.com/focusguard/focusguard/backend/internal/policies"
	"github.com/focusguard/focusguard/backend/pkg/logger"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type Handler struct {
	db          *sql.DB
	wsHub       *events.Hub
	mu          sync.Mutex
	stoppedApps map[string]string // cleanLowerName -> displayName for apps stopped/hidden via UI
	iconCache   map[string]string // cleanLowerName -> data:image/png;base64,...
}

func NewHandler(db *sql.DB, wsHub *events.Hub) *Handler {
	return &Handler{
		db:          db,
		wsHub:       wsHub,
		stoppedApps: make(map[string]string),
		iconCache:   make(map[string]string),
	}
}

func (h *Handler) getMacAppIcon(appName string) string {
	if runtime.GOOS != "darwin" || appName == "" {
		return ""
	}
	clean := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(appName)), ".app")
	h.mu.Lock()
	if cached, exists := h.iconCache[clean]; exists {
		h.mu.Unlock()
		return cached
	}
	h.mu.Unlock()

	iconDataURI := extractMacAppIconDataURI(appName)
	h.mu.Lock()
	h.iconCache[clean] = iconDataURI
	h.mu.Unlock()
	return iconDataURI
}

func extractMacAppIconDataURI(appName string) string {
	searchRoots := []string{
		"/Applications",
		"/System/Applications",
		"/System/Applications/Utilities",
		"/Applications/Utilities",
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		searchRoots = append(searchRoots, filepath.Join(home, "Applications"))
	}
	var appBundle string
	for _, root := range searchRoots {
		candidate := filepath.Join(root, appName+".app")
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			appBundle = candidate
			break
		}
	}
	if appBundle == "" {
		return ""
	}
	resDir := filepath.Join(appBundle, "Contents", "Resources")
	icnsFiles, _ := filepath.Glob(filepath.Join(resDir, "*.icns"))
	if len(icnsFiles) == 0 {
		return ""
	}
	chosen := icnsFiles[0]
	for _, f := range icnsFiles {
		base := strings.ToLower(filepath.Base(f))
		if strings.Contains(base, "appicon") || strings.Contains(base, "icon") {
			chosen = f
			break
		}
	}
	tmpOut := filepath.Join(os.TempDir(), fmt.Sprintf("fg_icon_%d.png", time.Now().UnixNano()))
	defer os.Remove(tmpOut)
	ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	defer cancel()
	if err := exec.CommandContext(ctx, "sips", "-s", "format", "png", "-z", "48", "48", chosen, "--out", tmpOut).Run(); err != nil {
		return ""
	}
	b, err := os.ReadFile(tmpOut)
	if err != nil || len(b) == 0 {
		return ""
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(b)
}

var protectedApps = map[string]bool{
	"finder":             true,
	"terminal":           true,
	"iterm":              true,
	"iterm2":             true,
	"vs code":            true,
	"visual studio code": true,
	"code":               true,
	"code.exe":           true,
	"xcode":              true,
	"activity monitor":   true,
	"system settings":    true,
	"system preferences": true,
	"focusguard":         true,
	"focusguardapp":      true,
	"explorer.exe":       true,
}

func isProtectedApp(name string) bool {
	clean := strings.TrimSpace(strings.ToLower(name))
	clean = strings.TrimSuffix(clean, ".app")
	return protectedApps[clean]
}

func categorizeApp(name string) string {
	n := strings.ToLower(name)
	switch {
	case strings.Contains(n, "discord") || strings.Contains(n, "slack") || strings.Contains(n, "messages") || strings.Contains(n, "whatsapp") || strings.Contains(n, "telegram"):
		return "Social"
	case strings.Contains(n, "steam") || strings.Contains(n, "roblox") || strings.Contains(n, "minecraft"):
		return "Gaming"
	case strings.Contains(n, "spotify") || strings.Contains(n, "music") || strings.Contains(n, "vlc") || strings.Contains(n, "quicktime"):
		return "Media"
	case strings.Contains(n, "code") || strings.Contains(n, "xcode") || strings.Contains(n, "terminal") || strings.Contains(n, "iterm") || strings.Contains(n, "notes") || strings.Contains(n, "calendar") || strings.Contains(n, "finder"):
		return "Productive"
	case strings.Contains(n, "chrome") || strings.Contains(n, "safari") || strings.Contains(n, "firefox") || strings.Contains(n, "arc"):
		return "Browser"
	default:
		return "Application"
	}
}

func formatDuration(sec int) string {
	if sec <= 0 {
		return "0s"
	}
	if sec < 60 {
		return fmt.Sprintf("%ds", sec)
	}
	hrs := sec / 3600
	mins := (sec % 3600) / 60
	if hrs > 0 {
		return fmt.Sprintf("%dh %dm", hrs, mins)
	}
	return fmt.Sprintf("%dm", mins)
}

func sanitizeAppleScriptStr(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return s
}

func writeJSON(w http.ResponseWriter, status int, payload interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

type RunningAppItem struct {
	Name          string `json:"name"`
	Category      string `json:"category"`
	Icon          string `json:"icon,omitempty"`
	FormattedTime string `json:"formattedTime"`
	TotalSeconds  int    `json:"totalSeconds"`
	IsBlocked     bool   `json:"isBlocked"`
	IsFrontmost   bool   `json:"isFrontmost"`
	IsProtected   bool   `json:"isProtected"`
	PolicyID      string `json:"policyId,omitempty"`
	PolicyName    string `json:"policyName,omitempty"`
	LimitSeconds  int    `json:"limitSeconds"`
}

func detectRunningApps() ([]string, string) {
	if runtime.GOOS != "darwin" {
		return []string{"Google Chrome", "VS Code", "Terminal", "Finder", "Discord"}, "VS Code"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	var frontmost string
	if out, err := exec.CommandContext(ctx, "osascript", "-e",
		`tell application "System Events" to get name of first application process whose frontmost is true`).Output(); err == nil {
		frontmost = strings.TrimSpace(string(out))
	}

	out, err := exec.CommandContext(ctx, "osascript", "-e",
		`tell application "System Events" to get name of (every application process whose background only is false)`).Output()
	if err != nil {
		fallback := []string{"Finder", "Terminal", "Google Chrome", "Notes"}
		if frontmost != "" {
			return append([]string{frontmost}, fallback...), frontmost
		}
		return fallback, "Finder"
	}

	raw := strings.Split(strings.TrimSpace(string(out)), ",")
	seen := make(map[string]bool)
	var apps []string
	for _, part := range raw {
		name := strings.TrimSpace(part)
		if name != "" && !seen[name] {
			seen[name] = true
			apps = append(apps, name)
		}
	}
	return apps, frontmost
}

func (h *Handler) ListRunningApps(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	appNames, frontmost := detectRunningApps()
	today := time.Now().UTC().Format("2006-01-02")

	usageByApp := make(map[string]int)
	type policyMatch struct {
		id           string
		name         string
		limitSeconds int
		mode         string
	}
	policyByApp := make(map[string]policyMatch)
	displayByClean := make(map[string]string)

	if h.db != nil {
		uRows, err := h.db.QueryContext(r.Context(), `
			SELECT LOWER(target_value), COALESCE(SUM(total_duration_seconds), 0)
			FROM usage_aggregates
			WHERE user_id = $1 AND date = $2
			GROUP BY LOWER(target_value)
		`, claims.UserID.String(), today)
		if err == nil {
			defer uRows.Close()
			for uRows.Next() {
				var target string
				var secs int
				if err := uRows.Scan(&target, &secs); err == nil {
					usageByApp[strings.TrimSuffix(strings.TrimSpace(target), ".app")] = secs
				}
			}
		}

		pRows, err := h.db.QueryContext(r.Context(), `
			SELECT p.id, p.name, p.limit_seconds, p.enforcement_mode, pt.target_value
			FROM policies p
			JOIN policy_targets pt ON pt.policy_id = p.id
			WHERE p.user_id = $1 AND p.is_enabled = 1 AND UPPER(pt.target_type) = 'APP'
		`, claims.UserID.String())
		if err == nil {
			defer pRows.Close()
			for pRows.Next() {
				var pid, pname, mode, origTarget string
				var limit int
				if err := pRows.Scan(&pid, &pname, &limit, &mode, &origTarget); err == nil {
					clean := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(origTarget)), ".app")
					policyByApp[clean] = policyMatch{id: pid, name: pname, limitSeconds: limit, mode: mode}
					displayByClean[clean] = strings.TrimSuffix(strings.TrimSpace(origTarget), ".app")
				}
			}
		}
	}

	items := make([]RunningAppItem, 0, len(appNames)+len(policyByApp))
	addedClean := make(map[string]bool)
	for _, name := range appNames {
		clean := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(name)), ".app")
		addedClean[clean] = true
		secs := usageByApp[clean]
		pol, hasPol := policyByApp[clean]
		isBlocked := hasPol && strings.ToUpper(pol.mode) != "ALLOW" && (pol.limitSeconds == 0 || secs >= pol.limitSeconds)

		items = append(items, RunningAppItem{
			Name:          name,
			Category:      categorizeApp(name),
			Icon:          h.getMacAppIcon(name),
			FormattedTime: formatDuration(secs),
			TotalSeconds:  secs,
			IsBlocked:     isBlocked,
			IsFrontmost:   strings.EqualFold(name, frontmost),
			IsProtected:   isProtectedApp(name),
			PolicyID:      pol.id,
			PolicyName:    pol.name,
			LimitSeconds:  pol.limitSeconds,
		})
	}

	// Include stopped/quit apps that still have an active APP shield policy so users can Unblock or Launch them
	for clean, pol := range policyByApp {
		if addedClean[clean] {
			continue
		}
		addedClean[clean] = true
		origName := displayByClean[clean]
		if origName == "" {
			origName = clean
		}
		secs := usageByApp[clean]
		items = append(items, RunningAppItem{
			Name:          origName,
			Category:      categorizeApp(origName) + " (Stopped)",
			Icon:          h.getMacAppIcon(origName),
			FormattedTime: formatDuration(secs),
			TotalSeconds:  secs,
			IsBlocked:     strings.ToUpper(pol.mode) != "ALLOW",
			IsFrontmost:   false,
			IsProtected:   isProtectedApp(origName),
			PolicyID:      pol.id,
			PolicyName:    pol.name,
			LimitSeconds:  pol.limitSeconds,
		})
	}

	// Include recently Quit/Stopped apps from UI without an active policy so they remain Launchable from localhost
	h.mu.Lock()
	stoppedCopy := make(map[string]string, len(h.stoppedApps))
	for k, v := range h.stoppedApps {
		if !addedClean[k] {
			stoppedCopy[k] = v
		}
	}
	h.mu.Unlock()
	for clean, origName := range stoppedCopy {
		secs := usageByApp[clean]
		items = append(items, RunningAppItem{
			Name:          origName,
			Category:      categorizeApp(origName) + " (Stopped)",
			Icon:          h.getMacAppIcon(origName),
			FormattedTime: formatDuration(secs),
			TotalSeconds:  secs,
			IsBlocked:     false,
			IsFrontmost:   false,
			IsProtected:   isProtectedApp(origName),
		})
	}

	sort.SliceStable(items, func(i, j int) bool {
		if items[i].IsBlocked != items[j].IsBlocked {
			return items[i].IsBlocked
		}
		if items[i].IsFrontmost != items[j].IsFrontmost {
			return items[i].IsFrontmost
		}
		return strings.ToLower(items[i].Name) < strings.ToLower(items[j].Name)
	})

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"apps":         items,
		"frontmostApp": frontmost,
	})
}

type ControlAppRequest struct {
	AppName string `json:"appName"`
	Action  string `json:"action"` // HIDE_APP, QUIT_APP, LAUNCH_APP, OPEN_URL, NOTIFY, MUTE_AUDIO, UNMUTE_AUDIO
	URL     string `json:"url"`
	Message string `json:"message"`
}

func (h *Handler) ControlApp(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	var req ControlAppRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request payload"})
		return
	}

	action := strings.ToUpper(strings.TrimSpace(req.Action))
	appName := strings.TrimSpace(req.AppName)

	if (action == "QUIT_APP" || action == "HIDE_APP") && isProtectedApp(appName) {
		if h.db != nil {
			_, _ = h.db.ExecContext(r.Context(), `
				INSERT INTO audit_logs (id, user_id, action, details, timestamp)
				VALUES ($1, $2, 'APP_CONTROL_DENIED', $3, CURRENT_TIMESTAMP)
			`, uuid.New().String(), claims.UserID.String(), fmt.Sprintf("Blocked %s on protected process %s", action, appName))
		}
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": fmt.Sprintf("CORE PROTECTED: '%s' is an essential OS or IDE process and cannot be terminated.", appName),
		})
		return
	}

	details := ""
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	switch action {
	case "HIDE_APP":
		if appName == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "appName is required"})
			return
		}
		if runtime.GOOS == "darwin" {
			script := fmt.Sprintf(`tell application "System Events" to set visible of process "%s" to false`, sanitizeAppleScriptStr(appName))
			_ = exec.CommandContext(ctx, "osascript", "-e", script).Run()
		}
		details = fmt.Sprintf("Hid application window '%s'", appName)

	case "UNHIDE_APP", "RESUME_APP", "UNBLOCK_APP":
		if appName == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "appName is required"})
			return
		}
		cleanTarget := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(appName)), ".app")
		h.mu.Lock()
		delete(h.stoppedApps, cleanTarget)
		h.mu.Unlock()

		var deletedIDs []string
		if h.db != nil {
			rows, qErr := h.db.QueryContext(r.Context(), `
				SELECT p.id FROM policies p
				JOIN policy_targets pt ON pt.policy_id = p.id
				WHERE p.user_id = $1 AND UPPER(pt.target_type) = 'APP' AND LOWER(REPLACE(pt.target_value, '.app', '')) = $2
			`, claims.UserID.String(), cleanTarget)
			if qErr == nil {
				for rows.Next() {
					var pid string
					if err := rows.Scan(&pid); err == nil && pid != "" {
						deletedIDs = append(deletedIDs, pid)
					}
				}
				rows.Close()
			}
			for _, pid := range deletedIDs {
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_assignments WHERE policy_id = $1`, pid)
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_targets WHERE policy_id = $1`, pid)
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policies WHERE id = $1 AND user_id = $2`, pid, claims.UserID.String())
			}
		}
		if len(deletedIDs) > 0 && h.wsHub != nil {
			for _, pid := range deletedIDs {
				h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
					Event:   "POLICY_DELETED",
					Payload: map[string]string{"policyId": pid, "targetValue": appName},
				})
			}
		}
		if runtime.GOOS == "darwin" {
			policies.RestoreMacOSProcesses([]string{appName})
		}
		details = fmt.Sprintf("Restored visibility & unblocked '%s'", appName)

	case "QUIT_APP":
		if appName == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "appName is required"})
			return
		}
		cleanTarget := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(appName)), ".app")
		h.mu.Lock()
		h.stoppedApps[cleanTarget] = strings.TrimSuffix(appName, ".app")
		h.mu.Unlock()
		if runtime.GOOS == "darwin" {
			script := fmt.Sprintf(`tell application "%s" to quit`, sanitizeAppleScriptStr(appName))
			_ = exec.CommandContext(ctx, "osascript", "-e", script).Run()
		}
		details = fmt.Sprintf("Quit application '%s'", appName)

	case "LAUNCH_APP":
		if appName == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "appName is required"})
			return
		}
		cleanTarget := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(appName)), ".app")
		h.mu.Lock()
		delete(h.stoppedApps, cleanTarget)
		h.mu.Unlock()
		if runtime.GOOS == "darwin" {
			if err := exec.CommandContext(ctx, "open", "-a", appName).Run(); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Could not launch '%s'", appName)})
				return
			}
		}
		details = fmt.Sprintf("Launched '%s'", appName)

	case "OPEN_URL":
		parsed, err := url.Parse(strings.TrimSpace(req.URL))
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Valid http/https URL required"})
			return
		}
		if runtime.GOOS == "darwin" {
			_ = exec.CommandContext(ctx, "open", parsed.String()).Run()
		}
		details = fmt.Sprintf("Opened URL %s", parsed.String())

	case "NOTIFY":
		msg := strings.TrimSpace(req.Message)
		if msg == "" {
			msg = "Deep Focus active — stay on track!"
		}
		if runtime.GOOS == "darwin" {
			script := fmt.Sprintf(`display notification "%s" with title "FocusGuard"`, sanitizeAppleScriptStr(msg))
			_ = exec.CommandContext(ctx, "osascript", "-e", script).Run()
		}
		details = "Displayed desktop notification"

	case "MUTE_AUDIO":
		if runtime.GOOS == "darwin" {
			_ = exec.CommandContext(ctx, "osascript", "-e", `set volume with output muted`).Run()
		}
		details = "Muted host audio output"

	case "UNMUTE_AUDIO":
		if runtime.GOOS == "darwin" {
			_ = exec.CommandContext(ctx, "osascript", "-e", `set volume without output muted`).Run()
		}
		details = "Unmuted host audio output"

	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Unsupported app control action"})
		return
	}

	if h.db != nil {
		_, _ = h.db.ExecContext(r.Context(), `
			INSERT INTO audit_logs (id, user_id, action, details, timestamp)
			VALUES ($1, $2, 'APP_CONTROL_EVENT', $3, CURRENT_TIMESTAMP)
		`, uuid.New().String(), claims.UserID.String(), details)
	}

	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "APP_CONTROL_EVENT",
			Payload: map[string]interface{}{
				"action":  action,
				"appName": appName,
				"details": details,
			},
		})
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"success": true,
		"action":  action,
		"details": details,
	})
}

type CreateExtensionRequest struct {
	DeviceID         string `json:"deviceId"`
	DeviceName       string `json:"deviceName"`
	TargetValue      string `json:"targetValue"`
	RequestedMinutes int    `json:"requestedMinutes"`
	Reason           string `json:"reason"`
}

type ExtensionRequestItem struct {
	ID               string    `json:"id"`
	DeviceID         string    `json:"deviceId"`
	DeviceName       string    `json:"deviceName"`
	TargetValue      string    `json:"targetValue"`
	RequestedMinutes int       `json:"requestedMinutes"`
	Reason           string    `json:"reason"`
	Status           string    `json:"status"`
	GrantedMinutes   int       `json:"grantedMinutes"`
	CreatedAt        time.Time `json:"createdAt"`
}

func (h *Handler) CreateTimeExtensionRequest(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	var req CreateExtensionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request payload"})
		return
	}

	if devCtx, hasDev := middleware.GetDeviceClaims(r.Context()); hasDev && devCtx.DeviceID != uuid.Nil {
		if req.DeviceID == "" {
			req.DeviceID = devCtx.DeviceID.String()
		}
	}
	if req.DeviceName == "" {
		req.DeviceName = "Managed Device"
	}
	if req.TargetValue == "" {
		req.TargetValue = "Restricted Target"
	}
	if req.RequestedMinutes <= 0 {
		req.RequestedMinutes = 15
	}

	reqID := uuid.New().String()
	now := time.Now().UTC()

	if h.db != nil {
		_, err := h.db.ExecContext(r.Context(), `
			INSERT INTO time_extension_requests (id, user_id, device_id, device_name, target_value, requested_minutes, reason, status, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', $8)
		`, reqID, claims.UserID.String(), req.DeviceID, req.DeviceName, req.TargetValue, req.RequestedMinutes, req.Reason, now)
		if err != nil {
			logger.Error("Failed saving time extension request", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Database error"})
			return
		}

		_, _ = h.db.ExecContext(r.Context(), `
			INSERT INTO audit_logs (id, user_id, device_id, action, details, timestamp)
			VALUES ($1, $2, $3, 'TIME_EXTENSION_REQUESTED', $4, CURRENT_TIMESTAMP)
		`, uuid.New().String(), claims.UserID.String(), req.DeviceID,
			fmt.Sprintf("%s requested +%dm on %s", req.DeviceName, req.RequestedMinutes, req.TargetValue))
	}

	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "TIME_EXTENSION_REQUEST",
			Payload: map[string]interface{}{
				"id":               reqID,
				"deviceId":         req.DeviceID,
				"deviceName":       req.DeviceName,
				"targetValue":      req.TargetValue,
				"requestedMinutes": req.RequestedMinutes,
				"reason":           req.Reason,
			},
		})
	}

	writeJSON(w, http.StatusCreated, ExtensionRequestItem{
		ID:               reqID,
		DeviceID:         req.DeviceID,
		DeviceName:       req.DeviceName,
		TargetValue:      req.TargetValue,
		RequestedMinutes: req.RequestedMinutes,
		Reason:           req.Reason,
		Status:           "PENDING",
		CreatedAt:        now,
	})
}

func (h *Handler) ListPendingExtensionRequests(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	items := []ExtensionRequestItem{}
	if h.db != nil {
		rows, err := h.db.QueryContext(r.Context(), `
			SELECT id, device_id, device_name, target_value, requested_minutes, COALESCE(reason, ''), status, granted_minutes, created_at
			FROM time_extension_requests
			WHERE user_id = $1 AND status = 'PENDING'
			ORDER BY created_at DESC
		`, claims.UserID.String())
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var item ExtensionRequestItem
				if err := rows.Scan(&item.ID, &item.DeviceID, &item.DeviceName, &item.TargetValue, &item.RequestedMinutes, &item.Reason, &item.Status, &item.GrantedMinutes, &item.CreatedAt); err == nil {
					items = append(items, item)
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, items)
}

type DecideExtensionRequestBody struct {
	Decision       string `json:"decision"` // APPROVE or DENY
	GrantedMinutes int    `json:"grantedMinutes"`
}

func (h *Handler) DecideExtensionRequest(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	reqID := chi.URLParam(r, "id")
	if reqID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Request ID required"})
		return
	}

	var body DecideExtensionRequestBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request payload"})
		return
	}

	decision := strings.ToUpper(strings.TrimSpace(body.Decision))
	status := "DENIED"
	granted := 0
	if decision == "APPROVE" || decision == "APPROVED" {
		status = "APPROVED"
		granted = body.GrantedMinutes
		if granted <= 0 {
			granted = 15
		}
	}

	var deviceID, targetValue string
	if h.db != nil {
		err := h.db.QueryRowContext(r.Context(), `
			SELECT device_id, target_value FROM time_extension_requests
			WHERE id = $1 AND user_id = $2
		`, reqID, claims.UserID.String()).Scan(&deviceID, &targetValue)
		if err == sql.ErrNoRows {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Extension request not found"})
			return
		} else if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Database query error"})
			return
		}

		_, err = h.db.ExecContext(r.Context(), `
			UPDATE time_extension_requests
			SET status = $1, granted_minutes = $2, decided_at = CURRENT_TIMESTAMP
			WHERE id = $3 AND user_id = $4
		`, status, granted, reqID, claims.UserID.String())
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed updating request"})
			return
		}

		if status == "APPROVED" && granted > 0 {
			if targetValue != "" {
				cleanTarget := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(targetValue)), "www.")
				// Remove any device-scoped block policies matching this requested app/website so unlock takes effect immediately
				if deviceID != "" {
					_, _ = h.db.ExecContext(r.Context(), `
						UPDATE policies
						SET is_enabled = 0, version = version + 1, updated_at = CURRENT_TIMESTAMP
						WHERE user_id = $1 AND is_enabled = 1
						  AND id IN (SELECT policy_id FROM policy_assignments WHERE device_id = $2)
						  AND (
							id IN (SELECT policy_id FROM policy_targets WHERE LOWER(REPLACE(target_value, 'www.', '')) = $3)
							OR LOWER(name) LIKE '%' || $3 || '%'
						  )
					`, claims.UserID.String(), deviceID, cleanTarget)
				}
				_, _ = h.db.ExecContext(r.Context(), `
					UPDATE policies
					SET limit_seconds = CASE WHEN limit_seconds = 0 THEN $1 ELSE limit_seconds + $1 END,
					    version = version + 1,
					    updated_at = CURRENT_TIMESTAMP
					WHERE user_id = $2 AND is_enabled = 1 AND id IN (
						SELECT policy_id FROM policy_targets WHERE LOWER(REPLACE(target_value, 'www.', '')) = $3
					)
				`, granted*60, claims.UserID.String(), cleanTarget)
			}
			if deviceID != "" {
				now := time.Now().UTC()
				unlockMsg := fmt.Sprintf("Unlocked by Server (+%dm): %s", granted, targetValue)
				cmdPayload, _ := json.Marshal(map[string]interface{}{
					"reason":         unlockMsg,
					"message":        unlockMsg,
					"grantedMinutes": granted,
					"target":         targetValue,
					"targetValue":    targetValue,
				})
				_, _ = h.db.ExecContext(r.Context(), `
					INSERT INTO remote_commands (id, device_id, issued_by, command_type, payload, issued_at, expires_at, status)
					VALUES ($1, $2, $3, 'UNLOCK_DEVICE', $4, $5, $6, 'DISPATCHED')
				`, uuid.New().String(), deviceID, claims.UserID.String(), string(cmdPayload), now, now.Add(time.Duration(granted)*time.Minute))
				if targetValue != "" {
					_, _ = h.db.ExecContext(r.Context(), `
						INSERT INTO remote_commands (id, device_id, issued_by, command_type, payload, issued_at, expires_at, status)
						VALUES ($1, $2, $3, 'RESUME_APP', $4, $5, $6, 'DISPATCHED')
					`, uuid.New().String(), deviceID, claims.UserID.String(), string(cmdPayload), now, now.Add(time.Duration(granted)*time.Minute))
				}
				_, _ = h.db.ExecContext(r.Context(), `
					UPDATE devices SET protection_state = 'PROTECTED', policy_version = policy_version + 1 WHERE id = $1 AND user_id = $2
				`, deviceID, claims.UserID.String())
			}
		}

		_, _ = h.db.ExecContext(r.Context(), `
			INSERT INTO audit_logs (id, user_id, device_id, action, details, timestamp)
			VALUES ($1, $2, $3, 'TIME_EXTENSION_DECIDED', $4, CURRENT_TIMESTAMP)
		`, uuid.New().String(), claims.UserID.String(), deviceID,
			fmt.Sprintf("%s %s (+%dm) for %s", status, reqID, granted, targetValue))
	}

	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "TIME_EXTENSION_DECIDED",
			Payload: map[string]interface{}{
				"id":             reqID,
				"deviceId":       deviceID,
				"targetValue":    targetValue,
				"status":         status,
				"grantedMinutes": granted,
			},
		})
		if status == "APPROVED" {
			h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
				Event:   "POLICY_UPDATED",
				Payload: map[string]interface{}{"reason": "TIME_EXTENSION_GRANTED"},
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"id":             reqID,
		"status":         status,
		"grantedMinutes": granted,
	})
}
