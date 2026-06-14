"use strict";

// ── AD BLOCKING MODULE ──────────────────────────────────────────────────────
// Handles ad domain blocking via PAC redirection to ad blocker proxy
// AD_DOMAINS is defined by ad_block_domains.js when loaded via importScripts
// Redirects ad domains to ad blocker proxy (127.0.0.1:8080)

function generateAdPacLogic() {
  // Build domain check string for PAC script
  const domainChecks = AD_DOMAINS.map((domain) => {
    // Escape special regex characters and create exact match
    const escapedDomain = domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return `host === "${escapedDomain}" || shExpMatch(host, "*.${escapedDomain}")`;
  }).join(" ||\n    ");

  // Generate PAC logic string
  const pacLogic = `
  // ── AD BLOCKING LOGIC ───────────────────────────────────────────────────
  // Block ad domains via dead port
  if (${domainChecks}) {
    return "PROXY 127.0.0.1:1";
  }
`;

  return pacLogic;
}

// ── EXPORTS ──────────────────────────────────────────────────────────────────
// No module system in Chrome extension service worker. expose generateAdPacLogic globally.
if (typeof window === "undefined" && typeof self !== "undefined") {
  self.generateAdPacLogic = generateAdPacLogic;
}
