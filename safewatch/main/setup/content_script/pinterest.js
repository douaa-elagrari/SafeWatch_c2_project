"use strict";

// ─── PINTEREST SCANNER ────────────────────────────────────────────────────────

const PT_CARD_SEL =
  '[data-test-id="pin"], ' +
  '[data-test-id="pinWrapper"], ' +
  '[data-test-id="pin-card"], ' +
  '[class*="PinCard"], ' +
  '[class*="Grid__Item"], ' +
  'div[role="listitem"]';

const PT_IMAGE_SEL =
  '[data-test-id="pin-visual-wrapper"] img, ' +
  '[class*="PinImage"] img, ' +
  'img[src*="pinimg.com"]';

const PT_CAPTION_SEL =
  '[data-test-id="pin-description"], ' +
  '[data-test-id="pinTitle"], ' +
  '[class*="Description"], ' +
  '[class*="PinTitle"], ' +
  'div[role="listitem"] span, ' +
  'div[role="listitem"] p, ' +
  'div[role="listitem"] h2';

// ─── MAIN ENTRY ───────────────────────────────────────────────────────────────
function initPinterest() {
  if (!_cfg.enabled) return;

  // Guard: only run on the main Pinterest domain, not ct.pinterest.com,
  // recaptcha iframes, or any other subdomain injected into the page.
  const host = location.hostname;
  if (
    !host.match(
      /^(www|fr|[a-z]{2})?\.?pinterest\.(com|fr|co\.uk|de|es|it|jp|au|ca|nz|at|ch|dk|fi|no|se|ru|br|mx|pt|be|nl|ie|in|ph|sg|th|id|pk|za|ng|ke|gh|eg|ar|cl|co|pe|ve|ec|gt|cr|pa|uy|py|bo|sv|hn|ni|do|cu|tt|jm|bz|bb|gy|sr|lc|gd|ag|kn|vc|dm|aw|an|pr)$/,
    )
  ) {
    return;
  }

  console.log("[Pinterest] Scanner initialised on", host);

  // ── Wait for <body> before observing ──────────────────────────────────────
  // The content script may run at document_start when document.body is null.
  if (document.body) {
    _startPinterestObservers();
  } else {
    document.addEventListener("DOMContentLoaded", _startPinterestObservers, {
      once: true,
    });
  }
}

function _startPinterestObservers() {
  // Initial scan of whatever is already rendered
  scanPinterestFeed();

  // Watch for new pins injected as user scrolls
  const feedObserver = new MutationObserver(_debounce(scanPinterestFeed, 300));
  feedObserver.observe(document.body, { childList: true, subtree: true });

  // Re-scan on SPA navigation
  _patchHistory();
  window.addEventListener("pt-navigation", () => {
    console.log("[Pinterest] SPA navigation detected, re-scanning");
    setTimeout(scanPinterestFeed, 600);
  });
}

// ─── HISTORY PATCH ────────────────────────────────────────────────────────────
function _patchHistory() {
  // Guard against double-patching on re-injection
  if (window._ptHistoryPatched) return;
  window._ptHistoryPatched = true;

  const _push = history.pushState.bind(history);
  const _replace = history.replaceState.bind(history);

  history.pushState = (...args) => {
    _push(...args);
    window.dispatchEvent(new Event("pt-navigation"));
  };
  history.replaceState = (...args) => {
    _replace(...args);
    window.dispatchEvent(new Event("pt-navigation"));
  };

  window.addEventListener("popstate", () =>
    window.dispatchEvent(new Event("pt-navigation")),
  );
}

// ─── DEBOUNCE ─────────────────────────────────────────────────────────────────
function _debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// ─── SCAN THE FEED ────────────────────────────────────────────────────────────
function scanPinterestFeed() {
  const cards = document.querySelectorAll(PT_CARD_SEL);
  if (cards.length > 0) {
    cards.forEach(scanPinterestCard);
    return;
  }

  // Fallback: no card wrappers found — work directly from images
  document.querySelectorAll(PT_IMAGE_SEL).forEach((img) => {
    if (img.dataset.swScanned) return;
    const card = getOrMakeCard(img);
    scanPinterestCard(card);
  });
}

// ─── SCAN ONE CARD ────────────────────────────────────────────────────────────
function scanPinterestCard(card) {
  if (!card || card.dataset.swScanned) return;
  card.dataset.swScanned = "1";
  ensurePositioned(card);

  // ── Layer 1: keyword scan ─────────────────────────────────────────────────
  const captionEl = card.querySelector(PT_CAPTION_SEL);
  const captionText = captionEl?.innerText || captionEl?.textContent || "";
  const ariaText = card.getAttribute("aria-label") || "";
  const imgAlt = card.querySelector(PT_IMAGE_SEL)?.getAttribute("alt") || "";

  const fullText = [captionText, ariaText, imgAlt, document.title].join(" ");
  const textResult = analyzeText(fullText);

  if (textResult) {
    console.log(
      "[Pinterest] Keyword hit:",
      textResult.hit,
      "→",
      textResult.category,
    );
    blockCard(card, textResult, captionText || imgAlt || document.title);

    // Pinterest should never be network-blocked as a domain.
    // We only overlay and hide bad pins, not block the entire site.
    return;
  }

  // ── Layer 2: ML scan ──────────────────────────────────────────────────────
  if (!_cfg.mlEnabled) return;
  const img = card.querySelector(PT_IMAGE_SEL);
  if (!img) return;
  scanPinterestImage(img, card, captionText || imgAlt || document.title);
}

// ─── ML SCAN A PIN IMAGE ──────────────────────────────────────────────────────
function scanPinterestImage(img, card, title) {
  function trySrc() {
    const src = img.getAttribute("src") || "";
    if (!src || src.startsWith("data:") || !src.includes("pinimg.com")) {
      setTimeout(trySrc, 600);
      return;
    }
    fetchImageAsDataUrl(src).then((dataUrl) => {
      if (!dataUrl || card.dataset.swBlocked) return;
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

  if (img.complete && img.naturalWidth > 0) {
    trySrc();
  } else {
    img.addEventListener("load", trySrc, { once: true });
    setTimeout(trySrc, 1000);
  }
}

// ─── FETCH IMAGE AS DATA URL ──────────────────────────────────────────────────
async function fetchImageAsDataUrl(url) {
  try {
    const resp = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      cache: "force-cache",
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
    return null;
  }
}
