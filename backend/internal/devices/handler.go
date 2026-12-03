package devices

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/focusguard/focusguard/backend/internal/auth"
	"github.com/focusguard/focusguard/backend/internal/events"
	"github.com/focusguard/focusguard/backend/pkg/apierror"
	"github.com/focusguard/focusguard/backend/pkg/logger"
	"github.com/focusguard/focusguard/backend/pkg/requestid"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type Handler struct {
	db    *sql.DB
	wsHub *events.Hub
}

func NewHandler(db *sql.DB, wsHub *events.Hub) *Handler {
	return &Handler{
		db:    db,
		wsHub: wsHub,
	}
}

func (h *Handler) RegisterDevice(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}

	var req RegisterDeviceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Invalid request payload", reqID)
		return
	}

	if req.DeviceName == "" {
		req.DeviceName = "MacBook Pro"
	}
	if req.Platform == "" {
		req.Platform = PlatformMacOS
	}
	if req.ClientType == "" {
		req.ClientType = ClientExtension
	}
	if req.AppVersion == "" {
		req.AppVersion = "1.0.0"
	}

	now := time.Now().UTC()
	device := Device{
		ID:              uuid.New(),
		UserID:          claims.UserID,
		DeviceName:      req.DeviceName,
		Platform:        req.Platform,
		ClientType:      req.ClientType,
		OSVersion:       req.OSVersion,
		AppVersion:      req.AppVersion,
		Status:          StatusActive,
		ProtectionState: "PROTECTED",
		PolicyVersion:   1,
		LastSeenAt:      now,
		CreatedAt:       now,
	}

	if h.db != nil {
		tx, err := h.db.BeginTx(r.Context(), nil)
		if err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database error", reqID)
			return
		}
		defer tx.Rollback()

		query := `INSERT INTO devices (id, user_id, device_name, platform, client_type, os_version, app_version, status, protection_state, policy_version, last_seen_at, created_at)
		          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`
		_, err = tx.ExecContext(r.Context(), query, device.ID.String(), device.UserID.String(), device.DeviceName,
			string(device.Platform), string(device.ClientType), device.OSVersion, device.AppVersion,
			string(device.Status), device.ProtectionState, device.PolicyVersion, device.LastSeenAt, device.CreatedAt)
		if err != nil {
			logger.Error("Failed to register device in DB", "error", err)
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database error registering device", reqID)
			return
		}

		if req.PublicKey != "" {
			algo := req.KeyAlgorithm
			if algo == "" {
				algo = "Ed25519"
			}
			pkQ := `INSERT INTO device_public_identities (id, device_id, public_key, key_algorithm, created_at)
			        VALUES ($1, $2, $3, $4, $5)`
			_, _ = tx.ExecContext(r.Context(), pkQ, uuid.New().String(), device.ID.String(), req.PublicKey, algo, now)
		}

		// Initial Sync Cursor
		scQ := `INSERT INTO sync_cursors (id, device_id, last_policy_version, last_sync_at, updated_at)
		        VALUES ($1, $2, 1, $3, $4)`
		_, _ = tx.ExecContext(r.Context(), scQ, uuid.New().String(), device.ID.String(), now, now)

		// Audit Log
		auditQ := `INSERT INTO audit_logs (id, user_id, device_id, action, details, actor_type, actor_id, request_id, timestamp)
		          VALUES ($1, $2, $3, 'DEVICE_ENROLLED', $4, 'USER', $5, $6, CURRENT_TIMESTAMP)`
		_, _ = tx.ExecContext(r.Context(), auditQ, uuid.New().String(), claims.UserID.String(), device.ID.String(),
			"Enrolled device "+device.DeviceName+" ("+string(device.Platform)+")", claims.UserID.String(), reqID)

		if err := tx.Commit(); err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Failed to commit device registration", reqID)
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	if reqID != "" {
		w.Header().Set("X-Request-ID", reqID)
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(device)
}

