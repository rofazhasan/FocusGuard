/**
 * FocusGuard Browser Extension — DeclarativeNetRequest (DNR) Policy Compiler
 * 
 * Compiles cloud & local attention policies into native browser declarative rulesets:
 * - DYNAMIC RULES: Long-lived user policies and daily budget limits
 * - SESSION RULES: Temporary high-priority Focus Mode lockdowns
 * 
 * Complies with Chrome (MV3) and Firefox WebExtensions DNR standards.
 */

const CATEGORY_DOMAIN_MAP = {
  SOCIAL: ['instagram.com', 'facebook.com', 'twitter.com', 'x.com', 'reddit.com', 'threads.net', 'snapchat.com'],
  VIDEO: ['youtube.com', 'netflix.com', 'twitch.tv', 'vimeo.com', 'tiktok.com'],
  GAMING: ['steampowered.com', 'roblox.com', 'epicgames.com', 'discord.com', 'chess.com']
};

class DNRPolicyCompiler {
  /**
   * Compiles an array of FocusGuard policies into declarativeNetRequest Rule objects.
   * 
   * Precedence priorities:
   * - Priority 100: Explicit ALLOW rules (whitelist overrides)
   * - Priority 50: Explicit BLOCK & exhausted budget rules
   * - Priority 20: Category BLOCK rules
   * 
   * @param {Array} policies - Array of FocusGuard policy objects
   * @param {Object} todayUsage - Map of target -> consumed seconds
   * @returns {Array<Object>} Array of DNR Rule objects
   */
  static getDeterministicRuleId(key) {
    let hash = 5381;
    for (let i = 0; i < key.length; i++) {
      hash = ((hash << 5) + hash) + key.charCodeAt(i);
      hash = hash & 0x7fffffff;
    }
    return (hash % 900000) + 1;
  }

