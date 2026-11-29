package policies

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/focusguard/focusguard/backend/internal/events"
	"github.com/focusguard/focusguard/backend/internal/middleware"
	"github.com/focusguard/focusguard/backend/pkg/logger"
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

func (h *Handler) CreatePolicy(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	var req CreatePolicyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	if strings.TrimSpace(req.Name) == "" || req.LimitSeconds < 0 {
		http.Error(w, `{"error":"Policy name required and limitSeconds must be 0 or positive"}`, http.StatusBadRequest)
		return
	}
	if len(req.Targets) == 0 {
		http.Error(w, `{"error":"At least one policy target is required"}`, http.StatusBadRequest)
		return
	}
	for i := range req.Targets {
		tt := strings.ToUpper(strings.TrimSpace(string(req.Targets[i].TargetType)))
		if tt == "DOMAIN" || tt == "" {
			req.Targets[i].TargetType = TargetWebsite
		} else {
			req.Targets[i].TargetType = TargetType(tt)
		}
		if req.Targets[i].TargetType == TargetWebsite {
			req.Targets[i].TargetValue = NormalizeDomain(req.Targets[i].TargetValue)
		} else {
			req.Targets[i].TargetValue = strings.TrimSpace(req.Targets[i].TargetValue)
		}
	}

	if req.Period == "" {
		req.Period = PeriodDaily
	}
	if req.EnforcementMode == "" {
		req.EnforcementMode = ModeBlock
	}
	if req.Timezone == "" {
		req.Timezone = "UTC"
	}

	policy := Policy{
		ID:                uuid.New(),
		UserID:            claims.UserID,
		Name:              req.Name,
		LimitSeconds:      req.LimitSeconds,
		Period:            req.Period,
		ScheduleCron:      req.ScheduleCron,
		Timezone:          req.Timezone,
		EnforcementMode:   req.EnforcementMode,
		IsEnabled:         true,
		Version:           1,
		Targets:           req.Targets,
		AssignedDeviceIDs: req.AssignedDeviceIDs,
		CreatedAt:         time.Now().UTC(),
		UpdatedAt:         time.Now().UTC(),
	}

	if h.db != nil {
		tx, err := h.db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, `{"error":"Transaction error"}`, http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		q := `INSERT INTO policies (id, user_id, name, limit_seconds, period, schedule_cron, timezone, enforcement_mode, is_enabled, version, created_at, updated_at)
		      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`
		_, err = tx.ExecContext(r.Context(), q, policy.ID.String(), policy.UserID.String(), policy.Name, policy.LimitSeconds,
			string(policy.Period), policy.ScheduleCron, policy.Timezone, string(policy.EnforcementMode), 1, policy.Version, policy.CreatedAt, policy.UpdatedAt)
		if err != nil {
			logger.Error("Failed to insert policy", "error", err)
			http.Error(w, `{"error":"Database error"}`, http.StatusInternalServerError)
			return
		}

		for i := range policy.Targets {
			policy.Targets[i].ID = uuid.New()
			policy.Targets[i].PolicyID = policy.ID
			tq := `INSERT INTO policy_targets (id, policy_id, target_type, target_value) VALUES ($1, $2, $3, $4)`
			_, err = tx.ExecContext(r.Context(), tq, policy.Targets[i].ID.String(), policy.Targets[i].PolicyID.String(), string(policy.Targets[i].TargetType), policy.Targets[i].TargetValue)
			if err != nil {
				logger.Error("Failed to insert policy target", "error", err)
				http.Error(w, `{"error":"Database target insert error"}`, http.StatusInternalServerError)
				return
			}
		}

		// Insert Scoped Device Assignments
		for _, devID := range policy.AssignedDeviceIDs {
			if devID != "" {
				aq := `INSERT INTO policy_assignments (policy_id, device_id) VALUES ($1, $2)
				      ON CONFLICT DO NOTHING`
				_, _ = tx.ExecContext(r.Context(), aq, policy.ID.String(), devID)
			}
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, `{"error":"Transaction commit failed"}`, http.StatusInternalServerError)
			return
		}

		// Log audit event
		auditQ := `INSERT INTO audit_logs (id, user_id, action, details, timestamp)
		          VALUES ($1, $2, 'POLICY_CREATED', $3, CURRENT_TIMESTAMP)`
		_, _ = h.db.ExecContext(r.Context(), auditQ, uuid.New().String(), claims.UserID.String(), fmt.Sprintf("Created policy %s (Limit: %dm)", policy.Name, policy.LimitSeconds/60))
	}

	// Broadcast POLICY_UPDATED event over WebSocket
	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "POLICY_UPDATED",
			Payload: map[string]interface{}{
				"policyId":      policy.ID.String(),
				"policyName":    policy.Name,
				"version":       policy.Version,
				"limitSeconds":  policy.LimitSeconds,
				"assignedNodes": policy.AssignedDeviceIDs,
			},
		})
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(policy)
}

