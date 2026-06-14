// ─────────────────────────────────────────────────────────────────────────────
// SafeWatch — Tier 3: OpenAI Moderation API (Violence / Gore / Blood / War)
// Loaded inside ml_offscreen.html
//
// WHAT IT DOES:
//   Sends a thumbnail image to OpenAI's free moderation endpoint.
//   The moderation model returns category scores for:
//     - violence            → fights, injuries, blood, weapons in use
//     - violence/graphic    → gore, severe injuries, dead bodies
//     - hate                → racism, discrimination, hate symbols in images
//     - harassment          → targeted abuse imagery
//     - self-harm           → self-injury depictions
//
//   This is the ONLY free option that detects blood/gore/war visually.
//   OpenAI moderation API is FREE (no cost per call).
//
// SETUP (one time):
//   The user sets their OpenAI API key via the popup settings panel.
//   It is stored in chrome.storage.local under key 'openaiKey'.
//   Without a key, Tier 3 is silently skipped (fail-open).
//
// MESSAGE TYPE: 'OPENAI_ANALYZE_OFFSCREEN'
//   Input:  { type, dataUrl }
//   Output: { blocked, category, score, label } or { blocked: false }
//
// DOES NOT TOUCH any other file.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

// Category thresholds — tune these to trade off false positives vs misses
// OpenAI returns scores 0.0–1.0 per category
const OPENAI_THRESHOLDS = {
  'violence':          0.70,   // general violence — fights, injuries
  'violence/graphic':  0.55,   // explicit gore, severe blood — lower threshold = stricter
  'hate':              0.65,   // racism, hate symbols, discrimination imagery
  'harassment':        0.75,
  'self-harm':         0.70,
  'self-harm/intent':  0.65,
};

// Map OpenAI categories → SafeWatch internal categories
const OPENAI_CATEGORY_MAP = {
  'violence':          'violence',
  'violence/graphic':  'violence',
  'hate':              'sensitive',   // racism/hate → sensitive filter
  'harassment':        'sensitive',
  'self-harm':         'sensitive',
  'self-harm/intent':  'sensitive',
};

// Cache the API key in memory so we don't hit storage on every call
let _cachedOpenAIKey = null;

async function getOpenAIKey() {
  if (_cachedOpenAIKey) return _cachedOpenAIKey;
  const data = await chrome.storage.local.get(['openaiKey']);
  _cachedOpenAIKey = data.openaiKey || null;
  return _cachedOpenAIKey;
}

// Invalidate cache if key changes in storage
chrome.storage.onChanged.addListener(changes => {
  if (changes.openaiKey) {
    _cachedOpenAIKey = changes.openaiKey.newValue || null;
  }
});

// ── Message Handler ───────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== 'OPENAI_ANALYZE_OFFSCREEN') return false;

  (async () => {
    try {
      const apiKey = await getOpenAIKey();
      if (!apiKey) {
        // No key configured — skip silently, do not block
        sendResponse({ blocked: false, skipped: true, reason: 'no_api_key' });
        return;
      }

      // OpenAI moderation endpoint accepts image_url with base64 data URLs
      const requestBody = {
        model: 'omni-moderation-latest',   // latest vision-capable moderation model
        input: [
          {
            type: 'image_url',
            image_url: {
              url: msg.dataUrl   // base64 data URL accepted directly
            }
          }
        ]
      };

      const response = await fetch('https://api.openai.com/v1/moderations', {
        method: 'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(requestBody)
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => response.status);
        console.warn('[SafeWatch Tier3] OpenAI API error:', response.status, errText);
        sendResponse({ blocked: false, error: `api_${response.status}` });
        return;
      }

      const data = await response.json();
      const result = data.results?.[0];

      if (!result) {
        sendResponse({ blocked: false, error: 'empty_response' });
        return;
      }

      // Check category scores against our thresholds
      const scores = result.category_scores || {};
      let topCategory = null;
      let topScore    = 0;

      for (const [cat, threshold] of Object.entries(OPENAI_THRESHOLDS)) {
        const score = scores[cat] ?? 0;
        if (score >= threshold && score > topScore) {
          topScore    = score;
          topCategory = cat;
        }
      }

      if (topCategory) {
        sendResponse({
          blocked:  true,
          category: OPENAI_CATEGORY_MAP[topCategory],
          score:    topScore,
          label:    topCategory,    // e.g. 'violence/graphic'
          tier:     3
        });
      } else {
        sendResponse({ blocked: false, tier: 3 });
      }

    } catch (e) {
      console.warn('[SafeWatch Tier3] OpenAI fetch error:', e.message);
      sendResponse({ blocked: false, error: e.message });
    }
  })();

  return true; // async sendResponse
});