  static compileDynamicRules(policies, todayUsage = {}) {
    const rules = [];
    const seenRuleIds = new Set();
    const now = Date.now();

    for (const policy of policies || []) {
      if (policy.isEnabled === false) continue;
      if (policy.expiresAtMs && policy.expiresAtMs > 0 && now >= policy.expiresAtMs) continue;

      const isAllow = policy.enforcementMode === 'ALLOW' || policy.action === 'ALLOW';
      const limitSeconds = policy.limitSeconds || policy.limit || 0;
      const priority = isAllow ? 100 : (policy.priority || 50);

      // Normalize targets: handle either targets array or single target property
      let targets = policy.targets;
      if (!targets || !Array.isArray(targets)) {
        if (policy.target) {
          targets = [{ targetType: policy.targetType || 'DOMAIN', targetValue: policy.target }];
        } else if (policy.targetValue) {
          targets = [{ targetType: policy.targetType || 'DOMAIN', targetValue: policy.targetValue }];
        } else {
          targets = [];
        }
      }

      for (const target of targets) {
        const targetType = String(target.targetType || 'DOMAIN').toUpperCase();
        const targetValue = target.targetValue || target.target || '';
        const domainsToCompile = [];
        let rulePriority = priority;

        if (targetType === 'WEBSITE' || targetType === 'DOMAIN') {
          const clean = targetValue.trim().toLowerCase()
            .replace(/^https?:\/\//, '')
            .replace(/^www\./, '')
            .split('/')[0];
          if (clean) domainsToCompile.push(clean);
        } else if (targetType === 'CATEGORY') {
          const catDomains = CATEGORY_DOMAIN_MAP[targetValue.trim().toUpperCase()] || [];
          domainsToCompile.push(...catDomains);
          if (!isAllow) rulePriority = Math.min(priority, 20);
        }

        for (const domain of domainsToCompile) {
          // If time-limited, only enforce DNR block if usage meets or exceeds limit
          if (!isAllow && limitSeconds > 0) {
            const usedSec = todayUsage[domain] || todayUsage[targetValue] || 0;
            if (usedSec < limitSeconds) {
              continue; // Under budget; evaluated by background active tracker
            }
          }

          const stableRuleId = this.getDeterministicRuleId(`${policy.id || domain}:${domain}:${isAllow ? 'allow' : 'block'}`);
          if (seenRuleIds.has(stableRuleId)) continue;
          seenRuleIds.add(stableRuleId);

          if (isAllow) {
            rules.push({
              id: stableRuleId,
              priority: rulePriority,
              action: { type: 'allow' },
              condition: {
                urlFilter: `||${domain}^`,
                resourceTypes: ['main_frame', 'sub_frame']
              }
            });
          } else {
            const reasonText = limitSeconds > 0
              ? 'Daily attention budget reached'
              : (policy.expiresAtMs && policy.expiresAtMs > now
                  ? 'Timed block active'
                  : 'Blocked by FocusGuard policy');
            const blockUrl = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL
              ? chrome.runtime.getURL(`pages/block.html?target=${encodeURIComponent(domain)}&reason=${encodeURIComponent(reasonText)}&policy=${encodeURIComponent(policy.name || 'Policy')}`)
              : `/pages/block.html?target=${encodeURIComponent(domain)}`;

            rules.push({
              id: stableRuleId,
              priority: rulePriority,
              action: {
                type: 'redirect',
                redirect: { url: blockUrl }
              },
              condition: {
                urlFilter: `||${domain}^`,
                resourceTypes: ['main_frame']
              }
            });
          }
        }
      }
    }

    return rules;
  }

  /**
   * Compiles temporary Focus Session lockdown into session-scoped DNR rules.
   * Focus Mode operates with top priority (200) to override general access.
   * 
   * @param {Object} focusSession - Active focus session configuration
   * @returns {Array<Object>}
   */
  static compileSessionRules(focusSession) {
    if (!focusSession || !focusSession.isActive) {
      return [];
    }
    if (focusSession.endsAtMs && focusSession.endsAtMs > 0 && Date.now() >= focusSession.endsAtMs) {
      return [];
    }

    const rules = [];
    let ruleId = 1000;

    // 1. Explicit allowlist for focus mode (Priority 300)
    const allowedDomains = focusSession.allowedDomains || ['github.com', 'stackoverflow.com', 'canvas.instructure.com'];
    for (const domain of allowedDomains) {
      rules.push({
        id: ruleId++,
        priority: 300,
        action: { type: 'allow' },
        condition: {
          urlFilter: `||${domain}^`,
          resourceTypes: ['main_frame', 'sub_frame']
        }
      });
    }

    // 2. Block distractors during focus session (Priority 200)
    const blockedDistractors = focusSession.blockedDomains || [
      'youtube.com', 'netflix.com', 'twitch.tv', 'instagram.com',
      'facebook.com', 'twitter.com', 'x.com', 'reddit.com', 'tiktok.com'
    ];

    for (const domain of blockedDistractors) {
      const blockUrl = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL
        ? chrome.runtime.getURL(`pages/block.html?target=${encodeURIComponent(domain)}&reason=${encodeURIComponent('Focus Lockdown Active')}&policy=${encodeURIComponent(focusSession.name || 'Focus Session')}`)
        : `/pages/block.html?target=${encodeURIComponent(domain)}`;
      rules.push({
        id: ruleId++,
        priority: 200,
        action: {
          type: 'redirect',
          redirect: { url: blockUrl }
        },
        condition: {
          urlFilter: `||${domain}^`,
          resourceTypes: ['main_frame']
        }
      });
    }

    return rules;
  }

  /**
   * Synchronizes compiled rules directly with browser declarative engine.
   */
  static async syncWithBrowser(dynamicRules, sessionRules = []) {
    if (typeof chrome === 'undefined' || !chrome.declarativeNetRequest) {
      return false;
    }

    try {
      // 1. Update Dynamic Rules
      const existingDynamic = await chrome.declarativeNetRequest.getDynamicRules();
      const removeRuleIds = existingDynamic.map(r => r.id);

      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: removeRuleIds,
        addRules: dynamicRules
      });

      // 2. Update Session Rules
      if (chrome.declarativeNetRequest.getSessionRules) {
        const existingSession = await chrome.declarativeNetRequest.getSessionRules();
        const removeSessionIds = existingSession.map(r => r.id);

        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: removeSessionIds,
          addRules: sessionRules
        });
      }

      console.log(`[FocusGuard DNR] Browser request engine updated: ${dynamicRules.length} dynamic, ${sessionRules.length} session rules active.`);
      return true;
    } catch (err) {
      console.error('[FocusGuard DNR] Failed to update browser rules:', err);
      return false;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { DNRPolicyCompiler };
}
