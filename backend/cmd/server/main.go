package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"sort"
	"strings"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	chiMiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/google/uuid"

	"github.com/focusguard/focusguard/backend/internal/analytics"
	"github.com/focusguard/focusguard/backend/internal/appcontrol"
	"github.com/focusguard/focusguard/backend/internal/audit"
	"github.com/focusguard/focusguard/backend/internal/auth"
	"github.com/focusguard/focusguard/backend/internal/collector"
	"github.com/focusguard/focusguard/backend/internal/commands"
	"github.com/focusguard/focusguard/backend/internal/devices"
	"github.com/focusguard/focusguard/backend/internal/enrollment"
	"github.com/focusguard/focusguard/backend/internal/events"
	"github.com/focusguard/focusguard/backend/internal/focus"
	"github.com/focusguard/focusguard/backend/internal/health"
	"github.com/focusguard/focusguard/backend/internal/middleware"
	"github.com/focusguard/focusguard/backend/internal/pairing"
	"github.com/focusguard/focusguard/backend/internal/policies"
	"github.com/focusguard/focusguard/backend/internal/usage"
	"github.com/focusguard/focusguard/backend/pkg/database"
	"github.com/focusguard/focusguard/backend/pkg/logger"
)

func loadEnvFile(paths ...string) {
	for _, p := range paths {
		data, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			parts := strings.SplitN(line, "=", 2)
			if len(parts) == 2 {
				k := strings.TrimSpace(parts[0])
				v := strings.Trim(strings.TrimSpace(parts[1]), `"'`)
				if os.Getenv(k) == "" {
					_ = os.Setenv(k, v)
				}
			}
		}
	}
}

