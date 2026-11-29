/**
 * FocusGuard Browser Extension — Options & Local Policy Inspector
 */

document.addEventListener('DOMContentLoaded', async () => {
  const container = document.getElementById('policies-container');
  const originInput = document.getElementById('input-server-origin');
  const originStatus = document.getElementById('origin-status');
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
        if (originStatus) originStatus.textContent = `✓ Saved backend: ${currentOrigin} (Extension reconnecting...)`;
      });
    }
  });

  async function loadPolicies() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['fg_policies', 'fg_policy_version'], (items) => {
        const policies = items.fg_policies || [];
        if (policies.length === 0) {
          container.innerHTML = `<div style="color: #94a3b8; font-size: 13px;">No local policies installed. Synchronizing with cloud...</div>`;
          return;
        }

        container.innerHTML = '';
        policies.forEach(p => {
          const item = document.createElement('div');
          item.className = 'policy-item';
          const targetStr = (p.targets || []).map(t => `${t.targetType}: ${t.targetValue}`).join(', ') || 'All Sites';
          item.innerHTML = `
            <div>
              <div style="font-weight: 700; margin-bottom: 4px;">${p.name} (v${p.version || 1})</div>
              <div style="font-size: 12px; color: #94a3b8;">${targetStr} &bull; Mode: ${p.enforcementMode || 'BLOCK'}</div>
            </div>
            <span class="badge-pill">${p.isEnabled !== false ? 'ENFORCING' : 'DISABLED'}</span>
          `;
          container.appendChild(item);
        });
      });
    }
  }

  loadPolicies();

  document.getElementById('btn-sync-now').addEventListener('click', async () => {
    try {
      const resp = await fetch(`${currentOrigin}/api/v1/policies`);
      if (resp.ok) {
        const policies = await resp.json();
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ fg_policies: policies.policies || policies, fg_policy_version: 2 }, () => {
            alert('Policies successfully synchronized!');
            loadPolicies();
          });
        }
      }
    } catch (e) {
      alert('Cloud server unreachable. Operating in offline cached mode.');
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
