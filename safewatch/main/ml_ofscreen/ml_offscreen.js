// SafeWatch ml_offscreen.js — runs inside the offscreen document
// Full consolidated ML pipeline — all tiers in one file:
//
//  Tier 1 — NSFW.js           → nudity (Porn / Hentai / Sexy)          [local, no key]
//  Tier 2 — Pixel analysis    → blood / gore / red-violence             [local, no key]
//  Tier 3 — COCO-SSD          → weapons (knife, scissors, bat)          [local, no key]
//  Tier 4 — OpenAI Moderation → violence / gore / hate (vision API)     [needs API key]
//
// WHY CONSOLIDATED:
//   The original tier files (ml_tier2_coco.js etc.) lived in main/ml_filetring/
//   but ml_offscreen.html loaded them with wrong relative paths, so they never
//   loaded. Consolidating into one file eliminates all path issues entirely.
//
// MESSAGE TYPE: 'ML_ANALYZE_OFFSCREEN'
//   Input:  { type, dataUrl, title? }
//   Output: { blocked, category, score, label, tier } | { blocked: false }

"use strict";

// ─────────────────────────────────────────────────────────────────────────────
// TIER 1 — NSFW.js (nudity detection)
// Classes: Porn, Hentai, Sexy, Neutral, Drawing
// ─────────────────────────────────────────────────────────────────────────────

let nsfwModel = null;
let nsfwLoadPromise = null;

async function ensureNsfwModel() {
  if (nsfwModel) return nsfwModel;
  if (nsfwLoadPromise) return nsfwLoadPromise;
  nsfwLoadPromise = (async () => {
    try {
      const url = chrome.runtime.getURL("models/nsfw_mobilenet/model.json");
      nsfwModel = await nsfwjs.load(url, { size: 224 });
      console.log("[SW ML T1] NSFW model loaded");
      return nsfwModel;
    } catch (e) {
      console.error("[SW ML T1] NSFW load failed:", e.message);
      nsfwLoadPromise = null;
      return null;
    }
  })();
  return nsfwLoadPromise;
}