func (h *Handler) ListPolicies(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	policiesList := []Policy{}

	if h.db != nil {
		q := `SELECT id, user_id, name, limit_seconds, period, schedule_cron, timezone, enforcement_mode, is_enabled, version, created_at, updated_at
		      FROM policies WHERE user_id = $1 ORDER BY created_at DESC`
		rows, err := h.db.QueryContext(r.Context(), q, claims.UserID.String())
		if err != nil {
			logger.Error("Failed to query policies", "error", err)
			http.Error(w, `{"error":"Database error"}`, http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		for rows.Next() {
			var idStr, uidStr, perStr, enfStr string
			var isEnabledInt int
			var p Policy
			var cron sql.NullString
			if err := rows.Scan(&idStr, &uidStr, &p.Name, &p.LimitSeconds, &perStr, &cron, &p.Timezone, &enfStr, &isEnabledInt, &p.Version, &p.CreatedAt, &p.UpdatedAt); err != nil {
				continue
			}
			p.ID, _ = uuid.Parse(idStr)
			p.UserID, _ = uuid.Parse(uidStr)
			p.Period = Period(perStr)
			p.EnforcementMode = EnforcementMode(enfStr)
			p.IsEnabled = (isEnabledInt == 1)

			if cron.Valid {
				p.ScheduleCron = cron.String
			}
			policiesList = append(policiesList, p)
		}
		rows.Close()

		// Query targets & assignments after outer rows cursor is closed (avoids SQLite deadlock)
		for i := range policiesList {
			tq := `SELECT id, policy_id, target_type, target_value FROM policy_targets WHERE policy_id = $1`
			trows, err := h.db.QueryContext(r.Context(), tq, policiesList[i].ID.String())
			if err == nil {
				policiesList[i].Targets = []PolicyTarget{}
				for trows.Next() {
					var tidStr, tpidStr, ttypeStr, tval string
					if err := trows.Scan(&tidStr, &tpidStr, &ttypeStr, &tval); err == nil {
						tid, _ := uuid.Parse(tidStr)
						tpid, _ := uuid.Parse(tpidStr)
						policiesList[i].Targets = append(policiesList[i].Targets, PolicyTarget{
							ID:          tid,
							PolicyID:    tpid,
							TargetType:  TargetType(ttypeStr),
							TargetValue: tval,
						})
					}
				}
				trows.Close()
			}

			// Query assigned device IDs
			aq := `SELECT device_id FROM policy_assignments WHERE policy_id = $1`
			arows, err := h.db.QueryContext(r.Context(), aq, policiesList[i].ID.String())
			if err == nil {
				policiesList[i].AssignedDeviceIDs = []string{}
				for arows.Next() {
					var devID string
					if err := arows.Scan(&devID); err == nil {
						policiesList[i].AssignedDeviceIDs = append(policiesList[i].AssignedDeviceIDs, devID)
					}
				}
				arows.Close()
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(policiesList)
}

func (h *Handler) DeletePolicy(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	policyID := chi.URLParam(r, "id")
	if policyID == "" {
		http.Error(w, `{"error":"Policy ID required"}`, http.StatusBadRequest)
		return
	}

	if h.db != nil {
		// Find any APP targets before deletion so we can restore visibility on macOS
		var appTargets []string
		trows, terr := h.db.QueryContext(r.Context(), `SELECT target_value FROM policy_targets WHERE policy_id = $1 AND UPPER(target_type) = 'APP'`, policyID)
		if terr == nil {
			for trows.Next() {
				var tv string
				if err := trows.Scan(&tv); err == nil && tv != "" {
					appTargets = append(appTargets, tv)
				}
			}
			trows.Close()
		}

		_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_assignments WHERE policy_id = $1`, policyID)
		_, _ = h.db.ExecContext(r.Context(), `DELETE FROM policy_targets WHERE policy_id = $1`, policyID)

		q := `DELETE FROM policies WHERE id = $1 AND user_id = $2`
		_, err := h.db.ExecContext(r.Context(), q, policyID, claims.UserID.String())
		if err != nil {
			logger.Error("Failed to delete policy", "error", err)
			http.Error(w, `{"error":"Database error"}`, http.StatusInternalServerError)
			return
		}

		if runtime.GOOS == "darwin" {
			RestoreMacOSProcesses(appTargets)
		}

		// Log audit event
		auditQ := `INSERT INTO audit_logs (id, user_id, action, details, timestamp)
		          VALUES ($1, $2, 'POLICY_DELETED', $3, CURRENT_TIMESTAMP)`
		_, _ = h.db.ExecContext(r.Context(), auditQ, uuid.New().String(), claims.UserID.String(), fmt.Sprintf("Deleted policy %s", policyID))
	}

	if h.wsHub != nil {
		h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
			Event: "POLICY_DELETED",
			Payload: map[string]string{
				"policyId": policyID,
			},
		})
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "DELETED", "id": policyID})
}

// RestoreMacOSProcesses unhides any matching macOS application windows case-insensitively by process name or bundle ID.
func RestoreMacOSProcesses(appTargets []string) {
	if runtime.GOOS != "darwin" {
		return
	}
	for _, appName := range appTargets {
		cleanName := strings.TrimSuffix(strings.TrimSpace(appName), ".app")
		if cleanName == "" {
			continue
		}
		safe := strings.ReplaceAll(strings.ReplaceAll(cleanName, `\`, `\\`), `"`, `\"`)
		script := fmt.Sprintf(`tell application "System Events"
			repeat with p in (every application process whose background only is false)
				try
					if (name of p as string) is "%s" or (bundle identifier of p as string) is "%s" then set visible of p to true
				end try
			end repeat
		end tell`, safe, safe)
		_ = exec.Command("osascript", "-e", script).Run()
	}
}

func (h *Handler) TogglePolicy(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	policyID := chi.URLParam(r, "id")
	if policyID == "" {
		http.Error(w, `{"error":"Policy ID required"}`, http.StatusBadRequest)
		return
	}

	if h.db != nil {
		q := `UPDATE policies SET is_enabled = CASE WHEN is_enabled = 1 THEN 0 ELSE 1 END, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND user_id = $2`
		_, err := h.db.ExecContext(r.Context(), q, policyID, claims.UserID.String())
		if err != nil {
			logger.Error("Failed to toggle policy", "error", err)
			http.Error(w, `{"error":"Database error"}`, http.StatusInternalServerError)
			return
		}

		// If policy was just disabled, restore any hidden macOS app windows
		var isEnabledNow int
		if err := h.db.QueryRowContext(r.Context(), `SELECT is_enabled FROM policies WHERE id = $1`, policyID).Scan(&isEnabledNow); err == nil && isEnabledNow == 0 {
			var appTargets []string
			if trows, terr := h.db.QueryContext(r.Context(), `SELECT target_value FROM policy_targets WHERE policy_id = $1 AND UPPER(target_type) = 'APP'`, policyID); terr == nil {
				for trows.Next() {
					var tv string
					if err := trows.Scan(&tv); err == nil && tv != "" {
						appTargets = append(appTargets, tv)
					}
				}
				trows.Close()
			}
			RestoreMacOSProcesses(appTargets)
		}

		if h.wsHub != nil {
			h.wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
				Event: "POLICY_UPDATED",
				Payload: map[string]interface{}{
					"policyId": policyID,
					"action":   "TOGGLE",
				},
			})
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`{"status":"OK"}`))
}

func (h *Handler) SimulatePolicy(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	userID := ""
	if ok {
		userID = claims.UserID.String()
	}

	var req SimulationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid simulation payload"}`, http.StatusBadRequest)
		return
	}

	sim := NewSimulator(nil, h.db)
	result := sim.Simulate(userID, req)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(result)
}

func (h *Handler) ExplainPolicy(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	userID := ""
	if ok {
		userID = claims.UserID.String()
	}

	var req ExplainRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid explain payload"}`, http.StatusBadRequest)
		return
	}

	sim := NewSimulator(nil, h.db)
	result := sim.Explain(userID, req)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(result)
}

type PolicySyncResponse struct {
	PolicyVersion int       `json:"policyVersion"`
	Policies      []Policy  `json:"policies"`
	ServerTime    time.Time `json:"serverTime"`
	SyncCursor    string    `json:"syncCursor"`
	Status        string    `json:"status"`
}

func (h *Handler) SyncDevicePolicies(w http.ResponseWriter, r *http.Request) {
	var userID uuid.UUID
	var deviceIDStr string

	if devCtx, ok := middleware.GetDeviceClaims(r.Context()); ok {
		userID = devCtx.UserID
		deviceIDStr = devCtx.DeviceID.String()
	} else if claims, ok := middleware.GetUserClaims(r.Context()); ok {
		userID = claims.UserID
	} else {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	policiesList := []Policy{}
	maxVersion := 1

	if h.db != nil {
		q := `SELECT id, user_id, name, limit_seconds, period, schedule_cron, timezone, enforcement_mode, is_enabled, version, created_at, updated_at
		      FROM policies WHERE user_id = $1 AND is_enabled = 1 ORDER BY version DESC`
		rows, err := h.db.QueryContext(r.Context(), q, userID.String())
		if err == nil {
			for rows.Next() {
				var idStr, uidStr, perStr, enfStr string
				var isEnabledInt int
				var p Policy
				var cron sql.NullString
				if err := rows.Scan(&idStr, &uidStr, &p.Name, &p.LimitSeconds, &perStr, &cron, &p.Timezone, &enfStr, &isEnabledInt, &p.Version, &p.CreatedAt, &p.UpdatedAt); err == nil {
					p.ID, _ = uuid.Parse(idStr)
					p.UserID, _ = uuid.Parse(uidStr)
					p.Period = Period(perStr)
					p.EnforcementMode = EnforcementMode(enfStr)
					p.IsEnabled = (isEnabledInt == 1)
					if cron.Valid {
						p.ScheduleCron = cron.String
					}
					if strings.HasPrefix(p.ScheduleCron, "BLOCK_UNTIL:") {
						ms, _ := strconv.ParseInt(strings.TrimPrefix(p.ScheduleCron, "BLOCK_UNTIL:"), 10, 64)
						if ms > 0 && time.Now().UTC().UnixMilli() >= ms {
							_, _ = h.db.ExecContext(r.Context(), `UPDATE policies SET is_enabled = 0 WHERE id = $1`, idStr)
							continue
						}
						if ms > 0 {
							p.ExpiresAtMs = ms
							p.BlockMode = "TIMER"
						}
					} else if p.LimitSeconds == 0 && p.EnforcementMode == ModeBlock {
						p.BlockMode = "INDEFINITE"
					}
					if p.Version > maxVersion {
						maxVersion = p.Version
					}
					policiesList = append(policiesList, p)
				}
			}
			rows.Close()

			for i := range policiesList {
				tq := `SELECT id, policy_id, target_type, target_value FROM policy_targets WHERE policy_id = $1`
				trows, terr := h.db.QueryContext(r.Context(), tq, policiesList[i].ID.String())
				if terr == nil {
					policiesList[i].Targets = []PolicyTarget{}
					for trows.Next() {
						var tidStr, tpidStr, ttypeStr, tval string
						if err := trows.Scan(&tidStr, &tpidStr, &ttypeStr, &tval); err == nil {
							tid, _ := uuid.Parse(tidStr)
							tpid, _ := uuid.Parse(tpidStr)
							policiesList[i].Targets = append(policiesList[i].Targets, PolicyTarget{
								ID:          tid,
								PolicyID:    tpid,
								TargetType:  TargetType(ttypeStr),
								TargetValue: tval,
							})
						}
					}
					trows.Close()
				}
			}
		}
	}

	clientPlatform := strings.ToUpper(r.Header.Get("X-Client-Platform"))
	if clientPlatform == "" {
		clientPlatform = strings.ToUpper(r.Header.Get("X-Client-Type"))
	}
	if clientPlatform == "" {
		clientPlatform = strings.ToUpper(r.URL.Query().Get("platform"))
	}

	if h.db != nil && deviceIDStr != "" && clientPlatform == "" {
		var plat string
		err := h.db.QueryRowContext(r.Context(), `SELECT platform FROM devices WHERE id = $1`, deviceIDStr).Scan(&plat)
		if err == nil {
			clientPlatform = strings.ToUpper(plat)
		}
	}

	filteredPolicies := []Policy{}
	for _, p := range policiesList {
		// 1. Device assignment scoping check: if policy is explicitly assigned to nodes, ensure this node is included
		if h.db != nil && deviceIDStr != "" {
			var assignmentCount int
			err := h.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM policy_assignments WHERE policy_id = $1`, p.ID.String()).Scan(&assignmentCount)
			if err == nil && assignmentCount > 0 {
				var assignedToThisDev int
				err := h.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM policy_assignments WHERE policy_id = $1 AND device_id = $2`, p.ID.String(), deviceIDStr).Scan(&assignedToThisDev)
				if err == nil && assignedToThisDev == 0 {
					continue // Target device is not assigned this policy
				}
			}
		}

		// 2. Capability negotiation & target pruning
		// WebExtension clients can only enforce DOMAIN_BLOCKING (TargetWebsite, TargetDomain, TargetCategory), NOT TargetApp native processes
		if clientPlatform == "WEB_EXTENSION" || clientPlatform == "EXTENSION" {
			prunedTargets := []PolicyTarget{}
			for _, t := range p.Targets {
				if t.TargetType != TargetApp {
					prunedTargets = append(prunedTargets, t)
				}
			}
			if len(prunedTargets) == 0 && len(p.Targets) > 0 {
				continue // Skip policy as it only contains native app targets unsupported by extension
			}
			p.Targets = prunedTargets
		}

		filteredPolicies = append(filteredPolicies, p)
	}

	policiesList = filteredPolicies

	if h.db != nil && deviceIDStr != "" {
		now := time.Now().UTC()
		_, _ = h.db.ExecContext(r.Context(), `UPDATE sync_cursors SET last_policy_version = $1, last_sync_at = $2, updated_at = $2 WHERE device_id = $3`,
			maxVersion, now, deviceIDStr)
	}

	now := time.Now().UTC()
	cursor := fmt.Sprintf("cur_v%d_%d", maxVersion, now.Unix())

	resp := PolicySyncResponse{
		PolicyVersion: maxVersion,
		Policies:      policiesList,
		ServerTime:    now,
		SyncCursor:    cursor,
		Status:        "UP_TO_DATE",
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Policy-Version", fmt.Sprintf("%d", maxVersion))
	w.Header().Set("ETag", fmt.Sprintf(`"v%d"`, maxVersion))
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}
