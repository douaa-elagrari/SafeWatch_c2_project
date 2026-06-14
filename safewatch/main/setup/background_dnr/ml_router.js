"use strict";

// ─── ML ROUTER ────────────────────────────────────────────────────────────────
// Responsibilities:
//   1. Create/ensure the offscreen document is alive
//   2. Route ML_ANALYZE messages from content scripts to the offscreen pipeline
//
// The offscreen doc (ml_offscreen.js) runs the full 4-tier pipeline:
//   T1 NSFW.js → T2 Blood/gore pixels → T3 COCO-SSD weapons → T4 OpenAI API
//
// All tier logic lives in ml_offscreen.js. This file only manages routing.

// ─── ENSURE OFFSCREEN DOCUMENT ───────────────────────────────────────────────
async function ensureOffscreenDocument() {
  const url = chrome.runtime.getURL("main/ml_ofscreen/ml_offscreen.html");
  try {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [url],
    });
    if (existing.length > 0) return; // already running

    await chrome.offscreen.createDocument({
      url,
      reasons: ["DOM_SCRAPING"],
      justification: "Run NSFW + gore + weapons + OpenAI ML pipeline",
    });
    console.log("[ML_ROUTER] Offscreen document created");
  } catch (e) {
    // createDocument throws if one already exists — safe to ignore
    if (!e.message?.includes("already")) {
      console.warn("[ML_ROUTER] Offscreen error:", e.message);
    }
  }
}

// ─── ROUTE ML_ANALYZE TO OFFSCREEN PIPELINE ──────────────────────────────────
// Called by message_handler.js when content script sends ML_ANALYZE.
// Sends the dataUrl to the offscreen doc which runs all 4 tiers in order.
// The first tier that flags the image wins and its result is returned.
function routeMlAnalyze(dataUrl, sendResponse) {
  if (!dataUrl) {
    sendResponse({ blocked: false, error: "no dataUrl" });
    return;
  }

  // Ensure offscreen doc is alive before sending the message
  ensureOffscreenDocument().then(() => {
    chrome.runtime.sendMessage(
      { type: "ML_ANALYZE_OFFSCREEN", dataUrl },
      (result) => {
        if (chrome.runtime.lastError) {
          console.warn(
            "[ML_ROUTER] Offscreen message error:",
            chrome.runtime.lastError.message,
          );
          // Offscreen doc may have died — recreate it for next request
          ensureOffscreenDocument();
          sendResponse({ blocked: false, error: "offscreen_unavailable" });
          return;
        }
        sendResponse(result || { blocked: false });
      },
    );
  });
}
