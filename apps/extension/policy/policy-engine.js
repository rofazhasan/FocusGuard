/**
 * FocusGuard Browser Extension — Policy Engine Core
 * 
 * Evaluates website visits against local cached policies, focus sessions,
 * daily time limits, schedules, and categories with deterministic precedence.
 */

class ExtensionPolicyEngine {
  constructor(domainMatcher) {
    this.matcher = domainMatcher || (typeof DomainMatcher !== 'undefined' ? DomainMatcher : null);
    this.policies = [];
    this.focusSession = null;
    this.todayUsage = {}; // domain/target -> seconds
    this.categoryDatabase = {
      'youtube.com': 'VIDEO',
      'netflix.com': 'VIDEO',
      'twitch.tv': 'VIDEO',
      'vimeo.com': 'VIDEO',
      'tiktok.com': 'VIDEO',
      'instagram.com': 'SOCIAL',
      'facebook.com': 'SOCIAL',
      'twitter.com': 'SOCIAL',
      'x.com': 'SOCIAL',
      'reddit.com': 'SOCIAL',
      'threads.net': 'SOCIAL',
      'snapchat.com': 'SOCIAL',
      'steampowered.com': 'GAMING',
      'roblox.com': 'GAMING',
      'epicgames.com': 'GAMING',
      'discord.com': 'GAMING',
      'chess.com': 'GAMING',
      'github.com': 'EDUCATION',
      'stackoverflow.com': 'EDUCATION',
      'docs.google.com': 'WORK'
    };
  }

  setPolicies(policies) {
    this.policies = Array.isArray(policies) ? policies : [];
  }

  setFocusSession(session) {
    if (session && session.isActive && (!session.endsAtMs || Date.now() < session.endsAtMs)) {
      this.focusSession = session;
    } else {
      this.focusSession = null;
    }
  }

  setTodayUsage(usageMap) {
    this.todayUsage = usageMap || {};
  }

  updateUsage(targetValue, deltaSeconds) {
    const clean = this.matcher ? this.matcher.normalizeDomain(targetValue) : String(targetValue || '').toLowerCase();
    const apex = clean.replace(/^www\./, '');
    if (!apex) return;
    const currentApex = this.todayUsage[apex] || 0;
    const clampedDelta = Math.max(0, Math.min(Number(deltaSeconds) || 0, 43200));
    this.todayUsage[apex] = Math.min(86400, currentApex + clampedDelta);
  }

  getUsedSeconds(domain, targetObj) {
    if (!this.todayUsage) return 0;
    const cleanDomain = this.matcher ? this.matcher.normalizeDomain(domain) : domain.toLowerCase();
    const apexDomain = cleanDomain.replace(/^www\./, '');
    let total = 0;

    if (targetObj) {
      if (targetObj.targetType === 'WEBSITE' || targetObj.targetType === 'DOMAIN') {
        const targetVal = (targetObj.targetValue || '').toLowerCase().replace(/^www\./, '');
        for (const [key, sec] of Object.entries(this.todayUsage)) {
          const cleanKey = this.matcher ? this.matcher.normalizeDomain(key) : key.toLowerCase();
          if (this.matcher ? this.matcher.isDomainMatch(cleanKey, targetVal) : (cleanKey === targetVal || cleanKey.endsWith('.' + targetVal))) {
            total = Math.max(total, sec);
          }
        }
      } else if (targetObj.targetType === 'CATEGORY') {
        for (const [key, sec] of Object.entries(this.todayUsage)) {
          if (this.getCategory(key).toUpperCase() === (targetObj.targetValue || '').toUpperCase()) {
            total += sec;
          }
        }
      } else {
        total = this.todayUsage[targetObj.targetValue] || 0;
      }
    }

    const direct = this.todayUsage[apexDomain] || this.todayUsage[cleanDomain] || 0;
    return Math.max(total, direct);
  }

  getCategory(domain) {
    const clean = this.matcher ? this.matcher.normalizeDomain(domain) : domain.toLowerCase();
    for (const [d, cat] of Object.entries(this.categoryDatabase)) {
      if (this.matcher ? this.matcher.isDomainMatch(clean, d) : clean.endsWith(d)) {
        return cat;
      }
    }
    return 'UNCATEGORIZED';
  }

