/**
 * FocusGuard Browser Extension — Popup Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  let activeDomain = '';
  // Query active tab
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

  // Query background service worker for live device, domain usage, and network status
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
    chrome.runtime.sendMessage({ type: 'GET_STATUS', domain: activeDomain }, (status) => {
      if (status) {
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
        const netBadge = document.getElementById('net-badge');
        if (netBadge) {
          netBadge.textContent = status.networkState || 'ONLINE';
          if (status.networkState === 'ONLINE') {
            netBadge.style.color = '#34d399';
            netBadge.style.borderColor = 'rgba(16, 185, 129, 0.3)';
          } else if (status.networkState === 'RECONNECTING' || status.networkState === 'SYNCING') {
            netBadge.style.color = '#38bdf8';
            netBadge.style.borderColor = 'rgba(56, 189, 248, 0.3)';
          } else {
            netBadge.style.color = '#f59e0b';
            netBadge.style.borderColor = 'rgba(245, 158, 11, 0.3)';
          }
        }

        const devDisplay = document.getElementById('device-id-display');
        if (devDisplay) {
          const rawId = status.deviceId || 'ext_node';
          const shortId = rawId.length > 18 ? rawId.substring(0, 16) + '...' : rawId;
          devDisplay.textContent = `ID: ${shortId}`;
        }

        const pairingBadge = document.getElementById('pairing-badge');
        const pairingForm = document.getElementById('pairing-form');
        const isPaired = status.pairingStatus === 'PAIRED';

        if (pairingBadge) {
          pairingBadge.textContent = isPaired ? 'PAIRED' : 'UNPAIRED';
          pairingBadge.style.color = isPaired ? '#34d399' : '#f59e0b';
        }

        if (pairingForm) {
          pairingForm.style.display = isPaired ? 'none' : 'block';
        }

        // Focus session status
        const focus = status.focusSession;
        if (focus && focus.isActive) {
          document.getElementById('focus-badge').textContent = 'LOCKDOWN';
          document.getElementById('focus-badge').style.background = 'rgba(239, 68, 68, 0.2)';
          document.getElementById('focus-badge').style.color = '#f87171';
          document.getElementById('focus-desc').textContent = `${focus.name || 'Remote Focus'} is active (${focus.durationMinutes || 45}m). Distracting sites are blocked.`;
        }
      }
    });
  }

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

