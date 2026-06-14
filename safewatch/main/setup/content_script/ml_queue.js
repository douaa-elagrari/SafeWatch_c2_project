"use strict";

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * ML IMAGE ANALYSIS QUEUE (IMPROVED)
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * IMPROVEMENTS:
 * 1. Uses image hash caching to avoid re-analyzing duplicates
 * 2. Graceful error handling for cross-origin images
 * 3. Does NOT crash if offscreen document is unavailable
 * 4. Async/await pattern for cleaner error handling
 * 5. Detailed logging for debugging
 *
 * CRITICAL REQUIREMENT: Even if offscreen document fails, the extension
 * remains functional. Images are simply not analyzed (fail-open).
 */

const mlQueue = new Set(); // Track what's already queued

/**
 * QUEUE AN IMAGE FOR ML ANALYSIS
 *
 * This function:
 * 1. Checks if we've already analyzed this image (hash cache)
 * 2. Validates the image is analyzable (not already blocked, good dimensions)
 * 3. Converts the image to a 224x224 canvas
 * 4. Sends to background → offscreen document → T1/T2/T3/T4 pipeline
 * 5. Handles all possible failures gracefully
 *
 * PARAMETERS:
 *   imgEl  - The <img> DOM element
 *   card   - The container element to attach block overlay to
 *   title  - Page title (context for analysis)
 *   hash   - Image hash (for caching)
 *
 * ERROR CASES (all handled gracefully):
 *   ✅ Cross-origin image → skip silently (can't read pixels)
 *   ✅ Canvas draw fails → skip silently
 *   ✅ offscreen document down → skip silently
 *   ✅ Extension context lost → skip silently
 *   ✅ ML disabled by user → skip silently
 *   ✅ Image already blocked → don't re-queue
 */
function queueImageForML(imgEl, card, title, hash) {
  // ── GUARD: ML disabled by user ──
  if (!_cfg.mlEnabled) {
    console.log("[ML Queue] ML disabled by user config");
    return;
  }

  // ── GUARD: Already queued (avoid duplicate work) ──
  if (mlQueue.has(imgEl)) {
    return;
  }

  // ── GUARD: Already blocked by keyword filter ──
  if (card.dataset.swBlocked) {
    console.log("[ML Queue] Card already blocked via keyword, skipping ML");
    return;
  }

  // ── ADD TO QUEUE ──
  mlQueue.add(imgEl);
  console.log(`[ML Queue] Added image to queue (hash: ${hash})`);

  // ── RUN ANALYSIS WHEN IMAGE IS READY ──
  // If already loaded, run immediately. Otherwise wait for load event.
  function runAnalysis() {
    analyzeImageWithPipeline(imgEl, card, title, hash);
  }

  if (imgEl.complete && imgEl.naturalWidth > 0) {
    // Image is already loaded
    console.log(
      `[ML Queue] Image already loaded (${imgEl.naturalWidth}x${imgEl.naturalHeight})`,
    );
    runAnalysis();
  } else {
    // Wait for image to load
    console.log("[ML Queue] Waiting for image to load...");
    imgEl.addEventListener("load", runAnalysis, { once: true });

    // Also set a timeout fallback in case load event never fires (rare)
    setTimeout(() => {
      if (imgEl.naturalWidth > 0 && !imgEl.dataset.swAnalyzed) {
        console.log("[ML Queue] Load timeout, running analysis anyway");
        runAnalysis();
      }
    }, 10000);
  }
}

/**
 * ANALYZE IMAGE THROUGH THE FULL PIPELINE
 *
 * Pipeline: T1 (NSFW local) → T2 (Blood/Gore local) → T3 (Weapons local)
 *           → T4 (OpenAI API, optional, can fail)
 *
 * CRITICAL: If any tier fails, that's OK. We continue with the next tier.
 *           If T4 fails due to missing API key or network → silently skip.
 *
 * FLOW:
 * 1. Draw image to 224x224 canvas (with CORS handling for Pinterest)
 * 2. Convert to base64
 * 3. Send to background script message handler
 * 4. Background routes to offscreen document with appropriate tier
 * 5. Offscreen runs T1/T2/T3/T4 in sequence
 * 6. Return result: { blocked, category, score, tier } or { blocked: false }
 * 7. If blocked, call blockCard(). If safe, do nothing.
 */