func (h *Handler) ListDevices(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}

	devicesList := []Device{}

	if h.db != nil {
		query := `SELECT id, user_id, device_name, platform, COALESCE(client_type, 'EXTENSION'), os_version, COALESCE(app_version, '1.0.0'), COALESCE(role, 'PERSONAL'), COALESCE(group_name, 'General'), COALESCE(active_target, ''), COALESCE(health_metadata, '{}'), status, COALESCE(protection_state, 'PROTECTED'), policy_version, last_seen_at, created_at, revoked_at
		          FROM devices WHERE user_id = $1 AND status != 'REVOKED' ORDER BY created_at DESC`
		rows, err := h.db.QueryContext(r.Context(), query, claims.UserID.String())
		if err != nil {
			logger.Error("Failed to query devices", "error", err)
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database query error", reqID)
			return
		}
		defer rows.Close()

		now := time.Now().UTC()
		for rows.Next() {
			var idStr, userIDStr, devNameStr, platStr, clientStr, roleStr, groupStr, activeTargStr, metaJsonStr, statStr, protStr string
			var appVer, osVer sql.NullString
			var polVer int
			var lastSeen, createdAt time.Time
			var revokedAt sql.NullTime

			if err := rows.Scan(&idStr, &userIDStr, &devNameStr, &platStr, &clientStr, &osVer, &appVer, &roleStr, &groupStr, &activeTargStr, &metaJsonStr, &statStr, &protStr, &polVer, &lastSeen, &createdAt, &revokedAt); err != nil {
				continue
			}

			var metaMap map[string]interface{}
			if strings.TrimSpace(metaJsonStr) != "" && metaJsonStr != "{}" {
				_ = json.Unmarshal([]byte(metaJsonStr), &metaMap)
			}

			d := Device{
				DeviceName:      devNameStr,
				Platform:        PlatformType(platStr),
				ClientType:      ClientType(clientStr),
				OSVersion:       osVer.String,
				AppVersion:      appVer.String,
				Role:            roleStr,
				GroupName:       groupStr,
				ActiveTarget:    activeTargStr,
				HealthMetadata:  metaMap,
				Status:          DeviceStatus(statStr),
				ProtectionState: protStr,
				PolicyVersion:   polVer,
				LastSeenAt:      lastSeen,
				CreatedAt:       createdAt,
			}
			d.ID, _ = uuid.Parse(idStr)
			d.UserID, _ = uuid.Parse(userIDStr)
			if metaMap != nil {
				if secF, ok := metaMap["screenOnSeconds"].(float64); ok && secF > 0 {
					d.ScreenOnSeconds = int(secF)
				}
				if sysAuth, ok := metaMap["systemLockAuthorized"].(bool); ok {
					d.SystemLockAuthorized = sysAuth
				}
			}

			if revokedAt.Valid {
				t := revokedAt.Time
				d.RevokedAt = &t
				d.Status = StatusRevoked
			} else if d.Status != StatusRevoked && now.Sub(lastSeen) > 3*time.Minute {
				// Dynamic offline evaluation
				d.Status = StatusOffline
			}

			devicesList = append(devicesList, d)
		}
		rows.Close()

		today := now.Format("2006-01-02")
		for i := range devicesList {
			if devicesList[i].ScreenOnSeconds == 0 {
				var sumSec int
				_ = h.db.QueryRowContext(r.Context(), `
					SELECT COALESCE(SUM(total_duration_seconds), 0) FROM usage_aggregates
					WHERE user_id = $1 AND device_id = $2 AND date = $3
				`, claims.UserID.String(), devicesList[i].ID.String(), today).Scan(&sumSec)
				devicesList[i].ScreenOnSeconds = sumSec
			}
			if devicesList[i].ScreenOnSeconds > 86400 {
				devicesList[i].ScreenOnSeconds = 86400
			}
			devicesList[i].ScreenOnFormatted = formatDurationShort(devicesList[i].ScreenOnSeconds)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	if reqID != "" {
		w.Header().Set("X-Request-ID", reqID)
	}
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(devicesList)
}

func (h *Handler) Heartbeat(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	deviceIDStr := chi.URLParam(r, "id")
	if deviceIDStr == "" {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Device ID required", reqID)
		return
	}

	var req HeartbeatRequest
	_ = json.NewDecoder(r.Body).Decode(&req)

	now := time.Now().UTC()
	var currentStatus, ownerUserIDStr, existingMetaJSON string
	var policyVersion int

	if h.db != nil {
		q := `SELECT user_id, status, policy_version, COALESCE(health_metadata, '{}') FROM devices WHERE id = $1`
		err := h.db.QueryRowContext(r.Context(), q, deviceIDStr).Scan(&ownerUserIDStr, &currentStatus, &policyVersion, &existingMetaJSON)
		if err == sql.ErrNoRows {
			apierror.Write(w, http.StatusNotFound, apierror.CodeDeviceNotFound, "Device not found", reqID)
			return
		} else if err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database error", reqID)
			return
		}

		if strings.ToUpper(currentStatus) == "REVOKED" {
			apierror.Write(w, http.StatusForbidden, apierror.CodeDeviceRevoked, "Device is permanently revoked", reqID)
			return
		}

		// Merge heartbeat & full healthMetadata JSON in DB so partial heartbeats & cached app icons are preserved
		mergedMeta := make(map[string]interface{})
		_ = json.Unmarshal([]byte(existingMetaJSON), &mergedMeta)
		prevIcons := make(map[string]string)
		if oldInst, ok := mergedMeta["installedApps"].([]interface{}); ok {
			for _, raw := range oldInst {
				if m, ok := raw.(map[string]interface{}); ok {
					pkg, _ := m["pkg"].(string)
					ic, _ := m["icon"].(string)
					if pkg != "" && ic != "" {
						prevIcons[pkg] = ic
					}
				}
			}
		}
		activeTarget := ""
		if req.HealthMetadata != nil {
			for k, v := range req.HealthMetadata {
				mergedMeta[k] = v
			}
			if newInst, ok := mergedMeta["installedApps"].([]interface{}); ok {
				for _, raw := range newInst {
					if m, ok := raw.(map[string]interface{}); ok {
						pkg, _ := m["pkg"].(string)
						ic, _ := m["icon"].(string)
						if pkg != "" && ic == "" && prevIcons[pkg] != "" {
							m["icon"] = prevIcons[pkg]
						}
					}
				}
			}
			if at, ok := req.HealthMetadata["activeTarget"].(string); ok {
				activeTarget = at
			}
		}
		metaBytes := []byte("{}")
		if b, err := json.Marshal(mergedMeta); err == nil {
			metaBytes = b
		}
		updateQ := `UPDATE devices SET last_seen_at = $1, status = 'ACTIVE', active_target = COALESCE(NULLIF($2, ''), active_target), health_metadata = $3 WHERE id = $4`
		_, _ = h.db.ExecContext(r.Context(), updateQ, now, activeTarget, string(metaBytes), deviceIDStr)

		if h.wsHub != nil {
			if uid, err := uuid.Parse(ownerUserIDStr); err == nil {
				h.wsHub.BroadcastToUser(uid, events.EventMessage{
					Event: "DEVICE_HEARTBEAT",
					Payload: map[string]interface{}{
						"deviceId":       deviceIDStr,
						"activeTarget":   activeTarget,
						"healthMetadata": mergedMeta,
						"timestamp":      now.Unix(),
					},
				})
			}
		}
	} else {
		currentStatus = "ACTIVE"
		policyVersion = 1
	}

	resp := HeartbeatResponse{
		Acknowledged:        true,
		DeviceStatus:        DeviceStatus(currentStatus),
		LatestPolicyVersion: policyVersion,
		ServerTime:          now,
	}

	w.Header().Set("Content-Type", "application/json")
	if reqID != "" {
		w.Header().Set("X-Request-ID", reqID)
	}
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}

