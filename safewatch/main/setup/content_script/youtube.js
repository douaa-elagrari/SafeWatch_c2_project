"use strict";

// ─── YOUTUBE SCANNER ──────────────────────────────────────────────────────────
// Scans all video cards on the YouTube homepage, search results, and sidebar.
// Also checks the current watch page or Shorts player for bad titles.

let cardId = 0;

// ── scanCards() ───────────────────────────────────────────────────────────────
// Finds every video/Shorts card in the DOM and runs keyword + ML analysis.
function scanCards() {
  if (!_cfg.enabled) return;

  const selectors = [
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-rich-item-renderer",
    "ytd-rich-grid-media",
    "ytd-playlist-video-renderer",
    "ytd-reel-item-renderer",
    "ytd-reel-video-renderer",
    "ytd-shorts",
    "ytm-shorts-lockup-view-model",
    "ytd-rich-shelf-renderer",
    "ytd-movie-renderer",
    "ytd-radio-renderer",
    "ytd-search-py-renderer",
  ].join(",");

  document.querySelectorAll(selectors).forEach((card) => {
    if (card.dataset.sw) return; // already scanned
    card.dataset.sw = "1";
    card.dataset.swId = ++cardId;

    // Gather all text signals from the card
    const titleEl = card.querySelector(
      "#video-title, h3 a, yt-formatted-string#video-title," +
        "#video-title-link, [aria-label], .ytd-reel-item-renderer," +
        "span.ytd-reel-item-renderer, h3.ytd-reel-item-renderer," +
        "[title], .details .metadata .title",
    );
    const title =
      titleEl?.textContent?.trim() ||
      titleEl?.getAttribute("aria-label")?.trim() ||
      titleEl?.getAttribute("title")?.trim() ||
      card.querySelector("[aria-label]")?.getAttribute("aria-label")?.trim() ||
      "";

    const meta =
      card
        .querySelector("#metadata-line,#channel-name,.ytd-channel-name")
        ?.textContent?.trim() || "";
    const cardText = (card.innerText || card.textContent || "").trim();
    const combined = `${title} ${meta} ${cardText}`;
    if (!combined.trim()) return;

    // Keyword analysis first
    const result = analyzeText(combined);
    if (result) {
      blockCard(card, result, title || combined);
      return;
    }

    // No keyword hit → send thumbnail to ML
    const img = card.querySelector(
      'img[src*="ytimg"]:not([src*="ggpht"]),img[src*="thumbnail"]',
    );
    if (img) queueImageForML(img, card, title);
  });
}

// ── checkCurrentPage() ────────────────────────────────────────────────────────
// Checks the title of the currently playing video or Short.
// Retries up to 20 times (every 300ms) waiting for YouTube's SPA to set the title.
let _checkPageRunning = false;

async function checkCurrentPage() {
  if (!_cfg.enabled) return;
  if (_checkPageRunning) return;

  const url = location.href;
  const isWatch = url.includes("/watch");
  const isShorts = url.includes("/shorts/");
  if (!isWatch && !isShorts) return;

  _checkPageRunning = true;
  const existing = document.getElementById("sw-fullblock");

  let title = "";
  let attempts = 0;
  while (!title && attempts < 20) {
    const el = document.querySelector(
      "h1.ytd-video-primary-info-renderer," +
        "h1 yt-formatted-string," +
        ".ytd-reel-player-overlay-renderer h2," +
        "#title h1," +
        "yt-formatted-string.ytd-watch-metadata",
    );
    title =
      el?.textContent?.trim() ||
      document.title
        .replace(" - YouTube", "")
        .replace(/#shorts/gi, "")
        .trim();

    if (!title || title === "YouTube") {
      title = "";
      await new Promise((r) => setTimeout(r, 300));
      attempts++;
    }
  }

  if (!title || title === "YouTube") {
    if (existing) existing.remove();
    _checkPageRunning = false;
    return;
  }

  const result = analyzeText(title);
  if (!result) {
    if (existing) {
      existing.remove();
      document.body.style.overflow = "";
    }
    _checkPageRunning = false;
    return;
  }

  blockFullPage(result, title);
  _checkPageRunning = false;
}

// ── initYouTube() ─────────────────────────────────────────────────────────────
// Sets up MutationObserver and SPA navigation detection for YouTube.
function initYouTube() {
  // MutationObserver — re-scan when YouTube injects new cards dynamically
  const mo = new MutationObserver(() => scanCards());
  mo.observe(document.documentElement, { childList: true, subtree: true });

  scanCards();

  // SPA navigation detection — YouTube never fully reloads the page
  let lastUrl = location.href;
  let navPending = false;

  setInterval(async () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (navPending) return;
    navPending = true;

    // Clean up previous page state
    document.getElementById("sw-fullblock")?.remove();
    document.body.style.overflow = "";
    document
      .querySelectorAll("[data-sw]:not([data-sw-blocked])")
      .forEach((el) => {
        delete el.dataset.sw;
      });
    mlQueue.clear();

    // Wait for YouTube's SPA DOM to settle before scanning
    setTimeout(async () => {
      await scanCards();
      await checkCurrentPage();
      navPending = false;
    }, 800);
  }, 600);

  // Initial page check — staggered for DOM stability
  setTimeout(checkCurrentPage, 1800);
  setTimeout(checkCurrentPage, 4000);
}
