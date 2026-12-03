package collector

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/focusguard/focusguard/backend/internal/events"
	"github.com/focusguard/focusguard/backend/internal/policies"
	"github.com/focusguard/focusguard/backend/pkg/logger"
	"github.com/google/uuid"
)

type ActivityCollector struct {
	db                   *sql.DB
	evaluator            *policies.Evaluator
	wsHub                *events.Hub
	userID               uuid.UUID
	deviceID             uuid.UUID
	interval             time.Duration
	stopChan             chan struct{}
	mu                   sync.Mutex
	isRunning            bool
	lastTarget           string
	lastSampleTime       time.Time
	gracePeriodStartedAt time.Time
	activeBrowserName    string
	browserGraceActive   bool
}

func NewActivityCollector(db *sql.DB, evaluator *policies.Evaluator, wsHub *events.Hub, userID, deviceID uuid.UUID) *ActivityCollector {
	return &ActivityCollector{
		db:        db,
		evaluator: evaluator,
		wsHub:     wsHub,
		userID:    userID,
		deviceID:  deviceID,
		interval:  3 * time.Second,
		stopChan:  make(chan struct{}),
	}
}

func (c *ActivityCollector) SetUserAndDevice(userID, deviceID uuid.UUID) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.userID = userID
	c.deviceID = deviceID
}

func (c *ActivityCollector) Start() {
	c.mu.Lock()
	if c.isRunning {
		c.mu.Unlock()
		return
	}
	c.isRunning = true
	c.lastSampleTime = time.Now()
	c.mu.Unlock()

	logger.Info("Starting Real macOS Activity Collector daemon with Extension Watchdog", "platform", runtime.GOOS, "interval", c.interval)
	go c.runLoop()
}

func (c *ActivityCollector) Stop() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.isRunning {
		return
	}
	c.isRunning = false
	close(c.stopChan)
	logger.Info("Stopped macOS Activity Collector daemon")
}

func (c *ActivityCollector) runLoop() {
	ticker := time.NewTicker(c.interval)
	defer ticker.Stop()

	for {
		select {
		case <-c.stopChan:
			return
		case now := <-ticker.C:
			c.sampleAndRecord(now)
		}
	}
}

