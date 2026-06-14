/**
 * ─────────────────────────────────────────────────────────────────────────────
 * TIER 4: OpenAI Moderation API
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * CHANGES:
 * 1. Circuit breaker prevents hammering failing API
 * 2. Retry logic for transient failures (timeouts, 503)
 * 3. API key validation on startup
 * 4. Detailed error reporting
 * 5. Graceful degradation if API is unavailable
 *
 * CRITICAL REQUIREMENT: Missing API key or API failure MUST NOT crash
 * the extension or block all content. It's an optional enhancement layer.
 *
 * WHAT IT DOES:
 *   Sends image to OpenAI moderation endpoint (vision-capable).
 *   Returns scores for: violence, gore, hate, harassment, self-harm
 *   This tier is OPTIONAL and can be safely skipped.
 *
 * SETUP: User configures API key in popup → stored in chrome.storage.local
 */

"use strict";

// ─────────────────────────────────────────────────────────────────────────────
// T4 CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

const OPENAI_CONFIG = {
  model: "omni-moderation-latest", // Latest vision-capable model
  endpoint: "https://api.openai.com/v1/moderations",
  timeout: 8000, // 8 second timeout per request
};

// Category thresholds — tune to trade off false positives vs misses
const OPENAI_THRESHOLDS = {
  violence: 0.7, // General violence (fights, weapons, injuries)
  "violence/graphic": 0.55, // Explicit gore, severe blood
  hate: 0.65, // Racism, hate symbols, discrimination imagery
  harassment: 0.75,
  "self-harm": 0.7,
  "self-harm/intent": 0.65,
};

// Map OpenAI categories → SafeWatch internal categories
const OPENAI_CATEGORY_MAP = {
  violence: "violence",
  "violence/graphic": "violence",
  hate: "sensitive",
  harassment: "sensitive",
  "self-harm": "sensitive",
  "self-harm/intent": "sensitive",
};

// ─────────────────────────────────────────────────────────────────────────────
// STATE MANAGEMENT
// ─────────────────────────────────────────────────────────────────────────────

let _cachedOpenAIKey = null;
const openaiBreaker = new CircuitBreaker({
  name: "OpenAI T4",
  failureThreshold: 3,
  timeout: 60000, // Back off 60s after 3 failures
});

/**
 * Get API key from storage (cached in memory).
 * GRACEFUL: If no key, returns null instead of throwing.
 */
async function getOpenAIKey() {
  if (_cachedOpenAIKey !== undefined) {
    return _cachedOpenAIKey;
  }

  try {
    const data = await chrome.storage.local.get(["openaiKey"]);
    _cachedOpenAIKey = data.openaiKey || null;
    return _cachedOpenAIKey;
  } catch (err) {
    console.warn("[T4] Failed to read API key from storage:", err.message);
    return null;
  }
}

/**
 * VALIDATE API KEY on extension startup.
 * This helps catch misconfigurations early instead of failing on first request.
 */
async function validateOpenAIKey() {
  const key = await getOpenAIKey();

  if (!key) {
    console.log("[T4] No API key configured. T4 will be skipped.");
    return { valid: false, reason: "no_key" };
  }

  // Quick format check (should start with "sk-")
  if (!key.startsWith("sk-") || key.length < 20) {
    console.warn("[T4] API key format looks wrong. May fail at runtime.");
    return { valid: false, reason: "invalid_format" };
  }

  console.log("[T4] API key format looks valid. Ready to use.");
  return { valid: true };
}

