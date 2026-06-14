"use strict";

// ─── TIKTOK SCANNER ───────────────────────────────────────────────────────────
// TikTok-specific content filtering. Three layers:
//
//  Layer 1 — Caption / description text scan (keyword match)
//  Layer 2 — Video thumbnail via poster= attribute (ML, with CORS workaround)
//  Layer 3 — Video card overlay + DOM MutationObserver for SPA navigation
//
// WHY A DEDICATED SCANNER:
//   TikTok is a React SPA — the DOM is almost empty at document_start.
//   initGeneric() runs its text scan once on load and exits when it finds
//   nothing. TikTok content arrives seconds later via JS — never scanned.
//   Also, TikTok's feed uses <video> elements (not <img>), so scanVisibleImages()
//   in generic.js misses all video content entirely.
//
// CORS NOTE:
//   TikTok CDN images (p16-sign.tiktokcdn.com etc.) block canvas reads.
//   We use the video's poster= attribute (a CDN URL) and fetch() it with
//   mode:"cors" — TikTok's CDN supports CORS on poster URLs when the
//   referer matches tiktok.com. If the fetch fails we fall back to keyword-only.

// ─── SELECTORS ───────────────────────────────────────────────────────────────
// TikTok uses different DOM structures on web vs mobile web.
// These selectors cover both. Update if TikTok changes their DOM.

const TT_VIDEO_SEL = "video"; // the <video> element itself
const TT_CARD_SEL =
  '[data-e2e="recommend-list-item-container"], ' +
  '[class*="DivItemContainer"], ' +
  '[class*="video-feed-item"], ' +
  "article"; // card wrappers
const TT_CAPTION_SEL =
  '[data-e2e="video-desc"], ' +
  '[class*="SpanText"], ' +
  '[class*="video-meta-title"], ' +
  'h1[class*="Title"]'; // caption / description

// ─── MAIN ENTRY ───────────────────────────────────────────────────────────────
function initTikTok() {
  if (!_cfg.enabled) return;
  console.log("[TikTok] Scanner initialised");

  // Scan whatever is already in the DOM (desktop pre-rendered items)
  scanTikTokFeed();

  // Watch for new cards injected by React as user scrolls / SPA navigates
  const observer = new MutationObserver(_debounce(scanTikTokFeed, 300));
  observer.observe(document.body, { childList: true, subtree: true });

  // Also re-scan on SPA navigation (URL changes without a page reload)
  let _lastUrl = location.href;
  const navObserver = new MutationObserver(() => {
    if (location.href !== _lastUrl) {
      _lastUrl = location.href;
      console.log("[TikTok] SPA navigation detected, re-scanning");
      setTimeout(scanTikTokFeed, 800); // brief delay for React to render
    }
  });
  navObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

// ─── DEBOUNCE ─────────────────────────────────────────────────────────────────
// Prevents scanTikTokFeed() from firing on every single DOM mutation.
// Without this, scrolling TikTok fires hundreds of mutations per second.
function _debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// ─── SCAN THE FEED ────────────────────────────────────────────────────────────
function scanTikTokFeed() {
  // Strategy A: find card containers and scan each one
  const cards = document.querySelectorAll(TT_CARD_SEL);
  if (cards.length > 0) {
    cards.forEach(scanTikTokCard);
    return;
  }

  // Strategy B: fallback — find all <video> elements and build a card wrapper
  document.querySelectorAll(TT_VIDEO_SEL).forEach((video) => {
    if (video.dataset.swScanned) return;
    const card = getOrMakeCard(video); // reuse helper from generic.js
    scanTikTokCard(card);
  });
}

// ─── SCAN ONE CARD ────────────────────────────────────────────────────────────
function scanTikTokCard(card) {
  if (!card || card.dataset.swScanned) return;
  card.dataset.swScanned = "1";
  ensurePositioned(card); // reuse helper from generic.js

  // ── Layer 1: keyword scan on visible text ─────────────────────────────────
  const captionEl = card.querySelector(TT_CAPTION_SEL);
  const captionText = captionEl?.innerText || captionEl?.textContent || "";

  // Also grab any aria-labels or data attributes TikTok uses for accessibility
  const ariaText = card.getAttribute("aria-label") || "";

  const fullText = [captionText, ariaText, document.title].join(" ");
  const textResult = analyzeText(fullText); // from keywords.js

  if (textResult) {
    console.log(
      "[TikTok] Keyword hit:",
      textResult.hit,
      "→",
      textResult.category,
    );
    blockCard(card, textResult, captionText || document.title);

    // Also send domain block if this is a specific bad video page
    if (location.pathname.includes("/video/")) {
      chrome.runtime.sendMessage({
        type: "BLOCK_DOMAIN",
        domain: location.hostname,
      });
    }
    return; // keyword match — no need to run ML
  }

  // ── Layer 2: ML scan on video poster / thumbnail ──────────────────────────
  if (!_cfg.mlEnabled) return;

  const video = card.querySelector(TT_VIDEO_SEL);
  if (!video) return;

  scanTikTokVideo(video, card, captionText || document.title);
}

// ─── ML SCAN A VIDEO ELEMENT ─────────────────────────────────────────────────
// TikTok's <video poster="..."> attribute points to the thumbnail CDN URL.
// We fetch it as a Blob → ObjectURL to bypass the canvas CORS restriction.
function scanTikTokVideo(video, card, title) {
  // Wait until the poster is available (it may load after the element)
  function tryPoster() {
    const posterUrl = video.getAttribute("poster");
    if (!posterUrl) {
      // Retry once after a short delay — poster may not be set yet
      setTimeout(tryPoster, 800);
      return;
    }
    fetchPosterAsDataUrl(posterUrl).then((dataUrl) => {
      if (!dataUrl) return; // fetch failed — skip ML, keyword-only
      if (card.dataset.swBlocked) return; // already blocked

      chrome.runtime.sendMessage(
        { type: "ML_ANALYZE", dataUrl, title },
        (resp) => {
          if (chrome.runtime.lastError) return;
          if (resp?.blocked && !card.dataset.swBlocked) {
            const cat = resp.category || "nudity";
            if (_cfg.filters[cat] === false) return;
            blockCard(
              card,
              { category: cat, hit: "ML model", score: resp.score || 0.8 },
              title,
            );
          }
        },
      );
    });
  }

  if (video.complete || video.readyState >= 1) {
    tryPoster();
  } else {
    video.addEventListener("loadstart", tryPoster, { once: true });
    setTimeout(tryPoster, 1200); // safety fallback
  }
}

// ─── FETCH POSTER AS DATA URL (CORS WORKAROUND) ───────────────────────────────
// TikTok CDN blocks canvas reads (cross-origin). However, the CDN does allow
// fetch() with credentials:"omit" from tiktok.com pages.
// We fetch → Blob → FileReader → base64 data URL.
// If the fetch fails for any reason, returns null (ML skipped, not crashed).
async function fetchPosterAsDataUrl(url) {
  try {
    const resp = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      cache: "force-cache", // avoid re-fetching the same thumbnail
    });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch (_) {
    return null; // CDN blocked fetch — graceful fallback
  }
}
