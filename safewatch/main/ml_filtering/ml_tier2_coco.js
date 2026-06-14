// ─────────────────────────────────────────────────────────────────────────────
// SafeWatch — Tier 2: COCO-SSD Weapon & Violence Object Detection
// Loaded inside ml_offscreen.html alongside tf.min.js and coco-ssd
//
// WHAT IT DOES:
//   Runs COCO-SSD object detection on a thumbnail image.
//   COCO-SSD detects 80 classes. We filter for classes that indicate
//   weapons, military content, or dangerous objects.
//
// MESSAGE TYPE: 'COCO_ANALYZE_OFFSCREEN'
//   Input:  { type, dataUrl }
//   Output: { blocked, category, score, label } or { blocked: false }
//
// DOES NOT TOUCH any other file. background.js routes 'ML_ANALYZE_TIER2'
// here; content_script.js is not modified.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

// COCO-SSD classes that SafeWatch treats as dangerous
// Full COCO-80 list: https://github.com/nightrome/cocostuff/blob/master/labels.md
const COCO_DANGEROUS_CLASSES = {
  // Weapons
  'knife':          { category: 'weapons', score: 0.88 },

  // Sports that look like weapons (false-positive guard: only block at high confidence)
  'baseball bat':   { category: 'weapons', score: 0.80 },
  'scissors':       { category: 'weapons', score: 0.75 },

  // Vehicles associated with military/war
  'airplane':       { category: 'violence', score: 0.55 },  // low threshold — needs context
  'truck':          { category: 'violence', score: 0.40 },  // very low — only triggers if combined

  // Fire / explosion indicator
  'fire hydrant':   { category: 'fire',     score: 0.50 },  // placeholder; real fire = no COCO class
};

// COCO classes that require TWO hits to block (ambiguous alone)
const COCO_COMBO_CLASSES = ['airplane', 'truck', 'fire hydrant'];

// Minimum confidence COCO-SSD must return for us to trust the detection
const COCO_MIN_CONFIDENCE = 0.55;

let cocoModel = null;
let cocoLoadPromise = null;

async function ensureCocoModel() {
  if (cocoModel) return cocoModel;
  if (cocoLoadPromise) return cocoLoadPromise;

  cocoLoadPromise = (async () => {
    try {
      // cocoSsd is loaded via <script src="..."> in ml_offscreen.html
      // It uses the globally available tf (already loaded by tf.min.js)
      cocoModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      console.log('[SafeWatch Tier2] COCO-SSD loaded (lite_mobilenet_v2)');
      return cocoModel;
    } catch (e) {
      console.error('[SafeWatch Tier2] COCO-SSD load failed:', e.message);
      cocoLoadPromise = null;
      return null;
    }
  })();

  return cocoLoadPromise;
}

// Pre-warm COCO model on offscreen doc startup
ensureCocoModel();

// ── Message Handler ───────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== 'COCO_ANALYZE_OFFSCREEN') return false;

  (async () => {
    try {
      const m = await ensureCocoModel();
      if (!m) {
        sendResponse({ blocked: false, error: 'COCO model not ready' });
        return;
      }

      // Decode base64 dataUrl into an Image element
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error('image decode failed'));
        img.src = msg.dataUrl;
      });

      // Run detection — returns array of { bbox, class, score }
      const detections = await m.detect(img);

      // Filter to only high-confidence detections in our dangerous class list
      const hits = detections.filter(d =>
        d.score >= COCO_MIN_CONFIDENCE &&
        COCO_DANGEROUS_CLASSES[d.class] !== undefined
      );

      if (hits.length === 0) {
        sendResponse({ blocked: false });
        return;
      }

      // Handle combo-only classes: need at least 2 dangerous detections
      const strongHits = hits.filter(h => !COCO_COMBO_CLASSES.includes(h.class));
      const comboHits  = hits.filter(h =>  COCO_COMBO_CLASSES.includes(h.class));

      let blockHit = null;

      if (strongHits.length > 0) {
        // Single strong hit is enough
        blockHit = strongHits.sort((a, b) => b.score - a.score)[0];
      } else if (comboHits.length >= 2) {
        // Need two ambiguous hits to block
        blockHit = comboHits.sort((a, b) => b.score - a.score)[0];
      }

      if (blockHit) {
        const meta = COCO_DANGEROUS_CLASSES[blockHit.class];
        sendResponse({
          blocked:  true,
          category: meta.category,
          score:    blockHit.score,
          label:    blockHit.class,
          tier:     2
        });
      } else {
        sendResponse({ blocked: false, detections: hits.map(h => h.class) });
      }

    } catch (e) {
      console.warn('[SafeWatch Tier2] COCO error:', e.message);
      sendResponse({ blocked: false, error: e.message });
    }
  })();

  return true; // async sendResponse
});
