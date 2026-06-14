"use strict";

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * GENERIC SITE SCANNER (IMPROVED)
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * IMPROVEMENTS:
 * 1. MutationObserver is DEBOUNCED (not firing 100-500x per scroll)
 * 2. Image hash caching prevents re-analyzing same content
 * 3. Graceful degradation if ML is disabled or unavailable
 * 4. Proper error handling for cross-origin images
 * 5. Documented fallback patterns
 *
 * SITES: Pinterest, X, TikTok, Instagram, Reddit, etc.
 */

function initGeneric() {
  if (!_cfg.enabled) {
    console.log("[Generic] Extension disabled by user config");
    return;
  }

  console.log("[Generic] Initializing on", location.hostname);

  // ────────────────────────────────────────────────────────────────────────
  // STEP 1: TEXT-BASED SCREENING (Fast, happens once)
  // ────────────────────────────────────────────────────────────────────────
  // Check page metadata and body text for keywords.
  // If the entire site matches dangerous content, block the domain.
  const pageText = [
    document.title,
    document.querySelector('meta[name="description"]')?.content || "",
    document.querySelector('meta[property="og:description"]')?.content || "",
    document.querySelector('meta[property="og:title"]')?.content || "",
    document.querySelector('meta[name="keywords"]')?.content || "",
    document.body?.innerText?.substring(0, 5000) || "", // First 5KB only (perf)
  ].join(" ");

  console.log("[Generic] Page text length:", pageText.length);

  const textResult = analyzeText(pageText);
  if (textResult) {
    console.log("[Generic] ⛔ DOMAIN BLOCKED via keyword match:", textResult);
    // Send domain block to background — DNR rules will handle it
    chrome.runtime.sendMessage({
      type: "BLOCK_DOMAIN",
      domain: location.hostname,
    });
    // Don't scan images on already-blocked domains
    return;
  }

  // ────────────────────────────────────────────────────────────────────────
  // STEP 2: IMAGE-BASED ML SCANNING (With proper throttling & caching)
  // ────────────────────────────────────────────────────────────────────────
  if (!_cfg.mlEnabled) {
    console.log("[Generic] ML filtering disabled by user");
    return;
  }

  // Initial scan of visible images on page load
  scanVisibleImages();

  // Watch for dynamically loaded images (infinite scroll on all social sites)
  // CRITICAL: Debounce the observer callback to prevent 100-500x executions
  // per mutation burst. This prevents CPU spikes and freezing.
  const observer = new MutationObserver(debounce(scanVisibleImages, 300));

  observer.observe(document.body, {
    childList: true, // New child nodes
    subtree: true, // Recursive (all descendants)
    // Note: We don't watch 'attributes' because that causes too many callbacks
    // on dynamic attribute changes (style updates, data attributes, etc)
  });

  console.log("[Generic] Observer attached. Will batch mutations every 300ms.");
}

