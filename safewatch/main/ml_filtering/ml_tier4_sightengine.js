// ─────────────────────────────────────────────────────────────────────────────
// SafeWatch — Tier 4: Sightengine Hate Symbols & Racism Detection
// Loaded inside ml_offscreen.html
//
// WHAT IT DOES:
//   Sends a thumbnail to the Sightengine content moderation API.
//   Uses the 'hate-symbols' model which detects:
//     - Nazi swastikas and SS symbols
//     - KKK imagery and white supremacy symbols
//     - Hate group logos and insignia
//     - Racist caricatures and imagery
//     - Other documented hate symbols
//
//   Sightengine is the ONLY practical option for visual hate/racism detection.
//   Free tier: 500 operations/month (plenty for personal use).
//   Paid: $29/month for 50,000 operations.
//
// SETUP (one time):
//   Sign up free at https://sightengine.com — get api_user + api_secret.
//   Set them in SafeWatch settings popup → stored in chrome.storage.local
//   under keys 'sightengineUser' and 'sightengineSecret'.
//   Without credentials, Tier 4 is silently skipped (fail-open).
//
// MESSAGE TYPE: 'SIGHTENGINE_ANALYZE_OFFSCREEN'
//   Input:  { type, dataUrl }
//   Output: { blocked, category, score, label } or { blocked: false }
//
// DOES NOT TOUCH any other file.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

// Sightengine score threshold for hate-symbols
// 0.0 = definitely not a hate symbol, 1.0 = definitely is
// 0.55 is the recommended starting point — lower = stricter (more false positives)
const SIGHTENGINE_HATE_THRESHOLD = 0.55;

// Additional Sightengine models we also request in the same API call
// (no extra cost — Sightengine charges per request, not per model)
const SIGHTENGINE_MODELS = [
  'hate-symbols',    // swastikas, KKK, white supremacy, racist imagery
  'gore',            // blood, wounds, dead bodies — complements OpenAI Tier 3
  'violence',        // physical violence in images
  'weapons',         // guns, rifles, knives visible in scene
].join(',');

// Sightengine response field → SafeWatch category map
const SIGHTENGINE_FIELD_MAP = [
  // field path in response           threshold   SafeWatch category
  { path: ['hate_symbols', 'prob'],   threshold: SIGHTENGINE_HATE_THRESHOLD, category: 'sensitive', label: 'hate-symbols'  },
  { path: ['gore',         'prob'],   threshold: 0.60,                       category: 'violence',  label: 'gore'          },
  { path: ['violence',     'prob'],   threshold: 0.65,                       category: 'violence',  label: 'violence'      },
  { path: ['weapon',       'prob'],   threshold: 0.65,                       category: 'weapons',   label: 'weapon'        },
];

// Helper: safely read nested object path
function getPath(obj, path) {
  return path.reduce((acc, key) => (acc != null ? acc[key] : undefined), obj);
}

// API credential cache
let _cachedSEUser   = null;
let _cachedSESecret = null;

async function getSightengineCredentials() {
  if (_cachedSEUser && _cachedSESecret) return { user: _cachedSEUser, secret: _cachedSESecret };
  const data = await chrome.storage.local.get(['sightengineUser', 'sightengineSecret']);
  _cachedSEUser   = data.sightengineUser   || null;
  _cachedSESecret = data.sightengineSecret || null;
  return { user: _cachedSEUser, secret: _cachedSESecret };
}

// Invalidate cache when credentials change in storage
chrome.storage.onChanged.addListener(changes => {
  if (changes.sightengineUser)   _cachedSEUser   = changes.sightengineUser.newValue   || null;
  if (changes.sightengineSecret) _cachedSESecret = changes.sightengineSecret.newValue || null;
});

// ── Message Handler ───────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== 'SIGHTENGINE_ANALYZE_OFFSCREEN') return false;

  (async () => {
    try {
      const { user, secret } = await getSightengineCredentials();
      if (!user || !secret) {
        sendResponse({ blocked: false, skipped: true, reason: 'no_credentials' });
        return;
      }

      // Sightengine accepts multipart form with the image file
      // We convert the base64 dataUrl back to a Blob for the form upload
      const base64Data  = msg.dataUrl.split(',')[1];
      const mimeType    = msg.dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
      const byteChars   = atob(base64Data);
      const byteArray   = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteArray[i] = byteChars.charCodeAt(i);
      const imageBlob   = new Blob([byteArray], { type: mimeType });

      const formData = new FormData();
      formData.append('media',      imageBlob, 'thumb.jpg');
      formData.append('models',     SIGHTENGINE_MODELS);
      formData.append('api_user',   user);
      formData.append('api_secret', secret);

      const response = await fetch('https://api.sightengine.com/1.0/check.json', {
        method: 'POST',
        body:   formData
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => response.status);
        console.warn('[SafeWatch Tier4] Sightengine API error:', response.status, errText);
        sendResponse({ blocked: false, error: `api_${response.status}` });
        return;
      }

      const data = await response.json();

      if (data.status !== 'success') {
        console.warn('[SafeWatch Tier4] Sightengine non-success:', data);
        sendResponse({ blocked: false, error: data.error?.message || 'api_error' });
        return;
      }

      // Walk each field mapping and find the highest-scoring hit above threshold
      let topHit = null;

      for (const field of SIGHTENGINE_FIELD_MAP) {
        const score = getPath(data, field.path);
        if (typeof score === 'number' && score >= field.threshold) {
          if (!topHit || score > topHit.score) {
            topHit = { ...field, score };
          }
        }
      }

      if (topHit) {
        sendResponse({
          blocked:  true,
          category: topHit.category,
          score:    topHit.score,
          label:    topHit.label,
          tier:     4
        });
      } else {
        sendResponse({ blocked: false, tier: 4 });
      }

    } catch (e) {
      console.warn('[SafeWatch Tier4] Sightengine fetch error:', e.message);
      sendResponse({ blocked: false, error: e.message });
    }
  })();

  return true; // async sendResponse
});
