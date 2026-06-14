"use strict";

// ─── GOOGLE / BING SEARCH RESULTS SCANNER ────────────────────────────────────
// Hides individual search results that contain bad keywords.
// Works on both Google and Bing using their respective CSS selectors.

function scanSearchResults() {
  if (!_cfg.enabled) return;

  const isGoogle = location.hostname.includes("google");
  const isBing = location.hostname.includes("bing");
  if (!isGoogle && !isBing) return;

  const resultSels = isGoogle
    ? "div.g, div[data-hveid], g-card, .LC20lb"
    : "li.b_algo, div.b_imagePair";

  document.querySelectorAll(resultSels).forEach((r) => {
    if (r.dataset.sw) return;
    r.dataset.sw = "1";

    const result = analyzeText(r.textContent || "");
    if (!result) return;

    // Hide the result completely — no overlay, just invisible
    r.style.cssText +=
      ";opacity:0!important;pointer-events:none!important;height:0!important;overflow:hidden!important;";
    console.log("[SEARCH] Result hidden:", result.hit);
  });
}

// ── initSearch() ──────────────────────────────────────────────────────────────
function initSearch() {
  // MutationObserver — Google loads more results dynamically on scroll
  const mo = new MutationObserver(() => scanSearchResults());
  mo.observe(document.body, { childList: true, subtree: true });
  scanSearchResults();
}
