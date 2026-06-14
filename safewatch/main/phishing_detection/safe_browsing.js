"use strict";

// ─── GOOGLE SAFE BROWSING API v4 ─────────────────────────────────────────────
// Replace the value below with your real API key from Google Cloud Console.
// Steps: console.cloud.google.com → Enable "Safe Browsing API" → Credentials → Create API Key

const SAFE_BROWSING_API_KEY = "YOUR_GOOGLE_SAFE_BROWSING_API_KEY_HERE";

const SAFE_BROWSING_ENDPOINT =
  `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${SAFE_BROWSING_API_KEY}`;

const THREAT_TYPES = [
  "MALWARE",
  "SOCIAL_ENGINEERING",
  "UNWANTED_SOFTWARE",
  "POTENTIALLY_HARMFUL_APPLICATION",
];

async function checkWithSafeBrowsing(url) {
  if (!SAFE_BROWSING_API_KEY || SAFE_BROWSING_API_KEY === "YOUR_GOOGLE_SAFE_BROWSING_API_KEY_HERE") {
    console.warn("[SAFE_BROWSING] API key not configured — skipping API check");
    return { flagged: false, threatType: null, error: "api_key_missing" };
  }

  const requestBody = {
    client: { clientId: "safewatch-extension", clientVersion: "1.0.0" },
    threatInfo: {
      threatTypes: THREAT_TYPES,
      platformTypes: ["ANY_PLATFORM"],
      threatEntryTypes: ["URL"],
      threatEntries: [{ url }],
    },
  };

  try {
    const response = await fetch(SAFE_BROWSING_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      console.warn(`[SAFE_BROWSING] API returned HTTP ${response.status}`);
      return { flagged: false, threatType: null, error: `http_${response.status}` };
    }

    const data = await response.json();

    if (data.matches && data.matches.length > 0) {
      const threat = data.matches[0].threatType;
      console.log(`[SAFE_BROWSING] ⚠ Threat detected: ${threat} → ${url}`);
      return { flagged: true, threatType: threat, error: null };
    }

    return { flagged: false, threatType: null, error: null };

  } catch (err) {
    console.warn("[SAFE_BROWSING] Network error:", err.message);
    return { flagged: false, threatType: null, error: "network_error" };
  }
}

function threatTypeLabel(threatType) {
  const map = {
    MALWARE: "Malware",
    SOCIAL_ENGINEERING: "Phishing / Deceptive Site",
    UNWANTED_SOFTWARE: "Unwanted Software",
    POTENTIALLY_HARMFUL_APPLICATION: "Harmful Application",
  };
  return map[threatType] || "Suspicious Site";
}
