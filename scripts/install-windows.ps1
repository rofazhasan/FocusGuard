# FocusGuard — 1-Click Production Setup (Windows 10/11 PowerShell)
# Usage: powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PidsDir = Join-Path $RepoRoot ".pids"
New-Item -ItemType Directory -Force -Path $PidsDir | Out-Null

Write-Host "=======================================================================" -ForegroundColor Cyan
Write-Host "  FOCUSGUARD — 1-CLICK PRODUCTION SETUP (WINDOWS 10/11)                " -ForegroundColor Cyan
Write-Host "=======================================================================" -ForegroundColor Cyan

# 1. Build Go Backend
Write-Host "`n[1/5] Building Go Backend (backend\bin\server.exe)..." -ForegroundColor Blue
$BackendDir = Join-Path $RepoRoot "backend"
New-Item -ItemType Directory -Force -Path (Join-Path $BackendDir "bin") | Out-Null
Push-Location $BackendDir
go build -o bin\server.exe cmd\server\main.go
Pop-Location
Write-Host "  OK: backend\bin\server.exe built." -ForegroundColor Green

# 2. Register Chrome & Edge Native Messaging Host (Auto-Starts Local Server)
Write-Host "`n[2/5] Registering Chrome & Edge Native Messaging Auto-Start Host..." -ForegroundColor Blue
$NativeDir = Join-Path $RepoRoot "scripts\native-host"
$HostBat = Join-Path $NativeDir "focusguard-host.bat"
$HostPy = Join-Path $NativeDir "focusguard-host.py"
"@echo off`r`npython `"$HostPy`" %*" | Set-Content -Encoding ASCII $HostBat

$ManifestPath = Join-Path $NativeDir "com.focusguard.host.win.json"
@{
    name = "com.focusguard.host"
    description = "FocusGuard Auto-Start Local Server Host"
    path = $HostBat
    type = "stdio"
    allowed_origins = @("chrome-extension://jnpljfmmmfopepjdgfipnmeicopamffl/")
} | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 $ManifestPath

foreach ($RegBase in @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.focusguard.host",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.focusguard.host",
    "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.focusguard.host"
)) {
    New-Item -Path $RegBase -Force | Out-Null
    Set-ItemProperty -Path $RegBase -Name "(Default)" -Value $ManifestPath
}
Write-Host "  OK: Chrome, Edge & Brave Native Messaging registered." -ForegroundColor Green

# 3. Build Windows Native Agent (if .NET SDK available)
Write-Host "`n[3/5] Checking Windows Agent (.NET)..." -ForegroundColor Blue
$WinAgentProj = Join-Path $RepoRoot "apps\windows-agent\FocusGuard.Windows.csproj"
if ((Get-Command dotnet -ErrorAction SilentlyContinue) -and (Test-Path $WinAgentProj)) {
    dotnet build $WinAgentProj -c Release --nologo | Out-Null
    Write-Host "  OK: FocusGuard Windows Agent compiled." -ForegroundColor Green
} else {
    Write-Host "  Skipped: .NET SDK not installed (Web + Extension + Backend still work 100%)." -ForegroundColor Yellow
}

# 4. Register Startup Auto-Launch (Scheduled Task)
Write-Host "`n[4/5] Configuring Windows Login Auto-Start..." -ForegroundColor Blue
try {
    $Action = New-ScheduledTaskAction -Execute "pythonw.exe" -Argument "`"$HostPy`" --ensure" -WorkingDirectory $RepoRoot
    $Trigger = New-ScheduledTaskTrigger -AtLogOn
    Register-ScheduledTask -TaskName "FocusGuardServerAutoStart" -Action $Action -Trigger $Trigger -Force | Out-Null
    Write-Host "  OK: Windows login auto-start registered." -ForegroundColor Green
} catch {
    Write-Host "  Note: Scheduled task registration skipped (run as standard user)." -ForegroundColor Yellow
}

# 5. Start Backend (:8080) & Web Command Center (:3001)
Write-Host "`n[5/5] Starting FocusGuard Services (:8080 & :3001)..." -ForegroundColor Blue
Start-Process -FilePath (Join-Path $BackendDir "bin\server.exe") -WorkingDirectory $BackendDir -WindowStyle Hidden
$env:PORT = "3001"
Start-Process -FilePath "node" -ArgumentList (Join-Path $RepoRoot "apps\web\server.js") -WorkingDirectory (Join-Path $RepoRoot "apps\web") -WindowStyle Hidden
Start-Sleep -Seconds 2

$LanIp = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notmatch "Loopback|vEthernet|WSL" -and $_.IPAddress -notlike "169.254.*" } | Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $LanIp) { $LanIp = "127.0.0.1" }

Write-Host "`n=======================================================================" -ForegroundColor Green
Write-Host "  FOCUSGUARD WINDOWS SETUP COMPLETE!                                   " -ForegroundColor Green
Write-Host "=======================================================================" -ForegroundColor Green
Write-Host "  Web Command Center : http://localhost:3001" -ForegroundColor Cyan
Write-Host "  Android APK (Phone): http://${LanIp}:3001/download/android" -ForegroundColor Cyan
Write-Host "  Chrome Extension   : Load unpacked -> $RepoRoot\apps\extension" -ForegroundColor Cyan
Write-Host "=======================================================================" -ForegroundColor Green

Start-Process "http://localhost:3001"