// Listen for storage changes (user updates API key)
chrome.storage.onChanged.addListener((changes) => {
  if (changes.openaiKey) {
    _cachedOpenAIKey = changes.openaiKey.newValue || null;
    console.log("[T4] API key updated in storage, cache invalidated");

    // Reset circuit breaker when key changes (might be new account)
    openaiBreaker.reset();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// MESSAGE HANDLER
// ─────────────────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== "OPENAI_ANALYZE_OFFSCREEN") return false;

  // Handle async analysis
  (async () => {
    try {
      const result = await analyzeWithOpenAI(msg.dataUrl);
      sendResponse(result);
    } catch (error) {
      // Catch-all for unexpected errors (should not happen given our guards)
      console.error("[T4] Unexpected error:", error);
      sendResponse({
        blocked: false,
        error: "unexpected_error",
        fallback: true,
      });
    }
  })();

  return true; // async sendResponse
});

// ─────────────────────────────────────────────────────────────────────────────
// MAIN ANALYSIS FUNCTION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Analyze image with OpenAI moderation API.
 *
 * FLOW:
 * 1. Check if API key is available
 * 2. Use circuit breaker to prevent hammering failed API
 * 3. Retry transient failures (timeouts, 503)
 * 4. Parse response and check category scores
 * 5. Return result or graceful fallback
 *
 * RETURN VALUE:
 *   - Blocked: { blocked: true, category, score, tier: 4, label }
 *   - Safe: { blocked: false, tier: 4 }
 *   - Error: { blocked: false, error, fallback: true }
 */
async function analyzeWithOpenAI(dataUrl) {
  // ── STEP 1: GET API KEY ──
  const apiKey = await getOpenAIKey();

  if (!apiKey) {
    // Missing API key is expected and OK
    console.log("[T4] No API key. Skipping T4 (this is normal).");
    return {
      blocked: false,
      skipped: true,
      reason: "no_api_key",
      fallback: true,
    };
  }

  // ── STEP 2: USE CIRCUIT BREAKER ──
  // If API is repeatedly failing, don't even try. Return fallback immediately.
  return await openaiBreaker.execute(
    async () => {
      // This happens inside the breaker
      return await analyzWithRetry(apiKey, dataUrl);
    },
    {
      // Fallback result if circuit is OPEN
      blocked: false,
      error: "circuit_open",
      reason: "API failing, backed off",
      fallback: true,
    },
  );
}

/**
 * Analyze with retry logic for transient failures.
 *
 * TRANSIENT = network timeouts, 429 (rate limit), 503 (service unavailable)
 * PERMANENT = 401 (bad key), 400 (bad request), 500 (server error)
 */
async function analyzWithRetry(apiKey, dataUrl) {
  const maxAttempts = 2; // Try once, then retry if transient
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await callOpenAIAPI(apiKey, dataUrl);
      return result;
    } catch (error) {
      lastError = error;

      // Check if error is transient
      const isTransient =
        error.code === "TIMEOUT" ||
        error.code === "NETWORK_ERROR" ||
        error.status === 429 ||
        error.status === 503;

      if (attempt === maxAttempts || !isTransient) {
        // Last attempt or permanent error — give up
        console.warn(
          `[T4] Analysis failed (attempt ${attempt}/${maxAttempts}):`,
          error,
        );
        return {
          blocked: false,
          error: error.message || "api_error",
          fallback: true,
        };
      }

      // Transient error — wait before retry
      const delayMs = 1000 * attempt; // 1s, 2s, ...
      console.log(`[T4] Transient error, retrying in ${delayMs}ms...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  // Should not reach here
  return {
    blocked: false,
    error: lastError?.message || "unknown_error",
    fallback: true,
  };
}

/**
 * Call OpenAI moderation API with timeout.
 *
 * HANDLES:
 * - Network timeout
 * - Invalid API key (401)
 * - Rate limits (429)
 * - Server errors (5xx)
 */
async function callOpenAIAPI(apiKey, dataUrl) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENAI_CONFIG.timeout);

  try {
    console.log("[T4] Calling OpenAI moderation API...");

    const response = await fetch(OPENAI_CONFIG.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: OPENAI_CONFIG.model,
        input: [
          {
            type: "image_url",
            image_url: {
              url: dataUrl, // Base64 data URL
            },
          },
        ],
      }),
      signal: controller.signal,
    });

    // ── HANDLE HTTP ERRORS ──
    if (!response.ok) {
      const errText = await response
        .text()
        .catch(() => `HTTP ${response.status}`);

      const error = new Error(
        `OpenAI API error: ${response.status} ${errText}`,
      );
      error.status = response.status;

      // Classify error
      if (response.status === 401 || response.status === 403) {
        error.code = "AUTH_FAILED";
        console.error("[T4] Invalid API key (401/403)");
      } else if (response.status === 429) {
        error.code = "RATE_LIMIT";
        console.warn("[T4] Rate limited (429)");
      } else if (response.status >= 500) {
        error.code = "SERVER_ERROR";
        console.warn("[T4] Server error (5xx)");
      }

      throw error;
    }

    // ── PARSE RESPONSE ──
    const data = await response.json();
    const result = data.results?.[0];

    if (!result) {
      throw new Error("Empty response from OpenAI");
    }

    console.log("[T4] OpenAI response:", result);

    // ── CHECK SCORES AGAINST THRESHOLDS ──
    const scores = result.category_scores || {};
    let topCategory = null;
    let topScore = 0;

    for (const [cat, threshold] of Object.entries(OPENAI_THRESHOLDS)) {
      const score = scores[cat] ?? 0;
      if (score >= threshold && score > topScore) {
        topScore = score;
        topCategory = cat;
      }
    }

    if (topCategory) {
      console.log(
        `[T4] 🔴 BLOCKED: ${topCategory} (score: ${topScore.toFixed(2)})`,
      );
      return {
        blocked: true,
        category: OPENAI_CATEGORY_MAP[topCategory],
        score: topScore,
        label: topCategory,
        tier: 4,
      };
    }

    console.log("[T4] ✅ Content passed all thresholds");
    return { blocked: false, tier: 4 };
  } catch (error) {
    // Network error or timeout
    if (error.name === "AbortError") {
      error.code = "TIMEOUT";
      console.warn("[T4] Request timeout");
    } else if (!navigator.onLine) {
      error.code = "NETWORK_ERROR";
      console.warn("[T4] No internet connection");
    } else if (error instanceof TypeError) {
      error.code = "NETWORK_ERROR";
      console.warn("[T4] Network error (likely CORS or DNS)");
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// STARTUP VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

// Check API key validity when extension loads
console.log("[T4] Offscreen document loaded, validating API configuration...");
validateOpenAIKey().then((result) => {
  console.log("[T4] Validation result:", result);
});
