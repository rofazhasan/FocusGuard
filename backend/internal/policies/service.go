package policies

import (
	"strings"
)

type Evaluator struct{}

func NewEvaluator() *Evaluator {
	return &Evaluator{}
}

// IsTargetMatched checks if a given app bundle ID or domain matches a policy target
func (e *Evaluator) IsTargetMatched(target PolicyTarget, candidate string) bool {
	candidate = strings.TrimSpace(strings.ToLower(candidate))
	targetVal := strings.TrimSpace(strings.ToLower(target.TargetValue))

	if candidate == "" || targetVal == "" {
		return false
	}

	switch TargetType(strings.ToUpper(string(target.TargetType))) {
	case TargetApp:
		cleanCand := strings.TrimSuffix(candidate, ".app")
		cleanTarg := strings.TrimSuffix(targetVal, ".app")
		return cleanCand == cleanTarg || candidate == targetVal
	case TargetWebsite, TargetDomain:
		// Supports domain matching and subdomain wildcard matching (e.g. instagram.com matches www.instagram.com)
		targetHost := strings.TrimPrefix(targetVal, "www.")
		candHost := strings.TrimPrefix(candidate, "www.")
		if candHost == targetHost {
			return true
		}
		if strings.HasSuffix(candHost, "."+targetHost) {
			return true
		}
		return false
	case TargetCategory:
		return candidate == targetVal
	default:
		return false
	}
}

// IsLimitExceeded returns true if cumulative usage in seconds meets or exceeds the policy limit
func (e *Evaluator) IsLimitExceeded(policy Policy, cumulativeUsageSeconds int) bool {
	if !policy.IsEnabled {
		return false
	}
	if policy.EnforcementMode == ModeAllow {
		return false
	}
	// LimitSeconds == 0 with BLOCK mode means strict 24/7 immediate block
	if policy.LimitSeconds == 0 && policy.EnforcementMode == ModeBlock {
		return true
	}
	if policy.LimitSeconds < 0 {
		return false
	}
	return cumulativeUsageSeconds >= policy.LimitSeconds
}