type DeviceAppItem struct {
	Name         string `json:"name"`
	Target       string `json:"target"`
	TargetType   string `json:"targetType"`
	Category     string `json:"category"`
	Icon         string `json:"icon,omitempty"`
	IsSystemApp  bool   `json:"isSystemApp"`
	UsedMinutes  int    `json:"usedMinutes"`
	UsedSeconds  int    `json:"usedSeconds"`
	IsForeground bool   `json:"isForeground"`
	IsBlocked    bool   `json:"isBlocked"`
	PolicyID     string `json:"policyId,omitempty"`
	PolicyName   string `json:"policyName,omitempty"`
	LimitSeconds int    `json:"limitSeconds"`
	BlockMode    string `json:"blockMode,omitempty"`
	ExpiresAtMs  int64  `json:"expiresAtMs,omitempty"`
}

func formatDurationShort(sec int) string {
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

func isSystemTarget(target string) bool {
	t := strings.ToLower(strings.TrimSpace(target))
	switch t {
	case "com.android.settings",
		"com.google.android.packageinstaller",
		"com.android.packageinstaller",
		"com.android.permissioncontroller",
		"com.android.vending",
		"com.android.systemui",
		"com.samsung.android.lool",
		"com.android.server.telecom",
		"system settings",
		"finder",
		"terminal":
		return true
	}
	return strings.HasPrefix(t, "com.android.settings") || strings.Contains(t, "packageinstaller")
}

func classifyAppCategory(label, target string) string {
	s := strings.ToLower(label + " " + target)
	switch {
	case isSystemTarget(target) || strings.Contains(s, "system ui") || strings.Contains(s, "installer"):
		return "System & Core"
	case strings.Contains(s, "youtube") || strings.Contains(s, "netflix") || strings.Contains(s, "tiktok") ||
		strings.Contains(s, "musically") || strings.Contains(s, "twitch") || strings.Contains(s, "vimeo") ||
		strings.Contains(s, "spotify") || strings.Contains(s, "music"):
		return "Video & Streaming"
	case strings.Contains(s, "instagram") || strings.Contains(s, "facebook") || strings.Contains(s, "reddit") ||
		strings.Contains(s, "twitter") || strings.Contains(s, "x.com") || strings.Contains(s, "snapchat") ||
		strings.Contains(s, "threads") || strings.Contains(s, "pinterest"):
		return "Social Media"
	case strings.Contains(s, "whatsapp") || strings.Contains(s, "telegram") || strings.Contains(s, "discord") ||
		strings.Contains(s, "messenger") || strings.Contains(s, "signal") || strings.Contains(s, "messages") ||
		strings.Contains(s, "slack"):
		return "Messaging"
	case strings.Contains(s, "chrome") || strings.Contains(s, "sbrowser") || strings.Contains(s, "firefox") ||
		strings.Contains(s, "brave") || strings.Contains(s, "opera") || strings.Contains(s, "edge") ||
		strings.Contains(s, "safari") || strings.Contains(s, "browser"):
		return "Browser"
	case strings.Contains(s, "game") || strings.Contains(s, "roblox") || strings.Contains(s, "steam") ||
		strings.Contains(s, "pubg") || strings.Contains(s, "chess") || strings.Contains(s, "minecraft"):
		return "Gaming"
	case strings.Contains(s, "docs") || strings.Contains(s, "notes") || strings.Contains(s, "calendar") ||
		strings.Contains(s, "github") || strings.Contains(s, "scholar") || strings.Contains(s, "classroom") ||
		strings.Contains(s, "notion") || strings.Contains(s, "gmail") || strings.Contains(s, "mail"):
		return "Productivity & Study"
	case strings.Contains(s, "amazon") || strings.Contains(s, "daraz") || strings.Contains(s, "shop"):
		return "Shopping"
	default:
		return "Utilities & Apps"
	}
}

func normalizeAppTargetKey(val string) string {
	s := strings.ToLower(strings.TrimSpace(val))
	s = strings.TrimPrefix(s, "https://")
	s = strings.TrimPrefix(s, "http://")
	s = strings.TrimPrefix(s, "www.")
	s = strings.TrimSuffix(s, ".app")
	return s
}

func (h *Handler) GetDeviceApps(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}

	deviceIDStr := chi.URLParam(r, "id")
	if h.db == nil || deviceIDStr == "" {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Device ID required", reqID)
		return
	}

	var devName, plat, activeTarget, metaJSON string
	err := h.db.QueryRowContext(r.Context(), `
		SELECT device_name, platform, COALESCE(active_target, ''), COALESCE(health_metadata, '{}')
		FROM devices WHERE id = $1 AND user_id = $2 AND status != 'REVOKED'
	`, deviceIDStr, claims.UserID.String()).Scan(&devName, &plat, &activeTarget, &metaJSON)
	if err == sql.ErrNoRows {
		apierror.Write(w, http.StatusNotFound, apierror.CodeDeviceNotFound, "Device not found", reqID)
		return
	} else if err != nil {
		apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database error", reqID)
		return
	}

	var meta map[string]interface{}
	_ = json.Unmarshal([]byte(metaJSON), &meta)
	fgPkg, _ := meta["foregroundPackage"].(string)
	fgLabel, _ := meta["foregroundLabel"].(string)

	// Load device-reported blocked packages
	localBlocked := make(map[string]bool)
	if arr, ok := meta["blockedApps"].([]interface{}); ok {
		for _, v := range arr {
			if s, ok := v.(string); ok && s != "" {
				localBlocked[normalizeAppTargetKey(s)] = true
			}
		}
	}

	// Load enabled policies applicable to this device
	type polMatch struct {
		id, name, mode, blockMode string
		limitSec                  int
		expiresAtMs               int64
	}
	nowMs := time.Now().UTC().UnixMilli()
	polByKey := make(map[string]polMatch)
	origByKey := make(map[string]struct{ tType, tVal string })
	pRows, pErr := h.db.QueryContext(r.Context(), `
		SELECT p.id, p.name, p.limit_seconds, p.enforcement_mode, COALESCE(p.schedule_cron, ''), pt.target_type, pt.target_value
		FROM policies p
		JOIN policy_targets pt ON pt.policy_id = p.id
		WHERE p.user_id = $1 AND p.is_enabled = 1
		  AND (
			NOT EXISTS (SELECT 1 FROM policy_assignments pa WHERE pa.policy_id = p.id)
			OR EXISTS (SELECT 1 FROM policy_assignments pa WHERE pa.policy_id = p.id AND pa.device_id = $2)
		  )
	`, claims.UserID.String(), deviceIDStr)
	if pErr == nil {
		var expiredIDs []string
		for pRows.Next() {
			var pid, pname, mode, cron, tType, tVal string
			var limit int
			if err := pRows.Scan(&pid, &pname, &limit, &mode, &cron, &tType, &tVal); err == nil {
				var expMs int64
				bMode := "CAP"
				if strings.HasPrefix(cron, "BLOCK_UNTIL:") {
					expMs, _ = strconv.ParseInt(strings.TrimPrefix(cron, "BLOCK_UNTIL:"), 10, 64)
					if expMs > 0 && nowMs >= expMs {
						expiredIDs = append(expiredIDs, pid)
						continue
					}
					bMode = "TIMER"
				} else if limit == 0 && strings.ToUpper(mode) != "ALLOW" {
					bMode = "INDEFINITE"
				}
				key := normalizeAppTargetKey(tVal)
				polByKey[key] = polMatch{id: pid, name: pname, mode: mode, limitSec: limit, blockMode: bMode, expiresAtMs: expMs}
				origByKey[key] = struct{ tType, tVal string }{tType: strings.ToUpper(tType), tVal: tVal}
			}
		}
		pRows.Close()
		for _, pid := range expiredIDs {
			_, _ = h.db.ExecContext(r.Context(), `UPDATE policies SET is_enabled = 0 WHERE id = $1`, pid)
		}
	}

	// Load usage aggregates reported for this device today (fallback to user total if website telemetry)
	today := time.Now().UTC().Format("2006-01-02")
	usageByKey := make(map[string]int)
	uRows, uErr := h.db.QueryContext(r.Context(), `
		SELECT target_value, COALESCE(SUM(total_duration_seconds), 0)
		FROM usage_aggregates
		WHERE user_id = $1 AND date = $2 AND (device_id = $3 OR $4 IN ('WEB_EXTENSION','BROWSER_EXTENSION','BROWSER'))
		GROUP BY target_value
	`, claims.UserID.String(), today, deviceIDStr, strings.ToUpper(plat))
	if uErr == nil {
		for uRows.Next() {
			var tv string
			var secs int
			if err := uRows.Scan(&tv, &secs); err == nil {
				usageByKey[normalizeAppTargetKey(tv)] += secs
			}
		}
		uRows.Close()
	}

	items := []DeviceAppItem{}
	seen := make(map[string]bool)

	// 1. Add installed/running apps reported in device healthMetadata
	if rawList, ok := meta["installedApps"].([]interface{}); ok {
		for _, entry := range rawList {
			m, ok := entry.(map[string]interface{})
			if !ok {
				continue
			}
			pkg, _ := m["pkg"].(string)
			label, _ := m["label"].(string)
			if pkg == "" {
				continue
			}
			key := normalizeAppTargetKey(pkg)
			seen[key] = true
			if label == "" {
				label = pkg
			}
			isFg, _ := m["foreground"].(bool)
			if fgPkg != "" && normalizeAppTargetKey(fgPkg) == key {
				isFg = true
			}
			isBlk, _ := m["blocked"].(bool)
			if localBlocked[key] {
				isBlk = true
			}
			pol, hasPol := polByKey[key]
			if !hasPol {
				// Also check label alias match (e.g. policy for "youtube.com" or "youtube" vs "YouTube")
				lblKey := normalizeAppTargetKey(label)
				if p2, ok := polByKey[lblKey]; ok {
					pol = p2
					hasPol = true
				} else if p2, ok := polByKey[lblKey+".com"]; ok {
					pol = p2
					hasPol = true
				}
			}
			usedSec := usageByKey[key]
			if uSecF, ok := m["usedSeconds"].(float64); ok && int(uSecF) > usedSec {
				usedSec = int(uSecF)
			}
			if usedSec == 0 {
				if uMin, ok := m["usedMinutes"].(float64); ok && uMin > 0 {
					usedSec = int(uMin) * 60
				}
			}
			if hasPol && strings.ToUpper(pol.mode) != "ALLOW" {
				if pol.limitSec == 0 || usedSec >= pol.limitSec {
					isBlk = true
				}
			}
			cat, _ := m["category"].(string)
			if cat == "" || cat == "Device App" {
				cat = classifyAppCategory(label, pkg)
			}
			iconStr, _ := m["icon"].(string)
			sysApp := isSystemTarget(pkg)
			if usedSec > 86400 {
				usedSec = 86400
			}
			items = append(items, DeviceAppItem{
				Name:         label,
				Target:       pkg,
				TargetType:   "APP",
				Category:     cat,
				Icon:         iconStr,
				IsSystemApp:  sysApp,
				UsedMinutes:  usedSec / 60,
				UsedSeconds:  usedSec,
				IsForeground: isFg,
				IsBlocked:    isBlk,
				PolicyID:     pol.id,
				PolicyName:   pol.name,
				LimitSeconds: pol.limitSec,
				BlockMode:    pol.blockMode,
				ExpiresAtMs:  pol.expiresAtMs,
			})
		}
	}

	// 2. Surface visited websites from device healthMetadata.websiteUsage & usage_aggregates (Android, Extension, Mac)
	webUsageMap := make(map[string]int)
	if rawWebs, ok := meta["websiteUsage"].(map[string]interface{}); ok {
		for dom, val := range rawWebs {
			k := normalizeAppTargetKey(dom)
			if k == "" {
				continue
			}
			if secF, ok := val.(float64); ok && int(secF) > webUsageMap[k] {
				webUsageMap[k] = int(secF)
			}
		}
	}
	isExt := strings.Contains(strings.ToUpper(plat), "EXTENSION") || strings.ToUpper(plat) == "BROWSER"
	for key, secs := range usageByKey {
		if key == "" || seen[key] {
			continue
		}
		looksLikeWebsite := isExt || (strings.Contains(key, ".") && !strings.HasPrefix(key, "com.") && !strings.HasPrefix(key, "org.") && !strings.HasPrefix(key, "net.") && !strings.HasPrefix(key, "app."))
		if looksLikeWebsite && secs > webUsageMap[key] {
			webUsageMap[key] = secs
		}
	}
	for key, secs := range webUsageMap {
		if seen[key] || key == "" {
			continue
		}
		seen[key] = true
		pol, hasPol := polByKey[key]
		items = append(items, DeviceAppItem{
			Name:         key,
			Target:       key,
			TargetType:   "WEBSITE",
			Category:     "Web Browsing",
			UsedMinutes:  secs / 60,
			UsedSeconds:  secs,
			IsForeground: normalizeAppTargetKey(activeTarget) == key,
			IsBlocked:    hasPol && strings.ToUpper(pol.mode) != "ALLOW" && (pol.limitSec == 0 || secs >= pol.limitSec),
			PolicyID:     pol.id,
			PolicyName:   pol.name,
			LimitSeconds: pol.limitSec,
			BlockMode:    pol.blockMode,
			ExpiresAtMs:  pol.expiresAtMs,
		})
	}

	// Ensure any explicit active foreground app or blocked/assigned target appears even if not yet in installedApps
	effectiveFg := ifEmpty(fgPkg, activeTarget)
	if effectiveFg != "" && !seen[normalizeAppTargetKey(effectiveFg)] {
		k := normalizeAppTargetKey(effectiveFg)
		seen[k] = true
		pol := polByKey[k]
		items = append(items, DeviceAppItem{
			Name:         ifEmpty(fgLabel, effectiveFg),
			Target:       effectiveFg,
			TargetType:   "APP",
			Category:     "Active Foreground App",
			UsedSeconds:  usageByKey[k],
			UsedMinutes:  usageByKey[k] / 60,
			IsForeground: true,
			IsBlocked:    localBlocked[k] || (pol.id != "" && strings.ToUpper(pol.mode) != "ALLOW"),
			PolicyID:     pol.id,
			PolicyName:   pol.name,
			LimitSeconds: pol.limitSec,
		})
	}
	for k, orig := range origByKey {
		if seen[k] || orig.tType == "CATEGORY" {
			continue
		}
		pol := polByKey[k]
		items = append(items, DeviceAppItem{
			Name:         orig.tVal,
			Target:       orig.tVal,
			TargetType:   orig.tType,
			Category:     ifEmpty(orig.tType, "Policy Target"),
			IsBlocked:    strings.ToUpper(pol.mode) != "ALLOW",
			PolicyID:     pol.id,
			PolicyName:   pol.name,
			LimitSeconds: pol.limitSec,
			BlockMode:    pol.blockMode,
			ExpiresAtMs:  pol.expiresAtMs,
		})
	}

	sort.SliceStable(items, func(i, j int) bool {
		if items[i].IsForeground != items[j].IsForeground {
			return items[i].IsForeground
		}
		if items[i].IsBlocked != items[j].IsBlocked {
			return items[i].IsBlocked
		}
		if items[i].UsedSeconds != items[j].UsedSeconds {
			return items[i].UsedSeconds > items[j].UsedSeconds
		}
		return strings.ToLower(items[i].Name) < strings.ToLower(items[j].Name)
	})

	// Push on-demand SYNC_NOW instruction to live device socket if connected (battery-free refresh)
	if h.wsHub != nil {
		if devUUID, err := uuid.Parse(deviceIDStr); err == nil {
			h.wsHub.SendToDevice(devUUID, events.EventMessage{
				Event: "SYNC_NOW",
				Payload: map[string]interface{}{
					"deviceId":  deviceIDStr,
					"reason":    "Dashboard inspected device apps & screen time",
					"timestamp": time.Now().UTC().Unix(),
				},
			})
		}
	}

	screenOnSec := 0
	if v, ok := meta["screenOnSeconds"].(float64); ok && v > 0 {
		screenOnSec = int(v)
	}
	if screenOnSec == 0 {
		for _, it := range items {
			screenOnSec += it.UsedSeconds
		}
	}
	if screenOnSec > 86400 {
		screenOnSec = 86400
	}
	sysAuthorized, _ := meta["systemLockAuthorized"].(bool)

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"deviceId":             deviceIDStr,
		"deviceName":           devName,
		"platform":             plat,
		"activeTarget":         ifEmpty(fgLabel, activeTarget),
		"foregroundPackage":    fgPkg,
		"screenOnSeconds":      screenOnSec,
		"screenOnFormatted":    formatDurationShort(screenOnSec),
		"systemLockAuthorized": sysAuthorized,
		"apps":                 items,
	})
}