func main() {
	loadEnvFile(".env", "backend/.env", "../.env")
	logger.Info("Starting FocusGuard Multi-Device Production Server...")

	// Environment configuration
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	jwtSecret := os.Getenv("JWT_SECRET")
	envMode := os.Getenv("ENV")
	if envMode == "" {
		envMode = os.Getenv("NODE_ENV")
	}

	if jwtSecret == "" {
		if envMode == "production" {
			logger.Fatal("Production security failure: JWT_SECRET must be set in production mode")
		}
		jwtSecret = "focusguard_super_secret_jwt_key_2026"
		logger.Warn("Using default development JWT_SECRET. Do not use in production.")
	} else if envMode == "production" && (jwtSecret == "focusguard_super_secret_jwt_key_2026" || len(jwtSecret) < 32) {
		logger.Fatal("Production security failure: JWT_SECRET must be unique and at least 32 characters long in production mode")
	}

	// Database setup (Auto SQLite fallback if Postgres is absent)
	dbHost := os.Getenv("DB_HOST")
	dbPort := os.Getenv("DB_PORT")
	dbUser := os.Getenv("DB_USER")
	dbPassword := os.Getenv("DB_PASSWORD")
	dbName := os.Getenv("DB_NAME")

	var dbConn *database.Config
	if dbHost != "" && dbUser != "" {
		dbConn = &database.Config{
			Host:     dbHost,
			Port:     dbPort,
			User:     dbUser,
			Password: dbPassword,
			DBName:   dbName,
		}
	}

	db, err := database.Connect(dbConn)
	if err != nil {
		logger.Error("Database connection warning", "error", err.Error())
	} else if db != nil {
		defer db.Close()
	}

	// Domain Services & Handlers
	tokenService := auth.NewTokenService(jwtSecret)
	policyEvaluator := policies.NewEvaluator()
	wsHub := events.NewHub()
	if db != nil {
		wsHub.SetDB(db)
	}

	go wsHub.Run()

	analyticsHandler := analytics.NewHandler(db)
	authHandler := auth.NewHandler(db, tokenService)
	devicesHandler := devices.NewHandler(db, wsHub)
	pairingHandler := pairing.NewHandler(db, tokenService, wsHub)
	policiesHandler := policies.NewHandler(db, wsHub)
	usageHandler := usage.NewHandler(db, policyEvaluator, wsHub)
	focusHandler := focus.NewHandler(db, wsHub)
	enrollmentHandler := enrollment.NewHandler(db, tokenService, wsHub)
	commandsHandler := commands.NewHandler(db, wsHub)
	auditHandler := audit.NewHandler(db)
	protectionHandler := health.NewProtectionHandler(db, wsHub)
	batchEventsHandler := events.NewBatchHandler(db, wsHub)
	appControlHandler := appcontrol.NewHandler(db, wsHub)

	// Ensure default primary owner exists for instant zero-friction usability
	defaultUserID := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	defaultDeviceID := uuid.MustParse("00000000-0000-0000-0000-000000000002")
	if db != nil {
		pwHash, _ := auth.HashPassword("focusguard123")
		_, _ = db.Exec(`INSERT INTO users (id, email, password_hash, created_at, updated_at)
		                VALUES ($1, 'demo@focusguard.local', $2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		                ON CONFLICT (id) DO NOTHING`, defaultUserID.String(), pwHash)

		// Real Local Host Device
		hostName, err := os.Hostname()
		if err != nil || hostName == "" {
			hostName = "MacBook Pro"
		}
		platform := "MACOS"
		if runtime.GOOS == "windows" {
			platform = "WINDOWS"
		} else if runtime.GOOS == "linux" {
			platform = "LINUX"
		}

		osVer := fmt.Sprintf("%s (%s)", runtime.GOOS, runtime.GOARCH)

		_, _ = db.Exec(`INSERT INTO devices (id, user_id, device_name, platform, client_type, os_version, app_version, role, is_managed, status, protection_state, policy_version, last_seen_at, created_at)
		                VALUES ($1, $2, $3, $4, 'MACOS_AGENT', $5, '1.0.0', 'OWNER', 0, 'ACTIVE', 'PROTECTED', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		                ON CONFLICT (id) DO NOTHING`, defaultDeviceID.String(), defaultUserID.String(), hostName, platform, osVer)

		extDeviceID := "5028eea4-8da8-431a-91c7-d637a6837f9f"
		_, _ = db.Exec(`INSERT INTO devices (id, user_id, device_name, platform, client_type, os_version, app_version, role, is_managed, status, protection_state, policy_version, last_seen_at, created_at)
		                VALUES ($1, $2, 'Google Chrome Extension', 'WEB_EXTENSION', 'EXTENSION', $3, '1.0.0', 'MANAGED', 1, 'ACTIVE', 'PROTECTED', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		                ON CONFLICT (id) DO NOTHING`, extDeviceID, defaultUserID.String(), osVer)

		// Optional initial policies ONLY if explicitly requested via FG_SEED_DEFAULTS=true (clean slate by default)
		if os.Getenv("FG_SEED_DEFAULTS") == "true" {
			var polCount int
			_ = db.QueryRow(`SELECT COUNT(*) FROM policies WHERE user_id = $1`, defaultUserID.String()).Scan(&polCount)
			if polCount == 0 {
				pol1ID := "00000000-0000-0000-0000-000000000010"
				_, _ = db.Exec(`INSERT INTO policies (id, user_id, name, limit_seconds, period, timezone, enforcement_mode, is_enabled, version, created_at, updated_at)
				                VALUES ($1, $2, 'Social & Video Attention Budget', 1800, 'DAILY', 'UTC', 'BLOCK', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
					pol1ID, defaultUserID.String())

				targets1 := []string{"youtube.com", "instagram.com", "reddit.com", "tiktok.com", "facebook.com", "x.com"}
				for _, t := range targets1 {
					_, _ = db.Exec(`INSERT INTO policy_targets (id, policy_id, target_type, target_value)
					                VALUES ($1, $2, 'WEBSITE', $3)`, uuid.New().String(), pol1ID, t)
				}
			}
		}
	}

	// Real macOS Background Activity Collector
	activityCollector := collector.NewActivityCollector(db, policyEvaluator, wsHub, defaultUserID, defaultDeviceID)
	activityCollector.Start()
	defer activityCollector.Stop()

	// Rate Limiters
	authLimiter := middleware.NewRateLimiter(20, time.Minute)
	pairingLimiter := middleware.NewRateLimiter(30, time.Minute)

	// HTTP Router (Chi)
	r := chi.NewRouter()

	r.Use(middleware.RequestIDMiddleware)
	r.Use(middleware.SecurityHeadersMiddleware)
	r.Use(middleware.MaxBodyBytesMiddleware(1 << 20))
	r.Use(chiMiddleware.Logger)
	r.Use(chiMiddleware.Recoverer)
	r.Use(chiMiddleware.Timeout(30 * time.Second))

	allowedOrigins := []string{"*"}
	allowCreds := false
	if customOrigins := os.Getenv("ALLOWED_ORIGINS"); customOrigins != "" {
		allowedOrigins = strings.Split(customOrigins, ",")
		allowCreds = true
	} else if envMode != "production" {
		allowedOrigins = []string{
			"http://localhost:3000",
			"http://localhost:3001",
			"http://localhost:5173",
			"http://localhost:8080",
			"http://127.0.0.1:3000",
			"http://127.0.0.1:3001",
			"http://127.0.0.1:5173",
			"http://127.0.0.1:8080",
			"chrome-extension://*",
			"moz-extension://*",
		}
		allowCreds = true
	}

	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   allowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-CSRF-Token", "X-Request-ID", "If-None-Match"},
		ExposedHeaders:   []string{"Link", "X-Server-Timestamp", "X-Request-ID", "X-Policy-Version", "ETag"},
		AllowCredentials: allowCreds,
		MaxAge:           300,
	}))

	// Public Health & Readiness
	r.Get("/health", health.Handler)
	r.Get("/api/v1/health", health.Handler)
	r.Get("/api/lan-info", func(w http.ResponseWriter, r *http.Request) {
		ips := localLANIPv4s()
		primaryIP := "127.0.0.1"
		if len(ips) > 0 {
			primaryIP = ips[0]
		}
		proxyPort := os.Getenv("WEB_PROXY_PORT")
		if proxyPort == "" {
			proxyPort = "3001"
		}
		lanOrigin := fmt.Sprintf("http://%s:%s", primaryIP, port)
		lanUrls := make([]string, 0, len(ips)*2)
		for _, ip := range ips {
			lanUrls = append(lanUrls, fmt.Sprintf("http://%s:%s/api/v1", ip, port))
			if proxyPort != port {
				lanUrls = append(lanUrls, fmt.Sprintf("http://%s:%s/api/v1", ip, proxyPort))
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-cache")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"ip":          primaryIP,
			"port":        port,
			"primaryMode": "SAME_NETWORK_LAN",
			"lanOrigin":   lanOrigin,
			"apiUrl":      fmt.Sprintf("%s/api/v1", lanOrigin),
			"lanUrls":     lanUrls,
			"ips":         ips,
		})
	})
	r.Get("/ready", func(w http.ResponseWriter, r *http.Request) {
		if db != nil {
			if pingErr := db.Ping(); pingErr != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"status":"DOWN","reason":"Database unreachable"}`))
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"READY","database":"UP"}`))
	})

	// Public Auth Routes (with Rate Limiting)
	r.Group(func(publicAuth chi.Router) {
		publicAuth.Use(authLimiter)
		publicAuth.Post("/api/v1/auth/register", authHandler.Register)
		publicAuth.Post("/api/v1/auth/login", authHandler.Login)
	})
	r.Post("/api/v1/auth/refresh", authHandler.Refresh)
	r.Post("/api/v1/auth/logout", authHandler.Logout)

	// Public Pairing Client Routes (Device initiated enrollment request & status polling)
	r.Group(func(pairRouter chi.Router) {
		pairRouter.Use(pairingLimiter)
		pairRouter.Post("/api/v1/pairing/sessions/{id}/request", pairingHandler.SubmitRequest)
		pairRouter.Post("/api/v1/pairing/request", pairingHandler.SubmitRequest)
	})
	r.Get("/api/v1/pairing/sessions/{id}", pairingHandler.GetSession)
	r.Get("/api/v1/pairing/sessions/{id}/status", pairingHandler.PollStatus)

	// Legacy Enrollment Bridge (Phase 1 client compatibility)
	r.Post("/api/v1/enrollment/claim", enrollmentHandler.ClaimEnrollment)

	// Real-Time WebSocket Endpoint (with token verification & device revocation checking)
	r.Get("/ws", func(w http.ResponseWriter, r *http.Request) {
		wsHub.ServeWS(tokenService, db, w, r)
	})

	// Protected Routes (JWT User Auth - Owner operations)
	r.Group(func(r chi.Router) {
		r.Use(middleware.AuthMiddleware(tokenService))

		// User profile
		r.Get("/api/v1/auth/me", authHandler.Me)

		// Device Management (Owner)
		r.Post("/api/v1/devices/register", devicesHandler.RegisterDevice)
		r.Get("/api/v1/devices", devicesHandler.ListDevices)
		r.Patch("/api/v1/devices/{id}", devicesHandler.UpdateDevice)
		r.Post("/api/v1/devices/{id}/revoke", devicesHandler.RevokeDevice)
		r.Get("/api/v1/devices/{id}/apps", devicesHandler.GetDeviceApps)
		r.Post("/api/v1/devices/{id}/sync", devicesHandler.SyncDeviceNow)
		r.Post("/api/v1/devices/{id}/apps/block", devicesHandler.BlockDeviceApp)
		r.Post("/api/v1/devices/{id}/apps/unblock", devicesHandler.UnblockDeviceApp)
		r.Post("/api/v1/system/reset", func(w http.ResponseWriter, r *http.Request) {
			claims, ok := middleware.GetUserClaims(r.Context())
			if !ok {
				http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
				return
			}
			var body struct {
				WipeDevices bool `json:"wipeDevices"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if db != nil {
				uid := claims.UserID.String()
				_, _ = db.Exec(`DELETE FROM policy_assignments WHERE policy_id IN (SELECT id FROM policies WHERE user_id = $1)`, uid)
				_, _ = db.Exec(`DELETE FROM policy_targets WHERE policy_id IN (SELECT id FROM policies WHERE user_id = $1)`, uid)
				_, _ = db.Exec(`DELETE FROM policies WHERE user_id = $1`, uid)
				_, _ = db.Exec(`DELETE FROM usage_aggregates WHERE user_id = $1`, uid)
				_, _ = db.Exec(`DELETE FROM processed_usage_deltas`)
				_, _ = db.Exec(`DELETE FROM sync_idempotency_records`)
				_, _ = db.Exec(`DELETE FROM blocked_events WHERE user_id = $1`, uid)
				_, _ = db.Exec(`DELETE FROM focus_sessions WHERE user_id = $1`, uid)
				_, _ = db.Exec(`DELETE FROM time_extension_requests WHERE user_id = $1`, uid)
				_, _ = db.Exec(`DELETE FROM remote_commands WHERE issued_by = $1`, uid)
				_, _ = db.Exec(`DELETE FROM audit_logs WHERE user_id = $1`, uid)
				if body.WipeDevices {
					_, _ = db.Exec(`DELETE FROM devices WHERE user_id = $1 AND role != 'OWNER'`, uid)
				} else {
					_, _ = db.Exec(`UPDATE devices SET protection_state = 'PROTECTED', policy_version = policy_version + 1 WHERE user_id = $1`, uid)
				}
			}
			wsHub.BroadcastToUser(claims.UserID, events.EventMessage{
				Event:   "POLICY_UPDATED",
				Payload: map[string]interface{}{"reason": "SYSTEM_CLEAN_RESET"},
			})
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"success":true,"message":"Server state cleared for a clean new start"}`))
		})

		// Pairing Management (Owner)
		r.Post("/api/v1/pairing/sessions", pairingHandler.CreateSession)
		r.Post("/api/v1/pairing/start", pairingHandler.CreateSession)
		r.Get("/api/v1/pairing/pending", pairingHandler.ListPendingSessions)
		r.Post("/api/v1/pairing/sessions/{id}/approve", pairingHandler.ApproveRequest)
		r.Post("/api/v1/pairing/sessions/{id}/reject", pairingHandler.RejectRequest)
		r.Post("/api/v1/pairing/sessions/{id}/cancel", pairingHandler.CancelSession)

		// Legacy Enrollment (Owner)
		r.Post("/api/v1/enrollment/create", enrollmentHandler.CreateEnrollment)
		r.Get("/api/v1/enrollment/pending", enrollmentHandler.ListPendingEnrollments)

		// Policies (Owner)
		r.Post("/api/v1/policies", policiesHandler.CreatePolicy)
		r.Get("/api/v1/policies", policiesHandler.ListPolicies)
		r.Delete("/api/v1/policies/{id}", policiesHandler.DeletePolicy)
		r.Post("/api/v1/policies/{id}/toggle", policiesHandler.TogglePolicy)
		r.Post("/api/v1/policies/simulate", policiesHandler.SimulatePolicy)
		r.Post("/api/v1/policies/explain", policiesHandler.ExplainPolicy)

		// Local & Host Application Control + Time Extension Approvals
		r.Get("/api/v1/apps/running", appControlHandler.ListRunningApps)
		r.Post("/api/v1/apps/control", appControlHandler.ControlApp)
		r.Get("/api/v1/requests/pending", appControlHandler.ListPendingExtensionRequests)
		r.Post("/api/v1/requests/{id}/decide", appControlHandler.DecideExtensionRequest)

		// Commands & Audit
		r.Post("/api/v1/commands/dispatch", commandsHandler.DispatchCommand)
		r.Get("/api/v1/commands/history", commandsHandler.ListCommandHistory)
		r.Get("/api/v1/audit/logs", auditHandler.GetAuditLogs)

		// Fleet Health & Diagnostics
		r.Get("/api/v1/health/fleet", protectionHandler.GetFleetHealth)
		r.Post("/api/v1/health/tamper", protectionHandler.ReportTamperEvent)
		r.Post("/api/v1/health/diagnostics", protectionHandler.RunDiagnostics)

		// Analytics
		r.Get("/api/v1/analytics/daily", analyticsHandler.GetDailyAnalytics)
		r.Get("/api/v1/analytics/websites", analyticsHandler.GetWebsiteAnalytics)
		r.Get("/api/v1/analytics/weekly", analyticsHandler.GetWeeklyAnalytics)
		r.Get("/api/v1/analytics/timeline", analyticsHandler.GetTimeline)
		r.Get("/api/v1/analytics/enforcement-timeline", analyticsHandler.GetEnforcementTimeline)
		r.Get("/api/v1/analytics/recommendations", analyticsHandler.GetRecommendations)
		r.Post("/api/v1/analytics/interval-union", analyticsHandler.CalculateIntervalUnionEndpoint)

		// Focus Sessions
		r.Post("/api/v1/focus/start", focusHandler.StartFocus)
		r.Post("/api/v1/focus/end", focusHandler.EndFocus)
		r.Get("/api/v1/focus/active", focusHandler.GetActiveFocus)
		r.Get("/api/v1/focus/presets", focusHandler.GetFocusPresets)
	})

	// Device or User Authenticated Endpoints (Sync, Heartbeat, Events, Commands)
	r.Group(func(r chi.Router) {
		r.Use(middleware.DeviceOrUserAuthMiddleware(db, tokenService))

		r.Post("/api/v1/devices/{id}/heartbeat", devicesHandler.Heartbeat)
		r.Get("/api/v1/device/policies/sync", policiesHandler.SyncDevicePolicies)
		r.Post("/api/v1/usage/sync", usageHandler.SyncUsage)
		r.Post("/api/v1/events/batch", batchEventsHandler.HandleBatchEvents)
		r.Post("/api/v1/commands/{id}/ack", commandsHandler.AcknowledgeCommand)
		r.Get("/api/v1/commands/pending", commandsHandler.GetPendingCommands)
		r.Post("/api/v1/requests/extension", appControlHandler.CreateTimeExtensionRequest)
	})

	server := &http.Server{
		Addr:         ":" + port,
		Handler:      r,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	lanStopCh := make(chan struct{})
	go startLANDiscoveryResponder(lanStopCh, port)

	go func() {
		logger.Info("FocusGuard Multi-Device Server running", "port", port)
		if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("Server error", "error", err)
		}
	}()

	// Graceful Shutdown
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	close(lanStopCh)
	logger.Info("Shutting down FocusGuard Server...")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := server.Shutdown(ctx); err != nil {
		logger.Error("Server forced shutdown", "error", err)
	}

	logger.Info("FocusGuard Server exited cleanly.")
}

func isVirtualInterfaceName(name string) bool {
	lower := strings.ToLower(name)
	for _, prefix := range []string{"utun", "tun", "tap", "bridge", "docker", "veth", "vmnet", "vboxnet", "awdl", "llw", "anpi", "gif", "stf"} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func interfaceScore(name string, ip net.IP) int {
	score := 0
	lower := strings.ToLower(name)
	if isVirtualInterfaceName(lower) {
		score -= 100
	}
	if strings.HasPrefix(lower, "en0") || strings.HasPrefix(lower, "wlan") {
		score += 50
	} else if strings.HasPrefix(lower, "en") || strings.HasPrefix(lower, "eth") || strings.HasPrefix(lower, "wl") {
		score += 35
	}
	b := ip.To4()
	if b != nil {
		switch {
		case b[0] == 192 && b[1] == 168:
			score += 30
		case b[0] == 10:
			score += 20
		case b[0] == 172 && b[1] >= 16 && b[1] <= 31:
			score += 15
		}
	}
	return score
}

func localLANIPv4s() []string {
	type ipCandidate struct {
		ip    string
		score int
	}
	var candidates []ipCandidate
	seen := make(map[string]bool)
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		if isVirtualInterfaceName(iface.Name) {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipNet.IP.To4()
			if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() || ip4.IsMulticast() {
				continue
			}
			s := ip4.String()
			if !seen[s] {
				seen[s] = true
				candidates = append(candidates, ipCandidate{
					ip:    s,
					score: interfaceScore(iface.Name, ip4),
				})
			}
		}
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		return candidates[i].score > candidates[j].score
	})
	ips := make([]string, 0, len(candidates))
	for _, c := range candidates {
		ips = append(ips, c.ip)
	}
	return ips
}

func startLANDiscoveryResponder(stopCh <-chan struct{}, apiPort string) {
	proxyPort := os.Getenv("WEB_PROXY_PORT")
	if proxyPort == "" {
		proxyPort = "3001"
	}
	pc, err := net.ListenPacket("udp4", ":38491")
	if err != nil {
		logger.Warn("LAN UDP discovery listener unavailable", "error", err)
		return
	}
	logger.Info("FocusGuard LAN UDP discovery listening", "udpPort", 38491, "proxyPort", proxyPort, "apiPort", apiPort)

	go func() {
		<-stopCh
		_ = pc.Close()
	}()

	buf := make([]byte, 512)
	for {
		n, addr, err := pc.ReadFrom(buf)
		if err != nil {
			select {
			case <-stopCh:
				return
			default:
				continue
			}
		}
		msg := strings.TrimSpace(string(buf[:n]))
		if !strings.HasPrefix(msg, "FOCUSGUARD_DISCOVER") {
			continue
		}
		ips := localLANIPv4s()
		urls := make([]string, 0, len(ips)*2)
		for _, ip := range ips {
			urls = append(urls, fmt.Sprintf("http://%s:%s/api/v1", ip, proxyPort))
		}
		if apiPort != "" && apiPort != proxyPort {
			for _, ip := range ips {
				urls = append(urls, fmt.Sprintf("http://%s:%s/api/v1", ip, apiPort))
			}
		}
		payload, _ := json.Marshal(map[string]interface{}{
			"service":   "focusguard",
			"proxyPort": proxyPort,
			"apiPort":   apiPort,
			"ips":       ips,
			"urls":      urls,
			"timestamp": time.Now().Unix(),
		})
		_, _ = pc.WriteTo(payload, addr)
	}
}
