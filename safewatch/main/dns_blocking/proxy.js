'use strict';

// ── Dynamic Blocklist Manager ────────────────────────────────────────────────
// This module manages dynamic additions to DNS and IP blocklists.
// It stores additions in chrome.storage.local and updates declarativeNetRequest rules.
// Integrates with background.js for rule updates.

// ── Add a domain to the dynamic blocklist ─────────────────────────────────────
async function addDomainToBlocklist(domain) {
  if (!domain) return false;

  try {
    // Get current dynamic domains
    const data = await chrome.storage.local.get(['dynamicDomains']);
    const dynamicDomains = data.dynamicDomains || [];

    // Check if already blocked
    if (dynamicDomains.includes(domain)) return false;

    // Add to list
    dynamicDomains.push(domain);
    await chrome.storage.local.set({ dynamicDomains });

    // Notify background to update DNR rules
    chrome.runtime.sendMessage({
      type: 'ADD_DYNAMIC_DOMAIN',
      domain: domain
    });

    console.log('[Proxy] Domain added to blocklist:', domain);
    return true;
  } catch (e) {
    console.warn('[Proxy] Error adding domain:', e.message);
    return false;
  }
}

// ── Add an IP to the dynamic blocklist ────────────────────────────────────────
async function addIpToBlocklist(ip) {
  if (!ip) return false;

  try {
    // Get current dynamic IPs
    const data = await chrome.storage.local.get(['dynamicIps']);
    const dynamicIps = data.dynamicIps || [];

    // Check if already blocked
    if (dynamicIps.includes(ip)) return false;

    // Add to list
    dynamicIps.push(ip);
    await chrome.storage.local.set({ dynamicIps });

    // Notify background to update DNR rules
    chrome.runtime.sendMessage({
      type: 'ADD_DYNAMIC_IP',
      ip: ip
    });

    console.log('[Proxy] IP added to blocklist:', ip);
    return true;
  } catch (e) {
    console.warn('[Proxy] Error adding IP:', e.message);
    return false;
  }
}

// ── Get current dynamic blocklists ───────────────────────────────────────────
async function getDynamicBlocklists() {
  const data = await chrome.storage.local.get(['dynamicDomains', 'dynamicIps']);
  return {
    domains: data.dynamicDomains || [],
    ips: data.dynamicIps || []
  };
}

// ── Message handler for ML detections ────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'ADD_BAD_SITE') {
    (async () => {
      const { domain, ip } = msg;
      let success = false;
      if (domain) success = await addDomainToBlocklist(domain);
      if (ip) success = await addIpToBlocklist(ip) || success;
      sendResponse({ success });
    })();
    return true;
  }
});

// Export functions for use in other modules
if (typeof module !== 'undefined') {
  module.exports = {
    addDomainToBlocklist,
    addIpToBlocklist,
    getDynamicBlocklists
  };
}