func (c *ActivityCollector) sampleAndRecord(now time.Time) {
	if runtime.GOOS != "darwin" {
		return // macOS specific activity sampling
	}

	appName := c.detectFrontmostApp()
	target := c.detectActiveTarget(appName)

	c.mu.Lock()
	userID := c.userID
	deviceID := c.deviceID
	c.mu.Unlock()

	if userID == uuid.Nil {
		return
	}

	// 1. Anti-Tamper Watchdog: Check if extension is installed when browser is running
	if appName != "" {
		c.checkExtensionWatchdog(appName, now, userID)
	}

	if target == "" {
		c.mu.Lock()
		c.lastSampleTime = now
		c.mu.Unlock()
		return
	}

	c.mu.Lock()
	elapsed := int(now.Sub(c.lastSampleTime).Seconds())
	if elapsed <= 0 {
		elapsed = int(c.interval.Seconds())
	}
	if elapsed > 15 {
		elapsed = int(c.interval.Seconds()) // Cap in case of sleep/wake
	}
	c.lastSampleTime = now
	c.lastTarget = target
	c.mu.Unlock()

	if userID == uuid.Nil {
		return
	}

	todayStr := now.UTC().Format("2006-01-02")

	// Record in database
	if c.db != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()

		// Update host device active_target & last_seen_at
		_, _ = c.db.ExecContext(ctx, `UPDATE devices SET last_seen_at = CURRENT_TIMESTAMP, status = 'ACTIVE', active_target = $1 WHERE id = $2`, target, deviceID.String())

		normTarget := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(target)), "www.")
		upsertQ := `INSERT INTO usage_aggregates (id, user_id, device_id, target_value, date, total_duration_seconds, updated_at)
		            VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
		            ON CONFLICT (user_id, device_id, target_value, date)
		            DO UPDATE SET total_duration_seconds = CASE
		                WHEN usage_aggregates.total_duration_seconds + EXCLUDED.total_duration_seconds > 86400 THEN 86400
		                ELSE usage_aggregates.total_duration_seconds + EXCLUDED.total_duration_seconds
		            END,
		                           updated_at = CURRENT_TIMESTAMP`
		recordID := uuid.New().String()
		_, err := c.db.ExecContext(ctx, upsertQ, recordID, userID.String(), deviceID.String(), normTarget, todayStr, elapsed)
		if err != nil {
			logger.Error("Collector error updating aggregate", "error", err)
		}

		// Evaluate policies for this target
		var currentTotal int
		queryTotal := `SELECT COALESCE(SUM(total_duration_seconds), 0) FROM usage_aggregates WHERE user_id = $1 AND date = $2 AND LOWER(target_value) = LOWER($3)`
		_ = c.db.QueryRowContext(ctx, queryTotal, userID.String(), todayStr, target).Scan(&currentTotal)

		policyQ := `SELECT p.id, p.name, p.limit_seconds, p.enforcement_mode, p.is_enabled, pt.target_type, pt.target_value
		            FROM policies p
		            JOIN policy_targets pt ON p.id = pt.policy_id
		            WHERE p.user_id = $1 AND p.is_enabled = 1`
		prows, err := c.db.QueryContext(ctx, policyQ, userID.String())
		if err == nil {
			defer prows.Close()
			for prows.Next() {
				var pIDStr string
				var p policies.Policy
				var pt policies.PolicyTarget
				var isEnabledInt int
				if err := prows.Scan(&pIDStr, &p.Name, &p.LimitSeconds, &p.EnforcementMode, &isEnabledInt, &pt.TargetType, &pt.TargetValue); err == nil {
					p.ID, _ = uuid.Parse(pIDStr)
					p.IsEnabled = (isEnabledInt == 1)
					if c.evaluator.IsTargetMatched(pt, target) && c.evaluator.IsLimitExceeded(p, currentTotal) {
						// Enforce native macOS App Shield if target is a desktop application
						if strings.EqualFold(string(pt.TargetType), "APP") && appName != "" && strings.EqualFold(appName, target) {
							c.enforceMacOSAppShield(appName, p.Name)
						}

						// Record blocked event
						_, _ = c.db.ExecContext(ctx, `INSERT INTO blocked_events (id, user_id, device_id, policy_id, target_value, timestamp) VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
							uuid.New().String(), userID.String(), deviceID.String(), p.ID.String(), target)

						// Limit reached! Broadcast event
						if c.wsHub != nil {
							c.wsHub.BroadcastToUser(userID, events.EventMessage{
								Event: "LIMIT_REACHED",
								Payload: map[string]interface{}{
									"policyId":     p.ID,
									"targetValue":  target,
									"currentUsage": currentTotal,
									"limitSeconds": p.LimitSeconds,
									"policyName":   p.Name,
								},
							})
						}
					}
				}
			}
		}

		// Broadcast real-time usage tick to active web/clients
		if c.wsHub != nil {
			c.wsHub.BroadcastToUser(userID, events.EventMessage{
				Event: "USAGE_TICK",
				Payload: map[string]interface{}{
					"targetValue":     target,
					"durationSeconds": elapsed,
					"currentTotal":    currentTotal,
					"timestamp":       now.Unix(),
				},
			})
		}
	}
}

func (c *ActivityCollector) detectFrontmostApp() string {
	cmdApp := exec.Command("osascript", "-e", `tell application "System Events" to get name of first application process whose frontmost is true`)
	outApp, err := cmdApp.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(outApp))
}

// detectChromeFocusGuardExtensionStatus inspects real macOS browser profiles on disk so sleeping MV3 workers never cause false kills,
// and genuinely deleted/disabled extensions ARE caught immediately.
func detectChromeFocusGuardExtensionStatus(appName string) string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "UNKNOWN"
	}
	var baseDir string
	switch appName {
	case "Google Chrome":
		baseDir = filepath.Join(home, "Library", "Application Support", "Google", "Chrome")
	case "Brave Browser":
		baseDir = filepath.Join(home, "Library", "Application Support", "BraveSoftware", "Brave-Browser")
	case "Microsoft Edge":
		baseDir = filepath.Join(home, "Library", "Application Support", "Microsoft Edge")
	case "Arc":
		baseDir = filepath.Join(home, "Library", "Application Support", "Arc", "User Data")
	case "Chromium":
		baseDir = filepath.Join(home, "Library", "Application Support", "Chromium")
	default:
		return "UNKNOWN"
	}

	prefFiles, _ := filepath.Glob(filepath.Join(baseDir, "*", "Preferences"))
	if len(prefFiles) == 0 {
		return "UNKNOWN"
	}

	foundAnyProfile := false
	foundDisabled := false
	for _, pf := range prefFiles {
		data, readErr := os.ReadFile(pf)
		if readErr != nil {
			continue
		}
		foundAnyProfile = true
		var parsed map[string]interface{}
		if json.Unmarshal(data, &parsed) != nil {
			continue
		}
		exts, _ := parsed["extensions"].(map[string]interface{})
		settings, _ := exts["settings"].(map[string]interface{})
		for _, rawEntry := range settings {
			entry, ok := rawEntry.(map[string]interface{})
			if !ok {
				continue
			}
			manifest, _ := entry["manifest"].(map[string]interface{})
			name, _ := manifest["name"].(string)
			path, _ := entry["path"].(string)
			if strings.Contains(strings.ToLower(name), "focusguard") || strings.Contains(strings.ToLower(path), "focusguard") {
				stateVal, hasState := entry["state"].(float64)
				if !hasState || int(stateVal) == 1 {
					return "ENABLED"
				}
				foundDisabled = true
			}
		}
	}

	if foundDisabled {
		return "DISABLED"
	}
	if foundAnyProfile {
		return "MISSING"
	}
	return "UNKNOWN"
}

func (c *ActivityCollector) checkExtensionWatchdog(appName string, now time.Time, userID uuid.UUID) {
	isBrowser := appName == "Google Chrome" || appName == "Chromium" || appName == "Brave Browser" || appName == "Microsoft Edge" || appName == "Arc"
	if !isBrowser {
		return
	}

	c.mu.Lock()
	c.activeBrowserName = appName
	c.mu.Unlock()

	diskStatus := detectChromeFocusGuardExtensionStatus(appName)
	if diskStatus == "ENABLED" {
		c.mu.Lock()
		wasInGrace := c.browserGraceActive
		c.browserGraceActive = false
		c.gracePeriodStartedAt = time.Time{}
		c.mu.Unlock()
		if wasInGrace && c.wsHub != nil {
			c.wsHub.BroadcastToUser(userID, events.EventMessage{
				Event: "EXTENSION_RESTORED",
				Payload: map[string]interface{}{
					"status":  "HEALTHY",
					"message": "FocusGuard extension verified on " + appName + ".",
				},
			})
		}
		return
	}

	// Only treat MISSING/DISABLED as tampering if this user actually enrolled an extension device before
	hasEnrolledExt := false
	if c.db != nil {
		var count int
		err := c.db.QueryRow(`SELECT COUNT(*) FROM devices WHERE user_id = $1 AND status != 'REVOKED' AND (platform = 'WEB_EXTENSION' OR platform = 'BROWSER_EXTENSION' OR client_type = 'EXTENSION')`, userID.String()).Scan(&count)
		if err == nil && count > 0 {
			hasEnrolledExt = true
		}
	}
	if !hasEnrolledExt || diskStatus == "UNKNOWN" {
		return
	}

	// Confirmed DISABLED or DELETED from browser profile! Notify cleanly instead of blind force-quit.
	c.mu.Lock()
	if !c.browserGraceActive {
		c.browserGraceActive = true
		c.gracePeriodStartedAt = now
		if c.db != nil {
			_, _ = c.db.Exec(`INSERT INTO audit_logs (id, user_id, action, details, timestamp)
			                  VALUES ($1, $2, 'EXTENSION_TAMPER_DETECTED', $3, CURRENT_TIMESTAMP)`,
				uuid.New().String(), userID.String(), fmt.Sprintf("FocusGuard Extension is %s in %s profile.", diskStatus, appName))
		}
	}
	graceStart := c.gracePeriodStartedAt
	c.mu.Unlock()

	strictOn := isStrictModeFileEnabled()
	graceWindowSec := 60
	if strictOn {
		graceWindowSec = 5
	}
	remainingSec := graceWindowSec - int(now.Sub(graceStart).Seconds())
	if remainingSec > 0 {
		if c.wsHub != nil {
			c.wsHub.BroadcastToUser(userID, events.EventMessage{
				Event: "EXTENSION_GRACE_TICK",
				Payload: map[string]interface{}{
					"browserName":      appName,
					"remainingSeconds": remainingSec,
					"status":           diskStatus,
					"strictMode":       strictOn,
					"warning":          fmt.Sprintf("FocusGuard Extension %s in %s! Re-enable or reinstall it (%ds).", strings.ToLower(diskStatus), appName, remainingSec),
				},
			})
		}
	} else {
		// Enforce browser block when Strict Mode is ON or ENFORCE_HARD_BROWSER_KILL=true
		if strictOn || os.Getenv("ENFORCE_HARD_BROWSER_KILL") == "true" {
			c.forceTerminateBrowser(appName)
		}
		if c.wsHub != nil {
			c.wsHub.BroadcastToUser(userID, events.EventMessage{
				Event: "EXTENSION_MISSING_ALERT",
				Payload: map[string]interface{}{
					"browserName": appName,
					"status":      diskStatus,
					"strictMode":  strictOn,
					"reason":      fmt.Sprintf("FocusGuard Extension is %s in %s profile.", strings.ToLower(diskStatus), appName),
				},
			})
		}
		c.mu.Lock()
		c.gracePeriodStartedAt = now
		c.mu.Unlock()
	}
}

func isStrictModeFileEnabled() bool {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return false
	}
	raw, err := os.ReadFile(filepath.Join(home, ".focusguard_strict.json"))
	if err != nil {
		return false
	}
	var st struct {
		Enabled                bool `json:"enabled"`
		EnforceChromeExtension bool `json:"enforceChromeExtension"`
	}
	if json.Unmarshal(raw, &st) != nil {
		return false
	}
	return st.Enabled && st.EnforceChromeExtension
}

func (c *ActivityCollector) forceTerminateBrowser(appName string) {
	if runtime.GOOS == "darwin" && (isStrictModeFileEnabled() || os.Getenv("ENFORCE_HARD_BROWSER_KILL") == "true") {
		notify := fmt.Sprintf(`display notification "Strict Mode: Re-enable FocusGuard Extension to use %s." with title "FocusGuard Strict Shield"`, appName)
		_ = exec.Command("osascript", "-e", notify).Run()
		script := fmt.Sprintf(`tell application "%s" to quit`, appName)
		_ = exec.Command("osascript", "-e", script).Run()
	}
}

func (c *ActivityCollector) enforceMacOSAppShield(appName, policyName string) {
	if runtime.GOOS != "darwin" {
		return
	}
	lower := strings.ToLower(strings.TrimSpace(appName))
	switch lower {
	case "finder", "terminal", "iterm", "iterm2", "warp", "code", "visual studio code", "cursor", "antigravity", "xcode", "system settings", "activity monitor":
		return // Never hide/quit core system or IDE apps
	}
	hideScript := fmt.Sprintf(`tell application "System Events" to set visible of process %q to false`, appName)
	_ = exec.Command("osascript", "-e", hideScript).Run()
	notifyScript := fmt.Sprintf(`display notification %q with title "FocusGuard App Shield"`, fmt.Sprintf("%s is restricted by policy '%s'.", appName, policyName))
	_ = exec.Command("osascript", "-e", notifyScript).Run()
}

func (c *ActivityCollector) detectActiveTarget(appName string) string {
	if appName == "" {
		appName = c.detectFrontmostApp()
		if appName == "" {
			return ""
		}
	}

	// If it's a browser, extract active tab URL domain
	if appName == "Google Chrome" || appName == "Chromium" || appName == "Brave Browser" || appName == "Microsoft Edge" {
		script := `tell application "` + appName + `" to get URL of active tab of front window`
		cmdURL := exec.Command("osascript", "-e", script)
		outURL, err := cmdURL.Output()
		if err == nil {
			rawURL := strings.TrimSpace(string(outURL))
			if parsed, err := url.Parse(rawURL); err == nil && parsed.Host != "" {
				host := strings.ToLower(parsed.Host)
				host = strings.TrimPrefix(host, "www.")
				return host
			}
		}
	} else if appName == "Safari" {
		script := `tell application "Safari" to get URL of front document`
		cmdURL := exec.Command("osascript", "-e", script)
		outURL, err := cmdURL.Output()
		if err == nil {
			rawURL := strings.TrimSpace(string(outURL))
			if parsed, err := url.Parse(rawURL); err == nil && parsed.Host != "" {
				host := strings.ToLower(parsed.Host)
				host = strings.TrimPrefix(host, "www.")
				return host
			}
		}
	}

	return appName
}