func (h *Handler) SyncDeviceNow(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}
	deviceIDStr := chi.URLParam(r, "id")
	var exists int
	if h.db == nil || h.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM devices WHERE id = $1 AND user_id = $2`, deviceIDStr, claims.UserID.String()).Scan(&exists) != nil || exists == 0 {
		apierror.Write(w, http.StatusNotFound, apierror.CodeDeviceNotFound, "Device not found", reqID)
		return
	}
	pushed := false
	if h.wsHub != nil {
		if devUUID, err := uuid.Parse(deviceIDStr); err == nil {
			pushed = h.wsHub.SendToDevice(devUUID, events.EventMessage{
				Event: "SYNC_NOW",
				Payload: map[string]interface{}{
					"deviceId":  deviceIDStr,
					"timestamp": time.Now().UTC().Unix(),
				},
			})
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"success":   true,
		"deviceId":  deviceIDStr,
		"pushedWs":  pushed,
		"timestamp": time.Now().UTC().Unix(),
	})
}

func ifEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}

type DeviceAppActionRequest struct {
	TargetValue     string `json:"targetValue"`
	TargetType      string `json:"targetType"`
	AppName         string `json:"appName"`
	LimitSeconds    int    `json:"limitSeconds"`
	DurationMinutes int    `json:"durationMinutes"`
	LockSystemApps  bool   `json:"lockSystemApps"`
}

func (h *Handler) BlockDeviceApp(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}
	deviceIDStr := chi.URLParam(r, "id")
	var req DeviceAppActionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Invalid request payload", reqID)
		return
	}
	targetVal := strings.TrimSpace(req.TargetValue)
	if targetVal == "" {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "targetValue required", reqID)
		return
	}
	tType := strings.ToUpper(strings.TrimSpace(req.TargetType))
	if tType == "" {
		if strings.Contains(targetVal, ".") && !strings.HasPrefix(targetVal, "com.") && !strings.HasPrefix(targetVal, "org.") && !strings.HasPrefix(targetVal, "net.") && !strings.HasPrefix(targetVal, "app.") {
			tType = "WEBSITE"
		} else {
			tType = "APP"
		}
	}
	displayName := ifEmpty(req.AppName, targetVal)

	if h.db == nil {
		apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database unavailable", reqID)
		return
	}

	var devName, metaJSON string
	if err := h.db.QueryRowContext(r.Context(), `SELECT device_name, COALESCE(health_metadata, '{}') FROM devices WHERE id = $1 AND user_id = $2`, deviceIDStr, claims.UserID.String()).Scan(&devName, &metaJSON); err != nil {
		apierror.Write(w, http.StatusNotFound, apierror.CodeDeviceNotFound, "Device not found", reqID)
		return
	}

	if isSystemTarget(targetVal) {
		var meta map[string]interface{}
		_ = json.Unmarshal([]byte(metaJSON), &meta)
		deviceAuthorized, _ := meta["systemLockAuthorized"].(bool)
		if !req.LockSystemApps || !deviceAuthorized {
			apierror.Write(w, http.StatusForbidden, apierror.CodeValidationError,
				"Dual permission required to lock system apps: enable 'Allow System App Lock' on the device AND confirm System App Lock from Server.", reqID)
			return
		}
	}

	now := time.Now().UTC()
	policyID := uuid.New().String()
	polName := "Block " + displayName + " (" + devName + ")"
	scheduleCron := ""
	blockMode := "INDEFINITE"
	var expiresAtMs int64
	if req.DurationMinutes > 0 {
		expiresAtMs = now.Add(time.Duration(req.DurationMinutes) * time.Minute).UnixMilli()
		scheduleCron = fmt.Sprintf("BLOCK_UNTIL:%d", expiresAtMs)
		blockMode = "TIMER"
		polName = fmt.Sprintf("Timer %dm: %s (%s)", req.DurationMinutes, displayName, devName)
		req.LimitSeconds = 0
	} else if req.LimitSeconds > 0 {
		blockMode = "CAP"
		polName = displayName + " Cap (" + devName + ")"
	}

	// Remove any previous single-target policy scoped to this device for the same target
	normTarget := normalizeAppTargetKey(targetVal)
	oldRows, _ := h.db.QueryContext(r.Context(), `
		SELECT p.id, pt.target_value
		FROM policies p
		JOIN policy_targets pt ON pt.policy_id = p.id
		JOIN policy_assignments pa ON pa.policy_id = p.id
		WHERE p.user_id = $1 AND pa.device_id = $2
	`, claims.UserID.String(), deviceIDStr)
	if oldRows != nil {
		var delIDs []string
		for oldRows.Next() {
			var pid, tv string
			if err := oldRows.Scan(&pid, &tv); err == nil && normalizeAppTargetKey(tv) == normTarget {
				delIDs = append(delIDs, pid)
			}
		}
		oldRows.Close()
		for _, pid := range delIDs {
			_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_assignments WHERE policy_id = $1`, pid)
			_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_targets WHERE policy_id = $1`, pid)
			_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policies WHERE id = $1`, pid)
		}
	}

	_, err := h.db.ExecContext(r.Context(), `
		INSERT INTO policies (id, user_id, name, limit_seconds, period, schedule_cron, timezone, enforcement_mode, is_enabled, version, created_at, updated_at)
		VALUES ($1, $2, $3, $4, 'DAILY', $5, 'UTC', 'BLOCK', 1, 1, $6, $6)
	`, policyID, claims.UserID.String(), polName, req.LimitSeconds, scheduleCron, now)
	if err != nil {
		apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Failed to create block policy", reqID)
		return
	}
	_, _ = h.db.ExecContext(r.Context(), `
		INSERT INTO policy_targets (id, policy_id, target_type, target_value) VALUES ($1, $2, $3, $4)
	`, uuid.New().String(), policyID, tType, targetVal)
	_, _ = h.db.ExecContext(r.Context(), `
		INSERT INTO policy_assignments (policy_id, device_id) VALUES ($1, $2) ON CONFLICT DO NOTHING
	`, policyID, deviceIDStr)
	_, _ = h.db.ExecContext(r.Context(), `UPDATE devices SET policy_version = policy_version + 1 WHERE id = $1`, deviceIDStr)

	if req.LimitSeconds == 0 || req.DurationMinutes > 0 {
		reasonMsg := "Blocked indefinitely by Server"
		if req.DurationMinutes > 0 {
			reasonMsg = fmt.Sprintf("Blocked for %dm timer by Server", req.DurationMinutes)
		}
		cmdPayload, _ := json.Marshal(map[string]interface{}{
			"target":          targetVal,
			"targetValue":     targetVal,
			"targetType":      tType,
			"appName":         displayName,
			"blockMode":       blockMode,
			"durationMinutes": req.DurationMinutes,
			"expiresAtMs":     expiresAtMs,
			"lockSystemApps":  req.LockSystemApps,
			"reason":          reasonMsg,
		})
		_, _ = h.db.ExecContext(r.Context(), `
			INSERT INTO remote_commands (id, device_id, issued_by, command_type, payload, issued_at, expires_at, status)
			VALUES ($1, $2, $3, 'STOP_APP', $4, $5, $6, 'DISPATCHED')
		`, uuid.New().String(), deviceIDStr, claims.UserID.String(), string(cmdPayload), now, now.Add(15*time.Minute))
	}

	_, _ = h.db.ExecContext(r.Context(), `
		INSERT INTO audit_logs (id, user_id, device_id, action, details, timestamp)
		VALUES ($1, $2, $3, 'DEVICE_APP_BLOCKED', $4, CURRENT_TIMESTAMP)
	`, uuid.New().String(), claims.UserID.String(), deviceIDStr, "Blocked "+displayName+" ("+targetVal+" • "+blockMode+") on "+devName)

	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "POLICY_UPDATED",
			Payload: map[string]interface{}{
				"policyId":        policyID,
				"deviceId":        deviceIDStr,
				"targetValue":     targetVal,
				"targetType":      tType,
				"blockMode":       blockMode,
				"limitSeconds":    req.LimitSeconds,
				"expiresAtMs":     expiresAtMs,
				"durationMinutes": req.DurationMinutes,
			},
		})
		if devUUID, err := uuid.Parse(deviceIDStr); err == nil {
			h.wsHub.SendToDevice(devUUID, events.EventMessage{
				Event: "SYNC_NOW",
				Payload: map[string]interface{}{
					"deviceId":     deviceIDStr,
					"reason":       "Policy/Quota updated by controller",
					"limitSeconds": req.LimitSeconds,
				},
			})
		}
		if req.LimitSeconds == 0 || req.DurationMinutes > 0 {
			h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
				Event: "REMOTE_COMMAND",
				Payload: map[string]interface{}{
					"deviceId":        deviceIDStr,
					"commandType":     "STOP_APP",
					"target":          targetVal,
					"targetType":      tType,
					"appName":         displayName,
					"blockMode":       blockMode,
					"durationMinutes": req.DurationMinutes,
					"expiresAtMs":     expiresAtMs,
				},
			})
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"success":     true,
		"policyId":    policyID,
		"deviceId":    deviceIDStr,
		"target":      targetVal,
		"targetType":  tType,
		"blockMode":   blockMode,
		"expiresAtMs": expiresAtMs,
	})
}

