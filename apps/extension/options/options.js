/**
 * FocusGuard Browser Extension — Options & Local Policy Inspector
 */

document.addEventListener('DOMContentLoaded', async () => {
  const container = document.getElementById('policies-container');
  const originInput = document.getElementById('input-server-origin');
  const originStatus = document.getElementById('origin-status');
  const ruleStatus = document.getElementById('local-rule-status');
  let currentOrigin = 'http://localhost:8080';

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(['fg_server_origin'], (res) => {
      if (res && res.fg_server_origin) currentOrigin = res.fg_server_origin;
      if (originInput) originInput.value = currentOrigin;
    });
  } else if (originInput) {
    originInput.value = currentOrigin;
  }

  document.getElementById('btn-save-origin')?.addEventListener('click', () => {
    const val = (originInput?.value || 'http://localhost:8080').trim().replace(/\/+$/, '');
    currentOrigin = val || 'http://localhost:8080';
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ fg_server_origin: currentOrigin }, () => {
        if (originStatus) originStatus.textContent = `✓ Saved backend: ${currentOrigin} (Extension probing...)`;
      });
    }
  });

  function renderPolicies(localPolicies, cloudPolicies) {
    const localList = Array.isArray(localPolicies) ? localPolicies : [];
    const cloudList = Array.isArray(cloudPolicies) ? cloudPolicies : [];
    if (localList.length === 0 && cloudList.length === 0) {
      container.innerHTML = `<div style="color: #94a3b8; font-size: 13px;">No policies yet. Add a local rule above — works 100% without an external server!</div>`;
      return;
    }

    container.innerHTML = '';
    const renderItem = (p, isLocal) => {
      const item = document.createElement('div');
      item.className = 'policy-item';
      const targetStr = (p.targets || []).map(t => `${t.targetType}: ${t.targetValue}`).join(', ') || 'All Sites';
      const limitMins = p.limitSeconds > 0 ? Math.round(p.limitSeconds / 60) : 0;
      const limitStr = p.enforcementMode === 'ALLOW'
        ? 'Whitelist'
        : (limitMins > 0 ? `${limitMins}m/day` : 'Always Block');

      const left = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.style.marginBottom = '4px';
      title.textContent = `${p.name || targetStr} ${isLocal ? '(Local)' : `(Cloud v${p.version || 1})`}`;
      const sub = document.createElement('div');
      sub.style.fontSize = '12px';
      sub.style.color = '#94a3b8';
      sub.textContent = `${targetStr} • ${limitStr}`;
      left.appendChild(title);
      left.appendChild(sub);

      const right = document.createElement('div');
      right.style.display = 'flex';
      right.style.alignItems = 'center';
      right.style.gap = '8px';

      const badge = document.createElement('span');
      badge.className = 'badge-pill';
      badge.textContent = p.isEnabled !== false ? 'ENFORCING' : 'PAUSED';
      right.appendChild(badge);

      if (isLocal && typeof chrome !== 'undefined' && chrome.runtime) {
        const toggleBtn = document.createElement('button');
        toggleBtn.className = 'btn btn-secondary';
        toggleBtn.style.padding = '4px 10px';
        toggleBtn.style.fontSize = '11px';
        toggleBtn.textContent = p.isEnabled !== false ? 'Pause' : 'Enable';
        toggleBtn.addEventListener('click', () => {
          chrome.runtime.sendMessage({ type: 'TOGGLE_LOCAL_POLICY', id: p.id }, () => loadPolicies());
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'btn btn-secondary';
        delBtn.style.padding = '4px 10px';
        delBtn.style.fontSize = '11px';
        delBtn.style.color = '#f87171';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => {
          chrome.runtime.sendMessage({ type: 'DELETE_LOCAL_POLICY', id: p.id }, () => loadPolicies());
        });

        right.appendChild(toggleBtn);
        right.appendChild(delBtn);
      }

      item.appendChild(left);
      item.appendChild(right);
      container.appendChild(item);
    };

    localList.forEach(p => renderItem(p, true));
    cloudList.forEach(p => renderItem(p, false));
  }

  async function loadPolicies() {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (status) => {
        if (status) {
          renderPolicies(status.localPolicies, status.cloudPolicies);
          if (originStatus) {
            originStatus.textContent = status.serverAvailable
              ? `🟢 Connected to external server (${status.serverOrigin})`
              : `🔵 Standalone Local Mode active (no external server running)`;
          }
          return;
        }
        chrome.storage.local.get(['fg_local_policies', 'fg_policies'], (items) => {
          renderPolicies(items.fg_local_policies || [], items.fg_policies || []);
        });
      });
    }
  }

  loadPolicies();

  document.getElementById('btn-add-local-rule')?.addEventListener('click', () => {
    const targetInput = document.getElementById('input-local-target');
    const typeSelect = document.getElementById('select-local-type');
    const modeSelect = document.getElementById('select-local-mode');
    const limitInput = document.getElementById('input-local-limit');

    const targetValue = (targetInput?.value || '').trim();
    if (!targetValue) {
      if (ruleStatus) ruleStatus.textContent = 'Enter a domain (e.g. youtube.com) or category (SOCIAL).';
      return;
    }

    chrome.runtime.sendMessage({
      type: 'ADD_LOCAL_POLICY',
      targetValue,
      targetType: typeSelect?.value || 'WEBSITE',
      enforcementMode: modeSelect?.value || 'BLOCK',
      limitMinutes: Number(limitInput?.value) || 0
    }, (res) => {
      if (res?.success) {
        if (targetInput) targetInput.value = '';
        if (ruleStatus) ruleStatus.textContent = `✓ Saved & enforced locally: ${res.policy.name}`;
        loadPolicies();
      } else if (ruleStatus) {
        ruleStatus.textContent = res?.error || 'Could not add rule.';
      }
    });
  });

  document.getElementById('btn-sync-now').addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'FORCE_SYNC' }, (res) => {
        loadPolicies();
        if (res?.serverAvailable) {
          alert(`Synchronized with server (${res.policiesCount} active rules)!`);
        } else {
          alert('No external server running — extension continues enforcing local rules in Standalone mode.');
        }
      });
    }
  });

  document.getElementById('btn-open-web').addEventListener('click', () => {
    let dash = 'http://localhost:3001';
    try {
      const u = new URL(currentOrigin);
      dash = `${u.protocol}//${u.hostname}:3001`;
    } catch (_) {}
    window.open(dash, '_blank');
  });
});
