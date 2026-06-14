"use strict";

// ─── NETFLIX SCANNER ──────────────────────────────────────────────────────────
// Scans Netflix content cards and watch pages for bad titles.

// ── scanNetflixContent() ──────────────────────────────────────────────────────
function scanNetflixContent() {
  if (!_cfg.enabled) return;

  const selectors = [
    ".title-card",
    ".slider-item",
    ".video-preload-wrapper",
    ".jawBone",
    ".previewModal--container",
    ".lolomoRow",
  ].join(",");

  document.querySelectorAll(selectors).forEach((card) => {
    if (card.dataset.sw) return;
    card.dataset.sw = "1";

    const title =
      card
        .querySelector(".video-title, .title, h3, .fallback-text")
        ?.textContent?.trim() || "";
    const meta =
      card
        .querySelector(".video-metadata, .meta, .year")
        ?.textContent?.trim() || "";
    const combined = `${title} ${meta}`;
    if (!combined.trim()) return;

    const result = analyzeText(combined);
    if (result) {
      blockNetflixCard(card, result, title);
      return;
    }

    // Queue poster image for ML analysis
    const img = card.querySelector('img[src*="nflximg"]');
    if (img) queueImageForML(img, card, title);
  });
}

// ── checkNetflixPage() ────────────────────────────────────────────────────────
function checkNetflixPage() {
  if (!_cfg.enabled) return;
  if (!location.href.includes("/watch/")) return;

  const contentId = location.href.split("/watch/")[1]?.split("?")[0];
  if (!contentId) return;

  let title = "";
  for (const sel of [
    ".video-title, .title, h1",
    ".fallback-text",
    '[data-uia="video-title"]',
  ]) {
    const el = document.querySelector(sel);
    if (el?.textContent?.trim()) {
      title = el.textContent.trim();
      break;
    }
  }
  if (!title) title = document.title.replace(" - Netflix", "").trim();

  const result = analyzeText(title);
  if (result) blockNetflixFullPage(result, title, contentId);
}

// ── blockNetflixCard() ────────────────────────────────────────────────────────
function blockNetflixCard(card, result, title) {
  if (card.dataset.swBlocked) return;
  card.dataset.swBlocked = "1";

  const href = card.querySelector('a[href*="/watch/"]')?.href || "";
  const contentId = href.split("/watch/")[1]?.split("?")[0];

  // Hide card and add overlay
  card.style.cssText +=
    ";opacity:0!important;visibility:hidden!important;pointer-events:none!important;";
  card.appendChild(makeOverlay(result, true));

  chrome.runtime.sendMessage({
    type: "BLOCK_NETFLIX",
    title,
    category: result.category,
    score: result.score,
    method: "keyword",
    contentId,
    url: href || location.href,
  });
}

// ── blockNetflixFullPage() ────────────────────────────────────────────────────
function blockNetflixFullPage(result, title, contentId) {
  if (document.getElementById("sw-netflix-block")) return;

  document.querySelectorAll("video,audio").forEach((m) => hardKillMedia(m));

  const block = document.createElement("div");
  block.id = "sw-netflix-block";
  block.style.cssText = [
    "position:fixed",
    "inset:0",
    "background:#141414",
    "z-index:2147483647",
    "display:flex",
    "flex-direction:column",
    "align-items:center",
    "justify-content:center",
    'font-family:"Netflix Sans",system-ui,sans-serif',
  ].join(";");

  block.innerHTML = `
    <div style="
      background:#181818;border:1px solid rgba(229,9,20,0.3);
      border-radius:8px;padding:32px;text-align:center;max-width:400px;
    ">
      <div style="color:#e50914;font-size:24px;font-weight:700;margin-bottom:12px">Content Blocked</div>
      <div style="color:#b3b3b3;font-size:14px;margin-bottom:8px">
        This content has been restricted for your safety.
      </div>
      <div style="background:#2f2f2f;border-radius:6px;padding:12px 16px;margin:16px 0;font-size:13px;color:#b3b3b3;">
        ${title}
      </div>
      <button id="sw-netflix-back-btn" style="
        background:#e50914;border:none;color:#fff;border-radius:4px;
        padding:12px 24px;font-size:14px;cursor:pointer;font-weight:500;margin-top:8px
      ">Go Back</button>
    </div>
  `;

  document.documentElement.appendChild(block);
  document.body.style.overflow = "hidden";
  block
    .querySelector("#sw-netflix-back-btn")
    .addEventListener("click", () => history.back());

  chrome.runtime.sendMessage({
    type: "BLOCK_NETFLIX",
    title,
    category: result.category,
    score: result.score,
    method: "keyword-fullpage",
    contentId,
    url: location.href,
  });
}

// ── initNetflix() ─────────────────────────────────────────────────────────────
function initNetflix() {
  scanNetflixContent();
  checkNetflixPage();

  // SPA navigation detection
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    setTimeout(() => {
      scanNetflixContent();
      checkNetflixPage();
    }, 1000);
  }, 500);
}