func (h *Handler) UnblockDeviceApp(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}
	deviceIDStr := chi.URLParam(r, "id")
	var req DeviceAppActionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Invalid request payload", reqID)
		return
	}
	targetVal := strings.TrimSpace(req.TargetValue)
	if targetVal == "" {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "targetValue required", reqID)
		return
	}
	normTarget := normalizeAppTargetKey(targetVal)
	normName := normalizeAppTargetKey(req.AppName)

	if h.db != nil {
		pRows, _ := h.db.QueryContext(r.Context(), `
			SELECT p.id, pt.id, pt.target_value,
			       (SELECT COUNT(*) FROM policy_assignments pa WHERE pa.policy_id = p.id) as assign_cnt,
			       EXISTS (SELECT 1 FROM policy_assignments pa WHERE pa.policy_id = p.id AND pa.device_id = $2) as assigned_here,
			       (SELECT COUNT(*) FROM policy_targets pt2 WHERE pt2.policy_id = p.id) as target_cnt
			FROM policies p
			JOIN policy_targets pt ON pt.policy_id = p.id
			WHERE p.user_id = $1
		`, claims.UserID.String(), deviceIDStr)
		if pRows != nil {
			var deletePolicies []string
			var deleteTargets []string
			for pRows.Next() {
				var pid, tid, tv string
				var assignCnt, targetCnt int
				var assignedHere bool
				if err := pRows.Scan(&pid, &tid, &tv, &assignCnt, &assignedHere, &targetCnt); err == nil {
					ntv := normalizeAppTargetKey(tv)
					matches := ntv == normTarget || (normName != "" && (ntv == normName || ntv == normName+".com"))
					if matches && (assignedHere || assignCnt == 0) {
						if targetCnt <= 1 {
							deletePolicies = append(deletePolicies, pid)
						} else if assignCnt == 0 {
							deleteTargets = append(deleteTargets, tid)
						}
					}
				}
			}
			pRows.Close()
			for _, tid := range deleteTargets {
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_targets WHERE id = $1`, tid)
			}
			for _, pid := range deletePolicies {
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_assignments WHERE policy_id = $1`, pid)
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_targets WHERE policy_id = $1`, pid)
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policies WHERE id = $1`, pid)
			}
		}

		// Also remove target from device's stored health_metadata.blockedApps so UI clears immediately
		var metaJSON string
		if err := h.db.QueryRowContext(r.Context(), `SELECT COALESCE(health_metadata, '{}') FROM devices WHERE id = $1 AND user_id = $2`, deviceIDStr, claims.UserID.String()).Scan(&metaJSON); err == nil {
			var meta map[string]interface{}
			if json.Unmarshal([]byte(metaJSON), &meta) == nil && meta != nil {
				if arr, ok := meta["blockedApps"].([]interface{}); ok {
					filtered := make([]string, 0, len(arr))
					for _, v := range arr {
						if s, ok := v.(string); ok && normalizeAppTargetKey(s) != normTarget {
							filtered = append(filtered, s)
						}
					}
					meta["blockedApps"] = filtered
				}
				if inst, ok := meta["installedApps"].([]interface{}); ok {
					for _, entry := range inst {
						if m, ok := entry.(map[string]interface{}); ok {
							pkg, _ := m["pkg"].(string)
							if normalizeAppTargetKey(pkg) == normTarget {
								m["blocked"] = false
							}
						}
					}
				}
				if b, err := json.Marshal(meta); err == nil {
					_, _ = h.db.ExecContext(r.Context(), `UPDATE devices SET health_metadata = $1 WHERE id = $2`, string(b), deviceIDStr)
				}
			}
		}

		now := time.Now().UTC()
		_, _ = h.db.ExecContext(r.Context(), `UPDATE devices SET policy_version = policy_version + 1 WHERE id = $1`, deviceIDStr)
		displayName := ifEmpty(req.AppName, targetVal)
		cmdPayload, _ := json.Marshal(map[string]interface{}{
			"target":      targetVal,
			"targetValue": targetVal,
			"appName":     displayName,
			"reason":      "Unlocked by Server: " + displayName,
			"message":     "Unlocked by Server: " + displayName,
		})
		_, _ = h.db.ExecContext(r.Context(), `
			INSERT INTO remote_commands (id, device_id, issued_by, command_type, payload, issued_at, expires_at, status)
			VALUES ($1, $2, $3, 'RESUME_APP', $4, $5, $6, 'DISPATCHED')
		`, uuid.New().String(), deviceIDStr, claims.UserID.String(), string(cmdPayload), now, now.Add(15*time.Minute))

		_, _ = h.db.ExecContext(r.Context(), `
			INSERT INTO audit_logs (id, user_id, device_id, action, details, timestamp)
			VALUES ($1, $2, $3, 'DEVICE_APP_UNBLOCKED', $4, CURRENT_TIMESTAMP)
		`, uuid.New().String(), claims.UserID.String(), deviceIDStr, "Unblocked "+ifEmpty(req.AppName, targetVal))
	}

	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event:   "POLICY_DELETED",
			Payload: map[string]interface{}{"deviceId": deviceIDStr, "targetValue": targetVal},
		})
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event:   "REMOTE_COMMAND",
			Payload: map[string]interface{}{"deviceId": deviceIDStr, "commandType": "RESUME_APP", "target": targetVal},
		})
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"success":  true,
		"deviceId": deviceIDStr,
		"target":   targetVal,
	})
}

