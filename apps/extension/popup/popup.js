/**
 * FocusGuard Browser Extension — Popup Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  let activeDomain = '';
  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
    const tabs = await new Promise(resolve => chrome.tabs.query({ active: true, currentWindow: true }, resolve));
    if (tabs && tabs[0] && tabs[0].url) {
      try {
        const url = new URL(tabs[0].url);
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          activeDomain = url.hostname.replace(/^www\./, '');
          document.getElementById('current-domain').textContent = activeDomain;
        } else {
          document.getElementById('current-domain').textContent = 'Browser Internal';
        }
      } catch (e) {
        document.getElementById('current-domain').textContent = 'New Tab / Internal';
      }
    }
  }

  function renderStatus(status) {
    if (!status) return;
    const usedSec = status.domainUsedSeconds || 0;
    const mins = Math.floor(usedSec / 60);
    const secs = usedSec % 60;
    const durEl = document.getElementById('active-duration');
    const limEl = document.getElementById('active-limit');
    const progEl = document.getElementById('usage-progress');

    if (durEl) durEl.textContent = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
    if (status.domainEval && status.domainEval.limitMinutes > 0) {
      const limMins = status.domainEval.limitMinutes;
      if (limEl) limEl.textContent = `/ ${limMins}m daily`;
      const pct = Math.min(100, Math.round((usedSec / (limMins * 60)) * 100));
      if (progEl) progEl.style.width = `${pct}%`;
    } else if (status.domainEval && status.domainEval.action === 'BLOCK') {
      if (limEl) limEl.textContent = '/ Restricted';
      if (progEl) progEl.style.width = '100%';
    } else {
      if (limEl) limEl.textContent = '/ Uncapped';
      if (progEl) progEl.style.width = activeDomain ? '12%' : '0%';
    }

    const quickBox = document.getElementById('site-quick-actions');
    if (quickBox) {
      quickBox.style.display = activeDomain ? 'flex' : 'none';
    }

    const netBadge = document.getElementById('net-badge');
    if (netBadge) {
      const isOnline = status.networkState === 'ONLINE' || status.serverAvailable;
      netBadge.textContent = isOnline ? 'SERVER SYNCED' : 'STANDALONE';
      if (isOnline) {
        netBadge.style.color = '#34d399';
        netBadge.style.borderColor = 'rgba(16, 185, 129, 0.3)';
      } else {
        netBadge.style.color = '#38bdf8';
        netBadge.style.borderColor = 'rgba(56, 189, 248, 0.35)';
      }
    }

    const devDisplay = document.getElementById('device-id-display');
    if (devDisplay) {
      const count = status.policiesCount || 0;
      const localCount = (status.localPolicies || []).filter(p => p.isEnabled !== false).length;
      devDisplay.textContent = `Rules: ${count} active (${localCount} local)`;
    }

    const pairingBadge = document.getElementById('pairing-badge');
    const pairingForm = document.getElementById('pairing-form');
    const isPaired = status.pairingStatus === 'PAIRED';

    if (pairingBadge) {
      if (isPaired) {
        pairingBadge.textContent = 'PAIRED';
        pairingBadge.style.color = '#34d399';
      } else if (status.serverAvailable) {
        pairingBadge.textContent = 'UNPAIRED';
        pairingBadge.style.color = '#f59e0b';
      } else {
        pairingBadge.textContent = 'LOCAL ONLY';
        pairingBadge.style.color = '#38bdf8';
      }
    }

    const autostartBox = document.getElementById('autostart-box');
    const autostartMsg = document.getElementById('autostart-msg');
    if (autostartBox) {
      autostartBox.style.display = status.serverAvailable ? 'none' : 'block';
    }
    if (!status.serverAvailable && status.nativeHostError && autostartMsg) {
      autostartMsg.style.display = 'block';
      autostartMsg.textContent = `Run ./scripts/install-autostart.sh once (${status.nativeHostError})`;
    }

    if (pairingForm) {
      pairingForm.style.display = (!isPaired && status.serverAvailable) ? 'block' : 'none';
    }

    const focus = status.focusSession;
    const focusStart = document.getElementById('focus-start-controls');
    const focusStop = document.getElementById('focus-stop-controls');
    const focusBadge = document.getElementById('focus-badge');
    const focusDesc = document.getElementById('focus-desc');

    if (focus && focus.isActive && (!focus.endsAtMs || Date.now() < focus.endsAtMs)) {
      const minsLeft = focus.endsAtMs ? Math.max(1, Math.ceil((focus.endsAtMs - Date.now()) / 60000)) : (focus.durationMinutes || 45);
      if (focusBadge) {
        focusBadge.textContent = focus.isLocal ? `ACTIVE (${minsLeft}m)` : 'LOCKDOWN';
        focusBadge.style.background = 'rgba(239, 68, 68, 0.2)';
        focusBadge.style.color = '#f87171';
      }
      if (focusDesc) {
        focusDesc.textContent = `${focus.name || 'Focus Mode'} active (${minsLeft}m left). Distracting sites are blocked locally.`;
      }
      if (focusStart) focusStart.style.display = 'none';
      if (focusStop) focusStop.style.display = focus.isLocal ? 'block' : 'none';
    } else {
      if (focusBadge) {
        focusBadge.textContent = 'Standby';
        focusBadge.style.background = 'rgba(99, 102, 241, 0.2)';
        focusBadge.style.color = '#a5b4fc';
      }
      if (focusDesc) {
        focusDesc.textContent = 'Start a local Focus Session anytime — no external server needed.';
      }
      if (focusStart) focusStart.style.display = 'flex';
      if (focusStop) focusStop.style.display = 'none';
    }
  }

  function refreshStatus() {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'GET_STATUS', domain: activeDomain }, renderStatus);
    }
  }

  refreshStatus();

  // Auto-ensure local server is running when popup opens if offline
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
    chrome.runtime.sendMessage({ type: 'ENSURE_SERVER' }, () => refreshStatus());
  }

  document.getElementById('btn-autostart-server')?.addEventListener('click', () => {
    const btn = document.getElementById('btn-autostart-server');
    const msg = document.getElementById('autostart-msg');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Starting local server…';
    }
    chrome.runtime.sendMessage({ type: 'ENSURE_SERVER' }, (res) => {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '⚡ Auto-Start Local Server (:8080 / :3001)';
      }
      if (msg) {
        msg.style.display = 'block';
        msg.textContent = res?.ok ? '✓ Local server started!' : (res?.error || 'Could not start server automatically.');
      }
      refreshStatus();
    });
  });

  const siteMsg = document.getElementById('site-action-msg');
  document.getElementById('btn-block-site')?.addEventListener('click', () => {
    if (!activeDomain) return;
    chrome.runtime.sendMessage({
      type: 'ADD_LOCAL_POLICY',
      targetType: 'WEBSITE',
      targetValue: activeDomain,
      enforcementMode: 'BLOCK',
      limitMinutes: 0
    }, (res) => {
      if (siteMsg) {
        siteMsg.style.display = 'block';
        siteMsg.textContent = res?.success ? `✓ Blocked ${activeDomain} locally` : (res?.error || 'Failed');
      }
      refreshStatus();
    });
  });

  document.getElementById('btn-limit-site')?.addEventListener('click', () => {
    if (!activeDomain) return;
    chrome.runtime.sendMessage({
      type: 'ADD_LOCAL_POLICY',
      targetType: 'WEBSITE',
      targetValue: activeDomain,
      enforcementMode: 'BLOCK',
      limitMinutes: 15
    }, (res) => {
      if (siteMsg) {
        siteMsg.style.display = 'block';
        siteMsg.textContent = res?.success ? `✓ Set 15m/day limit for ${activeDomain}` : (res?.error || 'Failed');
      }
      refreshStatus();
    });
  });

  document.querySelectorAll('.btn-focus-dur').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mins = Number(btn.getAttribute('data-mins')) || 25;
      chrome.runtime.sendMessage({ type: 'START_LOCAL_FOCUS', durationMinutes: mins }, () => refreshStatus());
    });
  });

  document.getElementById('btn-stop-focus')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_LOCAL_FOCUS' }, () => refreshStatus());
  });

  document.getElementById('btn-manage-rules')?.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    }
  });

  // Handle Pairing Form Submission
  const btnSubmitPair = document.getElementById('btn-submit-pair');
  const codeInput = document.getElementById('input-pairing-code');

  if (codeInput) {
    codeInput.addEventListener('input', (e) => {
      e.target.value = e.target.value.toUpperCase();
    });
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (btnSubmitPair) btnSubmitPair.click();
      }
    });
  }

  if (btnSubmitPair) {
    btnSubmitPair.addEventListener('click', () => {
      const msgEl = document.getElementById('pairing-msg');
      let rawCode = (codeInput ? codeInput.value : '').trim().toUpperCase();

      if (!rawCode) {
        if (msgEl) {
          msgEl.style.display = 'block';
          msgEl.style.color = '#f87171';
          msgEl.textContent = 'Please enter a pairing code from your dashboard';
        }
        return;
      }

      // Canonical normalization
      let cleanCode = rawCode.replace(/\s+/g, '').replace(/_/g, '');
      if (cleanCode.startsWith('FG') && !cleanCode.startsWith('FG-')) {
        cleanCode = 'FG-' + cleanCode.slice(2);
      } else if (!cleanCode.startsWith('FG-')) {
        cleanCode = 'FG-' + cleanCode;
      }

      btnSubmitPair.disabled = true;
      btnSubmitPair.textContent = 'Linking...';
      if (msgEl) {
        msgEl.style.display = 'block';
        msgEl.style.color = '#38bdf8';
        msgEl.textContent = 'Submitting request. Approve in your dashboard...';
      }

      chrome.runtime.sendMessage({ type: 'SUBMIT_PAIRING_CODE', code: cleanCode }, (resp) => {
        btnSubmitPair.disabled = false;
        btnSubmitPair.textContent = 'Pair';

        if (resp && resp.success) {
          if (msgEl) {
            msgEl.style.color = '#34d399';
            msgEl.textContent = '✓ Device paired successfully!';
          }
          setTimeout(() => { window.location.reload(); }, 1200);
        } else {
          if (msgEl) {
            msgEl.style.color = '#f87171';
            msgEl.textContent = resp?.error || 'Pairing failed. Check code & try again.';
          }
        }
      });
    });
  }

  document.getElementById('btn-open-dashboard').addEventListener('click', () => {
    const openDash = (origin) => {
      let dashboardUrl = 'http://localhost:3001';
      try {
        if (origin) {
          const u = new URL(origin);
          dashboardUrl = `${u.protocol}//${u.hostname}:3001`;
        }
      } catch (_) {}
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        chrome.tabs.create({ url: dashboardUrl });
      } else {
        window.open(dashboardUrl, '_blank');
      }
    };
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['fg_server_origin'], (res) => openDash(res?.fg_server_origin));
    } else {
      openDash(null);
    }
  });
});