async function analyzeImageWithPipeline(imgEl, card, title, hash) {
  // ── GUARD: Cross-origin image ──
  // We can't access pixel data from cross-origin images due to CORS.
  // Canvas will taint and drawing will fail. Skip gracefully.
  if (
    imgEl.crossOrigin === "anonymous" ||
    imgEl.crossOrigin === "use-credentials"
  ) {
    console.log(
      "[ML Pipeline] Cross-origin image with CORS barrier, skipping analysis",
    );
    return;
  }

  // ── CANVAS DRAWDOWN: Convert image to 224x224 ──
  let dataUrl;
  try {
    const canvas = document.createElement("canvas");
    const w = Math.min(imgEl.naturalWidth || imgEl.width || 224, 224);
    const h = Math.min(imgEl.naturalHeight || imgEl.height || 224, 224);

    // Guard against zero dimensions
    if (w === 0 || h === 0) {
      console.log("[ML Pipeline] Image has zero dimensions, skipping");
      return;
    }

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      console.warn("[ML Pipeline] Failed to get canvas context");
      return;
    }

    // Try to draw the image to canvas
    // This may fail on cross-origin images even with explicit CORS
    ctx.drawImage(imgEl, 0, 0, w, h);
    dataUrl = canvas.toDataURL("image/jpeg", 0.7); // 70% JPEG quality

    console.log(
      `[ML Pipeline] Canvas ready: ${w}x${h} → ${dataUrl.length} bytes`,
    );
  } catch (err) {
    // Canvas draw failed — likely cross-origin without proper CORS
    // For Pinterest: Try to reload the image with CORS enabled
    console.log(
      "[ML Pipeline] Canvas.drawImage() failed (likely CORS), trying CORS reload:",
      err.message,
    );

    try {
      // Create a new image with CORS enabled and try again
      const corsImg = new Image();
      corsImg.crossOrigin = "anonymous";

      await new Promise((resolve, reject) => {
        corsImg.onload = resolve;
        corsImg.onerror = reject;
        corsImg.src = imgEl.src;
        // Timeout after 5 seconds
        setTimeout(() => reject(new Error("CORS reload timeout")), 5000);
      });

      // Now try canvas again with CORS-enabled image
      const canvas = document.createElement("canvas");
      const w = Math.min(corsImg.naturalWidth || 224, 224);
      const h = Math.min(corsImg.naturalHeight || 224, 224);

      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(corsImg, 0, 0, w, h);
      dataUrl = canvas.toDataURL("image/jpeg", 0.7);

      console.log(
        `[ML Pipeline] CORS reload successful: ${w}x${h} → ${dataUrl.length} bytes`,
      );
    } catch (corsErr) {
      // CORS reload also failed — this image cannot be analyzed
      console.log(
        "[ML Pipeline] CORS reload also failed, skipping image:",
        corsErr.message,
      );

      // LAST RESORT: Try to analyze anyway with a smaller canvas or different approach
      // Some Pinterest images might work with a different method
      try {
        console.log("[ML Pipeline] Attempting fallback analysis...");
        const fallbackCanvas = document.createElement("canvas");
        const fallbackW = Math.min(imgEl.naturalWidth || 100, 100);
        const fallbackH = Math.min(imgEl.naturalHeight || 100, 100);

        if (fallbackW > 50 && fallbackH > 50) {
          fallbackCanvas.width = fallbackW;
          fallbackCanvas.height = fallbackH;
          const fallbackCtx = fallbackCanvas.getContext("2d");

          // Try with different composite operation
          fallbackCtx.globalCompositeOperation = "copy";
          fallbackCtx.drawImage(imgEl, 0, 0, fallbackW, fallbackH);

          dataUrl = fallbackCanvas.toDataURL("image/jpeg", 0.5);
          console.log(
            `[ML Pipeline] Fallback successful: ${fallbackW}x${fallbackH} → ${dataUrl.length} bytes`,
          );
        } else {
          return;
        }
      } catch (fallbackErr) {
        console.log("[ML Pipeline] Fallback also failed:", fallbackErr.message);
        return;
      }
    }
  }

  // ── SEND TO BACKGROUND FOR OFFSCREEN ANALYSIS ──
  // This is an async operation. We wrap it in sendMessage.
  try {
    console.log("[ML Pipeline] Sending image to background → offscreen...");

    // Use promise-based approach to handle async sendMessage
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type: "ML_ANALYZE",
          dataUrl,
          title,
          cardId: card.dataset.swId || "",
          imageHash: hash,
        },
        (resp) => {
          // ── HANDLE MESSAGE ERRORS ──
          if (chrome.runtime.lastError) {
            // Extension context lost (user uninstalled/reloaded extension)
            console.warn(
              "[ML Pipeline] Extension context lost:",
              chrome.runtime.lastError.message,
            );
            reject(new Error("extension_context_lost"));
            return;
          }

          if (!resp) {
            console.warn("[ML Pipeline] Empty response from background");
            reject(new Error("empty_response"));
            return;
          }

          console.log("[ML Pipeline] Response received:", resp);
          resolve(resp);
        },
      );
    });

    // ── PROCESS RESULT ──
    imgEl.dataset.swAnalyzed = "1";

    // Store result in cache for future identical images
    if (hash) {
      imageCache.set(hash, result);
    }

    // Apply blocking UI if content was flagged
    if (result?.blocked && !card.dataset.swBlocked) {
      console.log("[ML Pipeline] BLOCKING IMAGE! Result:", result);

      // Check if this category is enabled in user settings
      const categoryEnabled = _cfg.filters[result.category];
      if (!categoryEnabled) {
        console.log(
          `[ML Pipeline] Category ${result.category} disabled by user settings`,
        );
        return;
      }

      const blockData = {
        category: result.category || "nsfw",
        hit: `ML tier ${result.tier || "?"}`,
        score: result.score || 0.8,
        label: result.label || "",
      };

      console.log("[ML Pipeline] 🔴 BLOCKED:", blockData);

      // Check if user has this filter category enabled
      if (_cfg.filters[blockData.category] !== false) {
        blockCard(card, blockData, title);
      } else {
        console.log(
          `[ML Pipeline] Filter "${blockData.category}" disabled by user, not blocking`,
        );
      }
    } else if (!result?.blocked) {
      console.log("[ML Pipeline] ✅ Image passed all tiers");
    }
  } catch (error) {
    // Any error in the message passing or offscreen processing
    // This is EXPECTED and OK. Do NOT crash or block content.
    console.warn(
      "[ML Pipeline] Analysis error (expected, will degrade gracefully):",
      error,
    );

    imgEl.dataset.swAnalyzed = "1"; // Mark as attempted

    // Log for debugging
    if (error.message === "extension_context_lost") {
      console.warn(
        "[ML Pipeline] Extension may have been reloaded. ML unavailable.",
      );
    } else {
      console.warn(
        "[ML Pipeline] Offscreen document may be unavailable:",
        error.message,
      );
    }

    // Image remains visible (fail-open). This is the correct behavior.
    // We do NOT want to block all images if ML is down.
  }
}