func (h *Handler) UpdateDevice(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}

	deviceIDStr := chi.URLParam(r, "id")
	var req UpdateDeviceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Invalid request payload", reqID)
		return
	}

	if h.db != nil {
		_, err := h.db.ExecContext(r.Context(), `
			UPDATE devices
			SET device_name = COALESCE(NULLIF($1, ''), device_name),
			    group_name = COALESCE(NULLIF($2, ''), group_name),
			    role = COALESCE(NULLIF($3, ''), role)
			WHERE id = $4 AND user_id = $5
		`, strings.TrimSpace(req.DeviceName), strings.TrimSpace(req.GroupName), strings.TrimSpace(req.Role), deviceIDStr, claims.UserID.String())
		if err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database update error", reqID)
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"success":  true,
		"deviceId": deviceIDStr,
	})
}

func (h *Handler) RevokeDevice(w http.ResponseWriter, r *http.Request) {
	reqID := requestid.FromContext(r.Context())
	claims, ok := auth.GetUserClaims(r.Context())
	if !ok {
		apierror.Write(w, http.StatusUnauthorized, apierror.CodeAuthInvalid, "Unauthorized", reqID)
		return
	}

	deviceIDStr := chi.URLParam(r, "id")
	if deviceIDStr == "" {
		apierror.Write(w, http.StatusBadRequest, apierror.CodeValidationError, "Device ID is required in URL", reqID)
		return
	}

	now := time.Now().UTC()

	if h.db != nil {
		var ownerUserIDStr string
		checkQ := `SELECT user_id FROM devices WHERE id = $1`
		err := h.db.QueryRowContext(r.Context(), checkQ, deviceIDStr).Scan(&ownerUserIDStr)
		if err == sql.ErrNoRows {
			apierror.Write(w, http.StatusNotFound, apierror.CodeDeviceNotFound, "Device not found", reqID)
			return
		} else if err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Database query error", reqID)
			return
		}

		if ownerUserIDStr != claims.UserID.String() {
			apierror.Write(w, http.StatusForbidden, apierror.CodeAuthInvalid, "Cannot revoke device belonging to another user", reqID)
			return
		}

		tx, err := h.db.BeginTx(r.Context(), nil)
		if err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Transaction error", reqID)
			return
		}
		defer tx.Rollback()

		// 1. Mark device revoked
		_, err = tx.ExecContext(r.Context(), `UPDATE devices SET status = 'REVOKED', revoked_at = $1 WHERE id = $2`, now, deviceIDStr)
		if err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Failed to revoke device", reqID)
			return
		}

		// 2. Invalidate all device credentials
		_, _ = tx.ExecContext(r.Context(), `UPDATE device_credentials SET revoked_at = $1 WHERE device_id = $2`, now, deviceIDStr)

		// 3. Log Audit event
		auditQ := `INSERT INTO audit_logs (id, user_id, device_id, action, details, actor_type, actor_id, request_id, timestamp)
		          VALUES ($1, $2, $3, 'DEVICE_REVOKED', 'Owner revoked device authorization', 'USER', $4, $5, CURRENT_TIMESTAMP)`
		_, _ = tx.ExecContext(r.Context(), auditQ, uuid.New().String(), claims.UserID.String(), deviceIDStr, claims.UserID.String(), reqID)

		if err := tx.Commit(); err != nil {
			apierror.Write(w, http.StatusInternalServerError, apierror.CodeInternalError, "Failed to commit revocation", reqID)
			return
		}
	}

	// 4. Notify and teardown WebSocket connections
	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "DEVICE_REVOKED",
			Payload: map[string]interface{}{
				"deviceId":  deviceIDStr,
				"status":    "REVOKED",
				"revokedAt": now.Format(time.RFC3339),
			},
		})
	}

	resp := RevokeDeviceResponse{
		Success:   true,
		DeviceID:  deviceIDStr,
		Status:    "REVOKED",
		RevokedAt: now,
	}

	w.Header().Set("Content-Type", "application/json")
	if reqID != "" {
		w.Header().Set("X-Request-ID", reqID)
	}
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}
