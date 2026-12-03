package analytics

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/focusguard/focusguard/backend/internal/middleware"
	"github.com/focusguard/focusguard/backend/pkg/logger"
)

type Handler struct {
	db *sql.DB
}

func NewHandler(db *sql.DB) *Handler {
	return &Handler{db: db}
}

// CalculateAttentionScore implements a transparent formula:
// Focus (max 40) + Limit Adherence (max 30) + Distraction Control (max 20) + Protection Shield (max 10) = 100
func CalculateAttentionScore(focusMins, usedMins, totalBudgetMins, blockedCount int) AttentionScoreBreakdown {
	focusPoints := 0
	if focusMins >= 60 {
		focusPoints = 40
	} else {
		focusPoints = int((float64(focusMins) / 60.0) * 40.0)
	}

	adherencePoints := 30
	if totalBudgetMins > 0 && usedMins > totalBudgetMins {
		overage := usedMins - totalBudgetMins
		adherencePoints = max(0, 30-overage*2)
	}

	distractionDeductions := min(20, (usedMins/15)*5)
	shieldPoints := min(10, blockedCount*2)

	total := max(0, min(100, focusPoints+adherencePoints-distractionDeductions+shieldPoints))

	rating := "NEEDS_IMPROVEMENT"
	if total >= 80 {
		rating = "EXCELLENT"
	} else if total >= 60 {
		rating = "GOOD"
	}

	return AttentionScoreBreakdown{
		OverallScore:          total,
		FocusCompletionPoints: focusPoints,
		LimitAdherencePoints:  adherencePoints,
		DistractionDeductions: distractionDeductions,
		BlockedAttemptsShield: shieldPoints,
		Rating:                rating,
		FormulaSummary:        "Score = Focus(40 max) + Adherence(30 max) - Distraction(20 max) + Protection(10 max)",
	}
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func normalizeTarget(target string) string {
	target = strings.TrimSpace(strings.ToLower(target))
	target = strings.TrimPrefix(target, "www.")
	return target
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
	secs := sec % 60
	if hrs > 0 {
		if secs > 0 {
			return fmt.Sprintf("%dh %dm %ds", hrs, mins, secs)
		}
		return fmt.Sprintf("%dh %dm", hrs, mins)
	}
	if secs > 0 {
		return fmt.Sprintf("%dm %ds", mins, secs)
	}
	return fmt.Sprintf("%dm", mins)
}

func isWebsiteTarget(target string) bool {
	t := strings.ToLower(target)
	if strings.HasPrefix(t, "localhost") {
		return true
	}
	if strings.Contains(t, ".") && !strings.HasSuffix(t, ".app") && !strings.HasPrefix(t, "com.") && !strings.HasPrefix(t, "org.") {
		return true
	}
	return false
}

func maxSecondsPossibleToday() int {
	now := time.Now()
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	elapsed := int(now.Sub(midnight).Seconds()) + 300
	if elapsed < 300 {
		elapsed = 300
	}
	if elapsed > 86400 {
		elapsed = 86400
	}
	return elapsed
}

func categorizeTarget(target string) (category string, isDistraction bool) {
	t := strings.ToLower(strings.TrimSpace(target))
	switch {
	case strings.Contains(t, "youtube") || strings.Contains(t, "netflix") ||
		strings.Contains(t, "twitch") || strings.Contains(t, "vimeo") ||
		strings.Contains(t, "tiktok") || strings.Contains(t, "musically") ||
		strings.Contains(t, "spotify"):
		return "Video & Streaming", true
	case strings.Contains(t, "instagram") || strings.Contains(t, "facebook") ||
		strings.Contains(t, "reddit") || strings.Contains(t, "twitter") ||
		strings.Contains(t, "x.com") || strings.Contains(t, "snapchat") ||
		strings.Contains(t, "pinterest") || strings.Contains(t, "linkedin"):
		return "Social Media", true
	case strings.Contains(t, "steam") || strings.Contains(t, "roblox") ||
		strings.Contains(t, "epicgames") || strings.Contains(t, "minecraft") ||
		strings.Contains(t, "pubg") || strings.Contains(t, "chess"):
		return "Gaming", true
	case strings.Contains(t, "whatsapp") || strings.Contains(t, "telegram") ||
		strings.Contains(t, "discord") || strings.Contains(t, "messenger") ||
		strings.Contains(t, "signal") || strings.Contains(t, "slack") ||
		strings.Contains(t, "messages"):
		return "Messaging", false
	case strings.Contains(t, "chrome") || strings.Contains(t, "safari") ||
		strings.Contains(t, "firefox") || strings.Contains(t, "brave") ||
		strings.Contains(t, "edge") || strings.Contains(t, "opera") ||
		strings.Contains(t, "sbrowser"):
		return "Browser", false
	case strings.Contains(t, "github") || strings.Contains(t, "gitlab") ||
		strings.Contains(t, "stackoverflow") || strings.Contains(t, "localhost") ||
		strings.Contains(t, "terminal") || strings.Contains(t, "code") ||
		strings.Contains(t, "xcode") || strings.Contains(t, "android.studio") ||
		strings.Contains(t, "jetbrains"):
		return "Development & Work", false
	case strings.Contains(t, "edu") || strings.Contains(t, "scholar") ||
		strings.Contains(t, "classroom") || strings.Contains(t, "coursera") ||
		strings.Contains(t, "udemy") || strings.Contains(t, "khanacademy") ||
		strings.Contains(t, "wikipedia"):
		return "Education & Study", false
	case strings.Contains(t, "amazon") || strings.Contains(t, "ebay") ||
		strings.Contains(t, "daraz") || strings.Contains(t, "flipkart"):
		return "Shopping", true
	case strings.Contains(t, "settings") || strings.Contains(t, "packageinstaller") ||
		strings.Contains(t, "systemui") || strings.Contains(t, "finder"):
		return "System & Core", false
	case isWebsiteTarget(t):
		return "Web & Media", false
	default:
		return "Utilities & Apps", false
	}
}

// GET /api/v1/analytics/daily
func (h *Handler) GetDailyAnalytics(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	todayStr := time.Now().UTC().Format("2006-01-02")
	maxCap := maxSecondsPossibleToday()
	resp := DailyAnalyticsResponse{
		Date:               todayStr,
		TotalFocusMinutes:  0,
		BudgetUsedMinutes:  0,
		BudgetTotalMinutes: 90,
		RemainingMinutes:   90,
		TopApplications:    []AppUsageDto{},
		DeviceScreenTimes:  []DeviceScreenTimeDto{},
		BlockedEventsCount: 0,
		ServerTimestamp:    time.Now().UTC().Unix(),
	}

	if h.db != nil {
		// 1. Query cumulative today usage duration bounded per target & day
		usageQ := `SELECT target_value, MAX(total_duration_seconds)
		          FROM usage_aggregates
		          WHERE user_id = $1 AND date = $2
		          GROUP BY target_value
		          ORDER BY MAX(total_duration_seconds) DESC`
		rows, err := h.db.QueryContext(r.Context(), usageQ, claims.UserID.String(), todayStr)
		if err == nil {
			targetSums := make(map[string]int)
			for rows.Next() {
				var targetVal string
				var sec int
				if err := rows.Scan(&targetVal, &sec); err == nil {
					if sec > maxCap {
						sec = maxCap
					}
					norm := normalizeTarget(targetVal)
					if sec > targetSums[norm] {
						targetSums[norm] = sec
					}
				}
			}
			rows.Close()

			type kv struct {
				Key string
				Val int
			}
			var ss []kv
			for k, v := range targetSums {
				ss = append(ss, kv{k, v})
			}
			sort.Slice(ss, func(i, j int) bool {
				return ss[i].Val > ss[j].Val
			})

			distractionSec := 0
			for _, item := range ss {
				cat, isDist := categorizeTarget(item.Key)
				if isDist {
					distractionSec += item.Val
				}
				resp.TopApplications = append(resp.TopApplications, AppUsageDto{
					Name:         item.Key,
					TargetValue:  item.Key,
					Category:     cat,
					UsedMinutes:  item.Val / 60,
					UsedSeconds:  item.Val,
					LimitMinutes: 30,
				})
			}
			if distractionSec > maxCap {
				distractionSec = maxCap
			}
			resp.BudgetUsedMinutes = distractionSec / 60
		} else {
			logger.Error("Failed to query daily analytics usage", "error", err)
		}

		// 1b. Per-Device Screen-On Time + Per-App Usage
		type rawDevRow struct {
			did, dname, plat, status, actTarget, metaJSON string
		}
		var devList []rawDevRow
		devRows, dErr := h.db.QueryContext(r.Context(), `
			SELECT id, device_name, platform, status, COALESCE(active_target, ''), COALESCE(health_metadata, '{}')
			FROM devices WHERE user_id = $1 AND status != 'REVOKED'
		`, claims.UserID.String())
		if dErr == nil {
			for devRows.Next() {
				var dr rawDevRow
				if err := devRows.Scan(&dr.did, &dr.dname, &dr.plat, &dr.status, &dr.actTarget, &dr.metaJSON); err == nil {
					devList = append(devList, dr)
				}
			}
			devRows.Close()
		}
		for _, dr := range devList {
			var meta map[string]interface{}
			_ = json.Unmarshal([]byte(dr.metaJSON), &meta)
			reportedScreenSec := 0
			if v, ok := meta["screenOnSeconds"].(float64); ok && v > 0 {
				reportedScreenSec = int(v)
			}
			iconByTarget := make(map[string]string)
			labelByTarget := make(map[string]string)
			mergedTargetSec := make(map[string]int)
			if inst, ok := meta["installedApps"].([]interface{}); ok {
				for _, raw := range inst {
					if m, ok := raw.(map[string]interface{}); ok {
						pkg, _ := m["pkg"].(string)
						lbl, _ := m["label"].(string)
						ic, _ := m["icon"].(string)
						if pkg != "" {
							low := strings.ToLower(pkg)
							if ic != "" {
								iconByTarget[low] = ic
							}
							if lbl != "" {
								labelByTarget[low] = lbl
							}
							if uSec, ok := m["usedSeconds"].(float64); ok && int(uSec) > mergedTargetSec[low] {
								mergedTargetSec[low] = int(uSec)
							}
						}
					}
				}
			}
			if rawWebs, ok := meta["websiteUsage"].(map[string]interface{}); ok {
				for dom, v := range rawWebs {
					norm := normalizeTarget(dom)
					if secF, ok := v.(float64); ok && norm != "" && int(secF) > mergedTargetSec[norm] {
						mergedTargetSec[norm] = int(secF)
					}
				}
			}
			aRows, aErr := h.db.QueryContext(r.Context(), `
				SELECT target_value, COALESCE(SUM(total_duration_seconds), 0)
				FROM usage_aggregates
				WHERE user_id = $1 AND device_id = $2 AND date = $3
				GROUP BY target_value ORDER BY SUM(total_duration_seconds) DESC LIMIT 16
			`, claims.UserID.String(), dr.did, todayStr)
			if aErr == nil {
				for aRows.Next() {
					var tv string
					var sec int
					if err := aRows.Scan(&tv, &sec); err == nil && sec > 0 {
						low := normalizeTarget(tv)
						if sec > mergedTargetSec[low] {
							mergedTargetSec[low] = sec
						}
					}
				}
				aRows.Close()
			}
			type devUsageKV struct {
				target string
				sec    int
			}
			var devUsageList []devUsageKV
			sumAggSec := 0
			for k, sec := range mergedTargetSec {
				if sec <= 0 {
					continue
				}
				if sec > maxCap {
					sec = maxCap
				}
				sumAggSec += sec
				devUsageList = append(devUsageList, devUsageKV{target: k, sec: sec})
			}
			sort.Slice(devUsageList, func(i, j int) bool { return devUsageList[i].sec > devUsageList[j].sec })
			var topApps []AppUsageDto
			for idx, item := range devUsageList {
				if idx >= 8 {
					break
				}
				cat, _ := categorizeTarget(item.target)
				displayName := labelByTarget[item.target]
				if displayName == "" {
					displayName = item.target
				}
				topApps = append(topApps, AppUsageDto{
					Name:        displayName,
					TargetValue: item.target,
					Category:    cat,
					Icon:        iconByTarget[item.target],
					UsedMinutes: item.sec / 60,
					UsedSeconds: item.sec,
				})
			}
			screenSec := reportedScreenSec
			if screenSec == 0 {
				screenSec = sumAggSec
			}
			if screenSec > maxCap {
				screenSec = maxCap
			}
			resp.DeviceScreenTimes = append(resp.DeviceScreenTimes, DeviceScreenTimeDto{
				DeviceID:          dr.did,
				DeviceName:        dr.dname,
				Platform:          dr.plat,
				Status:            dr.status,
				ActiveTarget:      dr.actTarget,
				ScreenOnSeconds:   screenSec,
				ScreenOnFormatted: formatDuration(screenSec),
				TopApps:           topApps,
			})
		}

		// 2. Query completed focus minutes today
		focusQ := `SELECT COALESCE(SUM(duration_minutes), 0) FROM focus_sessions
		          WHERE user_id = $1 AND is_completed = 1 AND started_at >= $2`
		todayStart := time.Now().UTC().Truncate(24 * time.Hour)
		var focusMins int
		if err := h.db.QueryRowContext(r.Context(), focusQ, claims.UserID.String(), todayStart).Scan(&focusMins); err == nil {
			resp.TotalFocusMinutes = focusMins
		}

		// 3. Query blocked events count
		blockedQ := `SELECT COUNT(*) FROM blocked_events WHERE user_id = $1 AND timestamp >= $2`
		var blockedCount int
		if err := h.db.QueryRowContext(r.Context(), blockedQ, claims.UserID.String(), todayStart).Scan(&blockedCount); err == nil {
			resp.BlockedEventsCount = blockedCount
		}

		// 4. Query user policy total limit
		policyQ := `SELECT COALESCE(SUM(limit_seconds), 5400) FROM policies WHERE user_id = $1 AND is_enabled = 1`
		var totalLimitSec int
		if err := h.db.QueryRowContext(r.Context(), policyQ, claims.UserID.String()).Scan(&totalLimitSec); err == nil && totalLimitSec > 0 {
			resp.BudgetTotalMinutes = totalLimitSec / 60
		}
	}

	resp.RemainingMinutes = resp.BudgetTotalMinutes - resp.BudgetUsedMinutes
	if resp.RemainingMinutes < 0 {
		resp.RemainingMinutes = 0
	}

	resp.AttentionScore = CalculateAttentionScore(resp.TotalFocusMinutes, resp.BudgetUsedMinutes, resp.BudgetTotalMinutes, resp.BlockedEventsCount)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}

// GET /api/v1/analytics/websites
func (h *Handler) GetWebsiteAnalytics(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	todayStr := time.Now().UTC().Format("2006-01-02")
	resp := WebsiteAnalyticsResponse{
		Date:          todayStr,
		TotalSeconds:  0,
		FormattedTime: "0s",
		Websites:      []WebsiteUsageDto{},
	}

	if h.db != nil {
		maxCap := maxSecondsPossibleToday()
		usageQ := `SELECT target_value, MAX(total_duration_seconds)
		          FROM usage_aggregates
		          WHERE user_id = $1 AND date = $2
		          GROUP BY target_value
		          ORDER BY MAX(total_duration_seconds) DESC`
		rows, err := h.db.QueryContext(r.Context(), usageQ, claims.UserID.String(), todayStr)
		if err == nil {
			domainSums := make(map[string]int)
			totalSec := 0
			for rows.Next() {
				var targetVal string
				var sec int
				if err := rows.Scan(&targetVal, &sec); err == nil {
					if sec > maxCap {
						sec = maxCap
					}
					norm := normalizeTarget(targetVal)
					if isWebsiteTarget(norm) && sec > domainSums[norm] {
						domainSums[norm] = sec
					}
				}
			}
			rows.Close()

			// Also merge device-reported mobile/browser websiteUsage from health_metadata
			if dRows, dErr := h.db.QueryContext(r.Context(), `SELECT COALESCE(health_metadata, '{}') FROM devices WHERE user_id = $1 AND status != 'REVOKED'`, claims.UserID.String()); dErr == nil {
				for dRows.Next() {
					var metaStr string
					if err := dRows.Scan(&metaStr); err == nil && metaStr != "" && metaStr != "{}" {
						var meta map[string]interface{}
						if json.Unmarshal([]byte(metaStr), &meta) == nil {
							if rawWebs, ok := meta["websiteUsage"].(map[string]interface{}); ok {
								for dom, val := range rawWebs {
									norm := normalizeTarget(dom)
									if secF, ok := val.(float64); ok && isWebsiteTarget(norm) {
										sec := int(secF)
										if sec > maxCap {
											sec = maxCap
										}
										if sec > domainSums[norm] {
											domainSums[norm] = sec
										}
									}
								}
							}
						}
					}
				}
				dRows.Close()
			}
			for _, s := range domainSums {
				totalSec += s
			}
			if totalSec > maxCap {
				totalSec = maxCap
			}

			// Query user policies to match limits
			policyMap := make(map[string]struct {
				Name         string
				LimitSeconds int
			})
			pRows, pErr := h.db.QueryContext(r.Context(), `
				SELECT pt.target_value, p.name, p.limit_seconds
				FROM policy_targets pt
				JOIN policies p ON pt.policy_id = p.id
				WHERE p.user_id = $1 AND p.is_enabled = 1
			`, claims.UserID.String())
			if pErr == nil {
				defer pRows.Close()
				for pRows.Next() {
					var tVal, pName string
					var lSec int
					if err := pRows.Scan(&tVal, &pName, &lSec); err == nil {
						policyMap[normalizeTarget(tVal)] = struct {
							Name         string
							LimitSeconds int
						}{Name: pName, LimitSeconds: lSec}
					}
				}
			}

			type domainKV struct {
				Domain  string
				Seconds int
			}
			var list []domainKV
			for d, s := range domainSums {
				list = append(list, domainKV{Domain: d, Seconds: s})
			}
			sort.Slice(list, func(i, j int) bool {
				return list[i].Seconds > list[j].Seconds
			})

			for _, item := range list {
				cat, isDistract := categorizeTarget(item.Domain)
				pol, hasPol := policyMap[item.Domain]
				dto := WebsiteUsageDto{
					Domain:        item.Domain,
					TotalSeconds:  item.Seconds,
					FormattedTime: formatDuration(item.Seconds),
					UsedMinutes:   item.Seconds / 60,
					Category:      cat,
					IsDistraction: isDistract,
				}
				if hasPol {
					dto.PolicyName = pol.Name
					dto.LimitSeconds = pol.LimitSeconds
					if pol.LimitSeconds > 0 && item.Seconds >= pol.LimitSeconds {
						dto.IsExceeded = true
					}
				}
				resp.Websites = append(resp.Websites, dto)
			}
			resp.TotalSeconds = totalSec
			resp.FormattedTime = formatDuration(totalSec)
		} else {
			logger.Error("Failed to query website analytics", "error", err)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}

// GET /api/v1/analytics/timeline
func (h *Handler) GetTimeline(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	todayStr := time.Now().UTC().Format("2006-01-02")
	resp := TimelineResponse{
		Date:            todayStr,
		Blocks:          []TimelineBlock{},
		ProductiveHours: 0,
		DistractionMins: 0,
		FocusHours:      0,
		TopDistraction:  "None",
	}

	if h.db != nil {
		// 1. Query real usage aggregates for today
		usageQ := `SELECT target_value, SUM(total_duration_seconds)
		          FROM usage_aggregates
		          WHERE user_id = $1 AND date = $2
		          GROUP BY target_value
		          ORDER BY SUM(total_duration_seconds) DESC`
		rows, err := h.db.QueryContext(r.Context(), usageQ, claims.UserID.String(), todayStr)
		if err == nil {
			maxDistractSec := 0
			totalUsageSec := 0
			for rows.Next() {
				var targetVal string
				var sec int
				if err := rows.Scan(&targetVal, &sec); err == nil {
					mins := sec / 60
					if mins <= 0 && sec > 0 {
						mins = 1
					}
					totalUsageSec += sec
					blockType := "PRODUCTIVE"
					category := "APPLICATION"

					lowerTarget := strings.ToLower(targetVal)
					if strings.Contains(lowerTarget, "youtube") || strings.Contains(lowerTarget, "reddit") ||
						strings.Contains(lowerTarget, "netflix") || strings.Contains(lowerTarget, "twitter") ||
						strings.Contains(lowerTarget, "x.com") || strings.Contains(lowerTarget, "instagram") ||
						strings.Contains(lowerTarget, "tiktok") || strings.Contains(lowerTarget, "facebook") {
						blockType = "DISTRACTION"
						category = "MEDIA / SOCIAL"
						resp.DistractionMins += mins
						if sec > maxDistractSec {
							maxDistractSec = sec
							resp.TopDistraction = targetVal
						}
					}

					resp.Blocks = append(resp.Blocks, TimelineBlock{
						Time:            "Today",
						Label:           targetVal,
						Category:        category,
						DurationMinutes: mins,
						BlockType:       blockType,
					})
				}
			}
			rows.Close()
			resp.ProductiveHours = float64(totalUsageSec-resp.DistractionMins*60) / 3600.0
			if resp.ProductiveHours < 0 {
				resp.ProductiveHours = 0
			}
		}

		// 2. Query real focus sessions today
		focusQ := `SELECT duration_minutes, started_at FROM focus_sessions
		          WHERE user_id = $1 AND started_at >= $2`
		todayStart := time.Now().UTC().Truncate(24 * time.Hour)
		frows, err := h.db.QueryContext(r.Context(), focusQ, claims.UserID.String(), todayStart)
		if err == nil {
			defer frows.Close()
			totalFocusMins := 0
			for frows.Next() {
				var fMins int
				var startedAt time.Time
				if err := frows.Scan(&fMins, &startedAt); err == nil {
					totalFocusMins += fMins
					resp.Blocks = append(resp.Blocks, TimelineBlock{
						Time:            startedAt.Format("03:04 PM"),
						Label:           "Remote Focus Lockdown",
						Category:        "FOCUS",
						DurationMinutes: fMins,
						BlockType:       "FOCUS",
					})
				}
			}
			resp.FocusHours = float64(totalFocusMins) / 60.0
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}

// GET /api/v1/analytics/weekly
func (h *Handler) GetWeeklyAnalytics(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	today := time.Now().UTC()
	startOfWeek := today.AddDate(0, 0, -6).Format("2006-01-02")
	endOfWeek := today.Format("2006-01-02")

	resp := WeeklyAnalyticsResponse{
		StartDate:       startOfWeek,
		EndDate:         endOfWeek,
		DailyTrends:     []DailyUsageTrend{},
		TopDistraction:  "None",
		AverageFocus:    "0m / day",
		AttentionScore:  100,
		ServerTimestamp: time.Now().UTC().Unix(),
	}

	// Map of dates to duration in minutes
	dateUsage := make(map[string]int)
	if h.db != nil {
		q := `SELECT date, SUM(total_duration_seconds)
		      FROM usage_aggregates
		      WHERE user_id = $1 AND date >= $2 AND date <= $3
		      GROUP BY date`
		rows, err := h.db.QueryContext(r.Context(), q, claims.UserID.String(), startOfWeek, endOfWeek)
		if err == nil {
			for rows.Next() {
				var d string
				var sec int
				if err := rows.Scan(&d, &sec); err == nil {
					dateUsage[d] = sec / 60
				}
			}
			rows.Close()
		}

		// Query top distraction across the week
		topQ := `SELECT target_value FROM usage_aggregates
		        WHERE user_id = $1 AND date >= $2 AND date <= $3
		        GROUP BY target_value
		        ORDER BY SUM(total_duration_seconds) DESC LIMIT 1`
		var topTarget string
		if err := h.db.QueryRowContext(r.Context(), topQ, claims.UserID.String(), startOfWeek, endOfWeek).Scan(&topTarget); err == nil && topTarget != "" {
			resp.TopDistraction = topTarget
		}

		// Query focus minutes
		var totalFocusMins int
		fQ := `SELECT COALESCE(SUM(duration_minutes), 0) FROM focus_sessions
		      WHERE user_id = $1 AND started_at >= $2`
		_ = h.db.QueryRowContext(r.Context(), fQ, claims.UserID.String(), today.AddDate(0, 0, -6)).Scan(&totalFocusMins)
		if totalFocusMins > 0 {
			avgMins := totalFocusMins / 7
			resp.AverageFocus = fmt.Sprintf("%dm / day", avgMins)
		}
	}

	for i := 6; i >= 0; i-- {
		d := today.AddDate(0, 0, -i).Format("2006-01-02")
		resp.DailyTrends = append(resp.DailyTrends, DailyUsageTrend{
			Date:                 d,
			TotalDurationMinutes: dateUsage[d],
		})
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}

type EnforcementTimelineEvent struct {
	Timestamp string `json:"timestamp"`
	Action    string `json:"action"`
	Target    string `json:"target"`
	Device    string `json:"device"`
	Layer     string `json:"layer"`
	Details   string `json:"details"`
}

type SmartRecommendation struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	Insight         string `json:"insight"`
	SuggestedPolicy string `json:"suggestedPolicy"`
	Target          string `json:"target"`
	LimitMinutes    int    `json:"limitMinutes"`
	Category        string `json:"category"`
}

func (h *Handler) GetEnforcementTimeline(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	events := []EnforcementTimelineEvent{}

	if h.db != nil {
		// Query real audit logs from database
		auditQ := `SELECT action, details, timestamp FROM audit_logs
		          WHERE user_id = $1 ORDER BY timestamp DESC LIMIT 20`
		rows, err := h.db.QueryContext(r.Context(), auditQ, claims.UserID.String())
		if err == nil {
			for rows.Next() {
				var action, details string
				var ts time.Time
				if err := rows.Scan(&action, &details, &ts); err == nil {
					layer := "CLOUD_ENGINE"
					if strings.Contains(action, "DEVICE") || strings.Contains(action, "ENROLL") {
						layer = "FLEET_MGMT"
					} else if strings.Contains(action, "FOCUS") {
						layer = "FOCUS_LOCK"
					} else if strings.Contains(action, "POLICY") {
						layer = "POLICY_SYNC"
					} else if strings.Contains(action, "TAMPER") {
						layer = "SECURITY"
					}

					events = append(events, EnforcementTimelineEvent{
						Timestamp: ts.Format("15:04:05"),
						Action:    action,
						Target:    "Fleet Policies",
						Device:    "Fleet Node",
						Layer:     layer,
						Details:   details,
					})
				}
			}
			rows.Close()
		}

		// Also query blocked_events
		blockQ := `SELECT target_value, timestamp FROM blocked_events
		          WHERE user_id = $1 ORDER BY timestamp DESC LIMIT 10`
		brows, err := h.db.QueryContext(r.Context(), blockQ, claims.UserID.String())
		if err == nil {
			for brows.Next() {
				var targetVal string
				var ts time.Time
				if err := brows.Scan(&targetVal, &ts); err == nil {
					events = append(events, EnforcementTimelineEvent{
						Timestamp: ts.Format("15:04:05"),
						Action:    "LIMIT_EXHAUSTED",
						Target:    targetVal,
						Device:    "Local Node",
						Layer:     "BROWSER_DNR / SINKHOLE",
						Details:   fmt.Sprintf("Attention limit exceeded for %s. Shield active.", targetVal),
					})
				}
			}
			brows.Close()
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(events)
}

func (h *Handler) GetRecommendations(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.GetUserClaims(r.Context())
	if !ok {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	recs := []SmartRecommendation{}

	if h.db != nil {
		// Find real heavy usage targets (> 15 minutes) without existing strict limit
		todayStr := time.Now().UTC().Format("2006-01-02")
		q := `SELECT target_value, SUM(total_duration_seconds)
		      FROM usage_aggregates
		      WHERE user_id = $1 AND date = $2
		      GROUP BY target_value
		      HAVING SUM(total_duration_seconds) >= 900
		      ORDER BY SUM(total_duration_seconds) DESC LIMIT 5`
		rows, err := h.db.QueryContext(r.Context(), q, claims.UserID.String(), todayStr)
		if err == nil {
			defer rows.Close()
			idx := 1
			for rows.Next() {
				var targetVal string
				var sec int
				if err := rows.Scan(&targetVal, &sec); err == nil {
					mins := sec / 60
					category := "MEDIA"
					lower := strings.ToLower(targetVal)
					if strings.Contains(lower, "social") || strings.Contains(lower, "twitter") || strings.Contains(lower, "instagram") || strings.Contains(lower, "reddit") {
						category = "SOCIAL"
					} else if strings.Contains(lower, "youtube") || strings.Contains(lower, "netflix") || strings.Contains(lower, "video") {
						category = "VIDEO"
					}

					recs = append(recs, SmartRecommendation{
						ID:              fmt.Sprintf("rec-real-%d", idx),
						Title:           fmt.Sprintf("Limit %s", targetVal),
						Insight:         fmt.Sprintf("FocusGuard detected %dm active usage for %s today.", mins, targetVal),
						SuggestedPolicy: fmt.Sprintf("Set a 30m daily budget on %s to protect focus.", targetVal),
						Target:          targetVal,
						LimitMinutes:    30,
						Category:        category,
					})
					idx++
				}
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(recs)
}

type TimeInterval struct {
	Start int64 `json:"start"`
	End   int64 `json:"end"`
}

type IntervalUnionRequest struct {
	Intervals []TimeInterval `json:"intervals"`
}

type IntervalUnionResponse struct {
	RawSumSeconds   int64          `json:"rawSumSeconds"`
	UnionSeconds    int64          `json:"unionSeconds"`
	MergedIntervals []TimeInterval `json:"mergedIntervals"`
}

// CalculateIntervalUnion implements the canonical O(n log n) interval union algorithm
func CalculateIntervalUnion(intervals []TimeInterval) IntervalUnionResponse {
	if len(intervals) == 0 {
		return IntervalUnionResponse{
			RawSumSeconds:   0,
			UnionSeconds:    0,
			MergedIntervals: []TimeInterval{},
		}
	}

	var rawSum int64 = 0
	validIntervals := make([]TimeInterval, 0, len(intervals))
	for _, iv := range intervals {
		if iv.End > iv.Start {
			rawSum += (iv.End - iv.Start)
			validIntervals = append(validIntervals, iv)
		}
	}

	if len(validIntervals) == 0 {
		return IntervalUnionResponse{
			RawSumSeconds:   0,
			UnionSeconds:    0,
			MergedIntervals: []TimeInterval{},
		}
	}

	sort.Slice(validIntervals, func(i, j int) bool {
		if validIntervals[i].Start == validIntervals[j].Start {
			return validIntervals[i].End < validIntervals[j].End
		}
		return validIntervals[i].Start < validIntervals[j].Start
	})

	merged := []TimeInterval{validIntervals[0]}
	for i := 1; i < len(validIntervals); i++ {
		curr := validIntervals[i]
		lastIdx := len(merged) - 1

		if curr.Start <= merged[lastIdx].End {
			if curr.End > merged[lastIdx].End {
				merged[lastIdx].End = curr.End
			}
		} else {
			merged = append(merged, curr)
		}
	}

	var unionSec int64 = 0
	for _, m := range merged {
		unionSec += (m.End - m.Start)
	}

	return IntervalUnionResponse{
		RawSumSeconds:   rawSum,
		UnionSeconds:    unionSec,
		MergedIntervals: merged,
	}
}

func (h *Handler) CalculateIntervalUnionEndpoint(w http.ResponseWriter, r *http.Request) {
	var req IntervalUnionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	res := CalculateIntervalUnion(req.Intervals)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(res)
}