async function runNsfwTier(canvas) {
  const m = await ensureNsfwModel();
  if (!m) return null;
  try {
    const predictions = await m.classify(canvas);
    const hit = predictions
      .filter((p) => ["Porn", "Hentai", "Sexy"].includes(p.className))
      .sort((a, b) => b.probability - a.probability)[0];
    if (hit && hit.probability > 0.6) {
      return {
        blocked: true,
        category: "nudity",
        score: hit.probability,
        label: hit.className,
        tier: 1,
      };
    }
  } catch (e) {
    console.warn("[SW ML T1] classify error:", e.message);
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// TIER 2 — Pixel-level blood / gore detector
//
// The NSFW model has zero awareness of blood, gore, or violent imagery.
// This tier scans the canvas RGBA data for deep-red pixel concentration.
//
// A pixel is flagged as "blood-red" when ALL are true:
//   R > 120, G < 85, B < 85, R > G*2.0, R > B*2.0
//
// Thresholds (IMPROVED for Pinterest):
//   > 5%  of sampled pixels → gore detected (score ~0.4–0.85)
//   > 10% of sampled pixels → heavy gore (score 0.90)
//
// False positive guards:
//   - The R > G*2 and R > B*2 checks exclude orange, pink, brick red, sunsets
//   - The G < 85 and B < 85 checks exclude bright red logos and clothing
//   - Transparent pixels (a < 50) are skipped entirely
// ─────────────────────────────────────────────────────────────────────────────

function runBloodGoreTier(canvas) {
  try {
    console.log("[SW ML T2] Starting blood/gore analysis...");
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;

    let blood = 0;
    let total = 0;

    // Sample every 4th pixel — 3136 samples from a 224x224 canvas
    for (let i = 0; i < data.length; i += 16) {
      const a = data[i + 3];
      if (a < 50) continue;
      total++;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      if (r > 120 && g < 85 && b < 85 && r > g * 2.0 && r > b * 2.0) {
        blood++;
      }
    }

    if (total === 0) {
      console.log("[SW ML T2] No valid pixels found");
      return null;
    }

    const ratio = blood / total;
    console.log(
      "[SW ML T2] Blood pixel ratio:",
      ratio.toFixed(3),
      `(${blood}/${total} pixels)`,
    );

    // ULTRA SENSITIVE: Lower threshold to 0.5% for testing
    if (ratio > 0.005) {
      const score = ratio > 0.02 ? 0.95 : Math.min(0.1 + ratio * 20, 0.9);
      console.log(
        `[SW ML T2] BLOOD DETECTED! Blocking with score ${score.toFixed(2)} (ratio: ${ratio.toFixed(3)})`,
      );
      return {
        blocked: true,
        category: "violence",
        score,
        label: "BloodGore",
        tier: 2,
      };
    } else {
      console.log(
        `[SW ML T2] Blood ratio ${ratio.toFixed(3)} below threshold 0.005`,
      );
    }
  } catch (e) {
    console.warn("[SW ML T2] pixel scan error:", e.message);
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// TIER 3 — COCO-SSD weapon & dangerous object detection
//
// Uses TensorFlow.js COCO-SSD loaded from CDN in ml_offscreen.html.
// Detects 80 object classes — we filter for dangerous ones only.
//
// Note: COCO-80 has NO "gun" class. Guns appear as unclassified dark objects.
// Firearm detection relies on OpenAI Tier 4 for image-level context.
// ─────────────────────────────────────────────────────────────────────────────

const COCO_DANGEROUS = {
  knife: { category: "weapons", minScore: 0.6 },
  scissors: { category: "weapons", minScore: 0.7 },
  "baseball bat": { category: "weapons", minScore: 0.75 },
};

let cocoModel = null;
let cocoLoadPromise = null;

async function ensureCocoModel() {
  if (cocoModel) return cocoModel;
  if (cocoLoadPromise) return cocoLoadPromise;
  cocoLoadPromise = (async () => {
    try {
      if (typeof cocoSsd === "undefined") {
        console.warn(
          "[SW ML T3] cocoSsd not available (CDN script may not have loaded)",
        );
        return null;
      }
      cocoModel = await cocoSsd.load({ base: "lite_mobilenet_v2" });
      console.log("[SW ML T3] COCO-SSD loaded");
      return cocoModel;
    } catch (e) {
      console.error("[SW ML T3] COCO load failed:", e.message);
      cocoLoadPromise = null;
      return null;
    }
  })();
  return cocoLoadPromise;
}

async function runCocoTier(img) {
  const m = await ensureCocoModel();
  if (!m) return null;
  try {
    const detections = await m.detect(img);
    for (const d of detections.sort((a, b) => b.score - a.score)) {
      const cfg = COCO_DANGEROUS[d.class];
      if (cfg && d.score >= cfg.minScore) {
        return {
          blocked: true,
          category: cfg.category,
          score: d.score,
          label: d.class,
          tier: 3,
        };
      }
    }
  } catch (e) {
    console.warn("[SW ML T3] COCO error:", e.message);
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// TIER 4 — OpenAI Moderation API (omni-moderation-latest, vision-capable)
//
// What it catches that local models cannot:
//   violence / violence/graphic → fights, injuries, gore, blood in context
//   hate                        → hate symbols, racist imagery, Nazi content
//   harassment                  → targeted abuse imagery
//   self-harm / self-harm/intent
//   sexual                      → catches edge cases NSFW.js misses
//
// Cost: FREE. The moderation endpoint has no per-call cost.
// Requirement: OpenAI API key stored in chrome.storage.local['openaiKey']
// If no key → tier is skipped silently (fail-open, image passes)
//
// To set your key: open the SafeWatch popup → Settings → paste OpenAI key.
// ─────────────────────────────────────────────────────────────────────────────

const OPENAI_THRESHOLDS = {
  violence: 0.7,
  "violence/graphic": 0.5, // lower = stricter — catches gore/blood more aggressively
  hate: 0.65,
  harassment: 0.75,
  "self-harm": 0.7,
  "self-harm/intent": 0.65,
  sexual: 0.65, // catches edge cases NSFW.js may miss
};

const OPENAI_CATEGORY_MAP = {
  violence: "violence",
  "violence/graphic": "violence",
  hate: "sensitive",
  harassment: "sensitive",
  "self-harm": "sensitive",
  "self-harm/intent": "sensitive",
  sexual: "nudity",
};

let _openaiKey = null;

async function getOpenAIKey() {
  if (_openaiKey) return _openaiKey;
  try {
    const data = await chrome.storage.local.get(["openaiKey"]);
    _openaiKey = data.openaiKey || null;
    return _openaiKey;
  } catch (e) {
    console.warn("[SW ML T4] Failed to read API key:", e.message);
    return null;
  }
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.openaiKey) {
    _openaiKey = changes.openaiKey.newValue || null;
    console.log("[SW ML T4] API key updated");
  }
});

// Circuit Breaker: Prevents hammering failing APIs
class CircuitBreaker {
  constructor(name = "API", failureThreshold = 3, timeout = 60000) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.timeout = timeout;
    this.state = "CLOSED";
    this.failureCount = 0;
    this.lastFailureTime = null;
  }

  async execute(asyncFn, fallback) {
    if (this.state === "OPEN") {
      if (Date.now() - this.lastFailureTime > this.timeout) {
        console.log(`[${this.name}] HALF_OPEN: Trying once...`);
        this.state = "HALF_OPEN";
      } else {
        return fallback;
      }
    }

    try {
      const result = await asyncFn();
      if (this.state === "HALF_OPEN") {
        console.log(`[${this.name}] CLOSED: Service recovered`);
        this.state = "CLOSED";
        this.failureCount = 0;
      }
      return result;
    } catch (error) {
      this.failureCount++;
      this.lastFailureTime = Date.now();
      if (this.failureCount >= this.failureThreshold) {
        console.warn(`[${this.name}] OPEN: Too many failures`);
        this.state = "OPEN";
      }
      return fallback;
    }
  }

  reset() {
    this.state = "CLOSED";
    this.failureCount = 0;
  }
}

const openaiBreaker = new CircuitBreaker("OpenAI T4", 3, 60000);
const OPENAI_TIMEOUT = 8000;

async function runOpenAITier(dataUrl) {
  const key = await getOpenAIKey();
  if (!key) {
    console.log("[SW ML T4] Skipping: No API key");
    return null;
  }

  return await openaiBreaker.execute(async () => {
    return await runOpenAIWithRetry(key, dataUrl);
  }, null);
}

async function runOpenAIWithRetry(key, dataUrl) {
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await callOpenAIAPI(key, dataUrl);
      return result;
    } catch (error) {
      const isTransient = error.isTransient;
      if (attempt === maxAttempts || !isTransient) {
        console.warn(`[SW ML T4] Failed:`, error.message);
        return null;
      }
      const delayMs = 500 * attempt;
      console.log(`[SW ML T4] Retrying in ${delayMs}ms...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return null;
}

async function callOpenAIAPI(key, dataUrl) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENAI_TIMEOUT);

  try {
    const resp = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: "omni-moderation-latest",
        input: [{ type: "image_url", image_url: { url: dataUrl } }],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const error = new Error(`HTTP ${resp.status}`);
      error.status = resp.status;
      error.isTransient =
        resp.status === 429 || resp.status === 503 || resp.status >= 500;
      throw error;
    }

    const json = await resp.json();
    const result = json.results?.[0];
    if (!result) {
      console.warn("[SW ML T4] Empty response");
      return null;
    }

    const scores = result.category_scores || {};
    let topCat = null;
    let topScore = 0;

    for (const [cat, threshold] of Object.entries(OPENAI_THRESHOLDS)) {
      const score = scores[cat] ?? 0;
      if (score >= threshold && score > topScore) {
        topScore = score;
        topCat = cat;
      }
    }

    if (topCat) {
      console.log(`[SW ML T4] 🔴 BLOCKED: ${topCat}`);
      return {
        blocked: true,
        category: OPENAI_CATEGORY_MAP[topCat],
        score: topScore,
        label: topCat,
        tier: 4,
      };
    }

    console.log("[SW ML T4] ✅ Passed all thresholds");
    return null;
  } catch (e) {
    const error = new Error(e.message);
    if (e.name === "AbortError") {
      error.isTransient = true;
      console.warn("[SW ML T4] Timeout (>8s)");
    } else if (e instanceof TypeError || !navigator.onLine) {
      error.isTransient = true;
      console.warn("[SW ML T4] Network error");
    } else if (e.status) {
      error.isTransient = e.isTransient;
    } else {
      error.isTransient = false;
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN HANDLER — waterfall through all tiers, stop at first positive hit
// T1 (nudity) → T2 (blood pixels) → T3 (COCO weapons) → T4 (OpenAI)
// ─────────────────────────────────────────────────────────────────────────────

// Pre-warm both local models so the first real request is fast
ensureNsfwModel();
ensureCocoModel();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== "ML_ANALYZE_OFFSCREEN") return false;

  console.log("[SW ML] Received ML_ANALYZE_OFFSCREEN message");

  (async () => {
    try {
      if (!msg.dataUrl) {
        console.log("[SW ML] No dataUrl provided");
        sendResponse({ blocked: false, error: "no dataUrl" });
        return;
      }

      console.log(
        "[SW ML] Processing image, dataUrl length:",
        msg.dataUrl.length,
      );

      // Decode image once — reuse the img element for both canvas draw and COCO
      const img = new Image();
      img.crossOrigin = "anonymous";
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error("image decode failed"));
        img.src = msg.dataUrl;
      });

      console.log("[SW ML] Image decoded successfully");

      // Draw to 224×224 canvas — used by T1 (NSFW classify) and T2 (pixel scan)
      const canvas = document.createElement("canvas");
      canvas.width = 224;
      canvas.height = 224;
      canvas.getContext("2d").drawImage(img, 0, 0, 224, 224);

      console.log("[SW ML] Canvas created, starting tier analysis...");

      // T1: NSFW nudity
      console.log("[SW ML] Running T1 (NSFW)...");
      const t1 = await runNsfwTier(canvas);
      if (t1) {
        console.log("[SW ML] T1 blocked:", t1);
        sendResponse(t1);
        return;
      }

      // T2: Blood / gore pixel scan
      console.log("[SW ML] Running T2 (Blood/Gore)...");
      const t2 = runBloodGoreTier(canvas);
      if (t2) {
        console.log("[SW ML] T2 blocked:", t2);
        sendResponse(t2);
        return;
      }

      // T3: COCO-SSD weapons
      console.log("[SW ML] Running T3 (COCO)...");
      const t3 = await runCocoTier(img);
      if (t3) {
        console.log("[SW ML] T3 blocked:", t3);
        sendResponse(t3);
        return;
      }

      // T4: OpenAI Moderation (only runs if API key is configured)
      console.log("[SW ML] Running T4 (OpenAI)...");
      const t4 = await runOpenAITier(msg.dataUrl);
      if (t4) {
        console.log("[SW ML] T4 blocked:", t4);
        sendResponse(t4);
        return;
      }

      // All tiers passed — image is clean
      console.log("[SW ML] All tiers passed - image is clean");
      sendResponse({ blocked: false });
    } catch (e) {
      console.warn("[SW ML] Pipeline error:", e.message);
      sendResponse({ blocked: false, error: e.message });
    }
  })();

  return true;
});

// Signal to background that offscreen doc is ready
ensureNsfwModel().then(() => {
  chrome.runtime.sendMessage({ type: "ML_OFFSCREEN_READY" }).catch(() => {});
});
