"use strict";

// ─── MAIN ENTRY POINT ─────────────────────────────────────────────────────────
// This is the last file loaded. It starts the extension on the current page.
// All other files must be loaded before this one in manifest.json.

(async function init() {
  console.log("[SafeWatch] Content script loaded on:", location.href);

  // Load user settings first — every scanner depends on _cfg
  await refreshConfig();
  console.log("[SafeWatch] Config loaded:", _cfg);

  // Install hover guard immediately at document_start
  // Must run before any scanner so blocked cards are protected from the start
  installHoverGuard();

  // Route to the correct scanner based on the current site
  const hostname = location.hostname;

  if (hostname.includes("youtube")) {
    initYouTube();
  } else if (hostname.includes("google") || hostname.includes("bing")) {
    initSearch();
  } else if (hostname.includes("netflix")) {
    initNetflix();
  } else if (hostname.includes("tiktok")) {
    initTikTok();
  } else if (hostname.includes("pinterest")) {
    initPinterest();
  } else {
    initGeneric();
  }
})();

// ─── PHISHING / SCAM CHECK ────────────────────────────────────────────────────
// Runs in parallel with ML filtering on every page load.
(function checkCurrentPageForPhishing() {
  const url = location.href;
  if (!url.startsWith("http://") && !url.startsWith("https://")) return;

  chrome.runtime.sendMessage({ type: "CHECK_PHISHING", url }, (res) => {
    if (chrome.runtime.lastError) return;
    // Don't show overlay if user already clicked proceed on this URL
    if (_phishingProceededUrls?.has(url)) return;
    if (res?.blocked && !document.getElementById("sw-phishing-block")) {
      showPhishingBlock(res.reason || "Phishing / Scam site detected", res.source, res.confidence);
    }
  });
})();