// ─────────────────────────────────────────────────────────────────────────────
// SCAN ALL VISIBLE IMAGES
// ─────────────────────────────────────────────────────────────────────────────
// Called:
//   - Once on page load (initial scan)
//   - Once per 300ms of mutations (debounced)
//
// This function finds all unscanned images on the page that meet quality
// requirements, checks if we've already analyzed them (via hash), and if not,
// queues them for ML analysis.
//
// GRACEFUL DEGRADATION:
//   - If image is cross-origin → skip silently
//   - If canvas draw fails → skip silently
//   - If ML service is down → image remains visible (fail-open)
//   - If user disabled filter category → image remains visible (respects choice)
function scanVisibleImages() {
  const images = document.querySelectorAll("img");
  console.log(`[Generic] Scanning ${images.length} <img> elements...`);

  let scannedCount = 0;
  let cachedCount = 0;
  let skippedCount = 0;

  images.forEach((img) => {
    // ── SKIP: Already processed this image ──
    if (img.dataset.swScanned) {
      return;
    }

    // ── SKIP: No source or placeholder ──
    if (!img.src || img.src.startsWith("data:image/gif")) {
      skippedCount++;
      return;
    }

    // ── SKIP: Image too small (not meaningful content) ──
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w < 80 || h < 80) {
      skippedCount++;
      return;
    }

    // ── GENERATE IMAGE HASH FOR CACHING ──
    // On infinite scroll sites, the same image appears multiple times.
    // We hash by src + dimensions + page title to recognize duplicates.
    const hash = getImageHash(img, document.title);

    // ── CHECK CACHE ──
    const cachedResult = imageCache.get(hash);
    if (cachedResult) {
      cachedCount++;
      console.log(
        `[Generic] Cache HIT for image (hash: ${hash}). Result:`,
        cachedResult,
      );

      // Apply cached result WITHOUT re-analyzing
      if (cachedResult.blocked && !img.dataset.swBlocked) {
        const card = getOrMakeCard(img);
        blockCard(card, cachedResult, document.title);
      }
      img.dataset.swScanned = "1";
      return;
    }

    // ── MARK AS SCANNED (to prevent re-queuing in next batch) ──
    img.dataset.swScanned = "1";
    img.dataset.swHash = hash; // Store hash on element for later updates

    // ── GET OR CREATE CARD WRAPPER ──
    // blockCard() needs a positioned container to attach the overlay.
    const card = getOrMakeCard(img);

    // ── QUEUE FOR ML ANALYSIS ──
    // This sends image to offscreen document → T1/T2/T3/T4 pipeline
    // queueImageForML handles all error cases gracefully
    console.log(`[Generic] Queuing Pinterest image for ML analysis: ${hash}`);
    queueImageForML(img, card, document.title, hash);
    scannedCount++;
  });

  if (scannedCount > 0 || cachedCount > 0 || skippedCount > 0) {
    console.log(
      `[Generic] Scan complete: ${scannedCount} queued, ${cachedCount} cached, ${skippedCount} skipped`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET OR CREATE A CARD WRAPPER
// ─────────────────────────────────────────────────────────────────────────────
// The block overlay needs a positioned container to attach to.
// On YouTube, there's a ytd-style card. On Pinterest, we need to find or create one.
//
// LOGIC:
//   1. Walk up DOM tree looking for natural card elements (article, figure, li, a)
//   2. Pinterest-specific: Look for pin containers with data-test-id or specific classes
//   3. If found, ensure it has position:relative
//   4. If not found, use parent and set position:relative
function getOrMakeCard(img) {
  // Walk up the tree (max 4 levels) looking for a card-like element
  let el = img.parentElement;
  for (let i = 0; i < 4 && el && el !== document.body; i++) {
    const tag = el.tagName.toLowerCase();

    // ── SEMANTIC CARD ELEMENTS ──
    if (["a", "li", "article", "figure"].includes(tag)) {
      ensurePositioned(el);
      return el;
    }

    // ── PINTEREST-SPECIFIC DETECTION ──
    // Pinterest pins have specific data attributes and classes
    if (
      el.dataset &&
      (el.dataset.testId === "pin" ||
        el.dataset.testId === "pinWrapper" ||
        el.dataset.testId?.includes("pin") ||
        el.className?.includes("Pin") ||
        el.className?.includes("pin") ||
        el.className?.includes("zI7") || // Pinterest's CSS class for pins
        el.className?.includes("Collection--main") ||
        el.className?.includes("gridCentered"))
    ) {
      ensurePositioned(el);
      return el;
    }

    // ── DATA-ATTRIBUTE INDICATORS ──
    // Pinterest, X, Instagram use data-* attributes extensively
    if (el.dataset && Object.keys(el.dataset).length > 0) {
      const dataKeys = Object.keys(el.dataset);
      // Check if this looks like a container (has pin-id, tweet-id, etc)
      if (dataKeys.some((k) => k.includes("id") || k.includes("pin"))) {
        ensurePositioned(el);
        return el;
      }
    }

    el = el.parentElement;
  }

  // ── FALLBACK: Use direct parent ──
  const parent = img.parentElement || img;
  ensurePositioned(parent);
  return parent;
}

// ─────────────────────────────────────────────────────────────────────────────
// ENSURE ELEMENT HAS POSITION:RELATIVE
// ─────────────────────────────────────────────────────────────────────────────
// Absolute positioned overlays (block UI) need a positioned ancestor.
function ensurePositioned(el) {
  const pos = window.getComputedStyle(el).position;
  if (pos === "static" || pos === "" || !pos) {
    el.style.position = "relative";
  }
}