  /**
   * Evaluates if a given URL or domain should be blocked or warned.
   */
  evaluate(url) {
    const domain = this.matcher ? this.matcher.normalizeDomain(url) : url;
    const category = this.getCategory(domain);

    // 1. Check Active Focus Session (Highest Enforcement Priority)
    if (this.focusSession && this.focusSession.isActive && (!this.focusSession.endsAtMs || Date.now() < this.focusSession.endsAtMs)) {
      const allowedCategories = this.focusSession.allowedCategories || ['EDUCATION', 'WORK'];
      const allowedDomains = this.focusSession.allowedDomains || ['github.com', 'stackoverflow.com'];
      const extraBlocked = this.focusSession.blockedDomains || [];

      const isExplicitlyAllowed = allowedDomains.some(d => this.matcher.isDomainMatch(domain, d));
      const isCategoryAllowed = allowedCategories.includes(category);
      const isExplicitlyBlocked = extraBlocked.some(d => this.matcher.isDomainMatch(domain, d));

      if (!isExplicitlyAllowed && (isExplicitlyBlocked || (!isCategoryAllowed && (category === 'SOCIAL' || category === 'VIDEO' || category === 'GAMING')))) {
        const minsLeft = this.focusSession.endsAtMs
          ? Math.max(1, Math.ceil((this.focusSession.endsAtMs - Date.now()) / 60000))
          : (this.focusSession.durationMinutes || 45);
        return {
          action: 'BLOCK',
          reason: this.focusSession.isLocal ? 'Local Focus Lockdown Active' : 'Remote Focus Lockdown Active',
          policyName: this.focusSession.name || 'Active Focus Session',
          limitMinutes: this.focusSession.durationMinutes || 45,
          usedMinutes: this.focusSession.durationMinutes || 45,
          remainingMinutes: minsLeft,
          percentageUsed: 100,
          category: category,
          nextReset: this.focusSession.endsAtMs ? `${minsLeft}m remaining` : 'Upon Focus Session Completion'
        };
      }
    }

    // Helper to check policy match
    const checkMatch = (policy) => {
      let isMatched = false;
      let matchedTarget = null;
      let matchedTargetObj = null;
      for (const target of policy.targets || []) {
        if (target.targetType === 'WEBSITE' || target.targetType === 'DOMAIN') {
          if (this.matcher.isDomainMatch(domain, target.targetValue)) {
            isMatched = true;
            matchedTarget = target.targetValue;
            matchedTargetObj = target;
            break;
          }
        } else if (target.targetType === 'CATEGORY') {
          if (target.targetValue.toUpperCase() === category.toUpperCase()) {
            isMatched = true;
            matchedTarget = category;
            matchedTargetObj = target;
            break;
          }
        } else if (target.targetType === 'URL_PATTERN') {
          if (this.matcher.isUrlPatternMatch(url, target.targetValue)) {
            isMatched = true;
            matchedTarget = target.targetValue;
            matchedTargetObj = target;
            break;
          }
        }
      }
      return { isMatched, matchedTarget, matchedTargetObj };
    };

    // 2. Precedence Phase 1: Check Explicit BLOCK policies (limitSeconds <= 0)
    for (const policy of this.policies) {
      if (!policy.isEnabled || policy.enforcementMode !== 'BLOCK') continue;
      if (policy.expiresAtMs && policy.expiresAtMs > 0 && Date.now() >= policy.expiresAtMs) continue;
      const limitSeconds = policy.limitSeconds || 0;
      if (limitSeconds > 0) continue; // Time limit evaluated in phase 2

      const { isMatched } = checkMatch(policy);
      if (isMatched) {
        const isTimed = policy.expiresAtMs && policy.expiresAtMs > Date.now();
        const minsLeft = isTimed ? Math.max(1, Math.ceil((policy.expiresAtMs - Date.now()) / 60000)) : 0;
        return {
          action: 'BLOCK',
          reason: isTimed ? `Timed Block by Server (${minsLeft}m remaining)` : 'Blocked indefinitely by Server (Permission required)',
          policyName: policy.name,
          limitMinutes: minsLeft,
          usedMinutes: 0,
          remainingMinutes: minsLeft,
          percentageUsed: 100,
          category: category,
          nextReset: isTimed ? `${minsLeft}m timer` : 'Until Server Unlocks'
        };
      }
    }

    // 3. Precedence Phase 2: Check TIME_LIMIT budget exhaustion
    for (const policy of this.policies) {
      if (!policy.isEnabled) continue;
      const limitSeconds = policy.limitSeconds || policy.limit || 0;
      if (limitSeconds <= 0) continue;

      const { isMatched, matchedTarget, matchedTargetObj } = checkMatch(policy);
      if (isMatched) {
        const usedSeconds = this.getUsedSeconds(domain, matchedTargetObj);
        if (usedSeconds >= limitSeconds) {
          return {
            action: 'BLOCK',
            reason: 'Daily attention budget reached.',
            policyName: policy.name,
            limitMinutes: Math.round(limitSeconds / 60),
            usedMinutes: Math.round(usedSeconds / 60),
            remainingMinutes: 0,
            percentageUsed: 100,
            category: category,
            nextReset: '12:00 AM'
          };
        }
      }
    }

    // 4. Precedence Phase 3: Check Explicit ALLOW policies
    for (const policy of this.policies) {
      if (!policy.isEnabled || policy.enforcementMode !== 'ALLOW') continue;
      const { isMatched } = checkMatch(policy);
      if (isMatched) {
        return { action: 'ALLOW', reason: 'Explicitly Whitelisted', policyName: policy.name };
      }
    }

    // 5. Precedence Phase 4: TIME_LIMIT in-budget / warnings
    for (const policy of this.policies) {
      if (!policy.isEnabled) continue;
      const limitSeconds = policy.limitSeconds || policy.limit || 0;
      if (limitSeconds <= 0) continue;

      const { isMatched, matchedTarget, matchedTargetObj } = checkMatch(policy);
      if (isMatched) {
        const usedSeconds = this.getUsedSeconds(domain, matchedTargetObj);
        const remainingSeconds = Math.max(0, limitSeconds - usedSeconds);
        const percentage = Math.min(100, Math.round((usedSeconds / limitSeconds) * 100));

        if (percentage >= 90) {
          return {
            action: 'WARN',
            reason: `3 minutes remaining (${percentage}% of budget used)`,
            policyName: policy.name,
            limitMinutes: Math.round(limitSeconds / 60),
            usedMinutes: Math.round(usedSeconds / 60),
            remainingMinutes: Math.round(remainingSeconds / 60),
            percentageUsed: percentage,
            category: category,
            nextReset: '12:00 AM'
          };
        } else if (percentage >= 80) {
          return {
            action: 'WARN',
            reason: `6 minutes remaining (${percentage}% of budget used)`,
            policyName: policy.name,
            limitMinutes: Math.round(limitSeconds / 60),
            usedMinutes: Math.round(usedSeconds / 60),
            remainingMinutes: Math.round(remainingSeconds / 60),
            percentageUsed: percentage,
            category: category,
            nextReset: '12:00 AM'
          };
        }
      }
    }
    return { action: 'ALLOW', reason: 'No blocking policy active' };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ExtensionPolicyEngine };
}
