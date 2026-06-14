"use strict";

// ─── URL RESULT CACHE ─────────────────────────────────────────────────────────
const CACHE_KEY = "phishingCache";
const SAFE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_SIZE = 500;

const _memCache = new Map();

function normaliseUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    return u.href.replace(/\/$/, "");
  } catch {
    return rawUrl;
  }
}

function getCached(rawUrl) {
  const url = normaliseUrl(rawUrl);
  const entry = _memCache.get(url);
  if (!entry) return null;
  if (entry.verdict === "safe") {
    if (Date.now() - entry.timestamp > SAFE_TTL_MS) {
      _memCache.delete(url);
      return null;
    }
  }
  return entry.verdict;
}

function setCached(rawUrl, verdict) {
  const url = normaliseUrl(rawUrl);
  if (_memCache.size >= MAX_CACHE_SIZE) {
    let oldestKey = null;
    let oldestTime = Infinity;
    for (const [k, v] of _memCache.entries()) {
      if (v.verdict === "safe" && v.timestamp < oldestTime) {
        oldestTime = v.timestamp;
        oldestKey = k;
      }
    }
    if (oldestKey) _memCache.delete(oldestKey);
  }
  _memCache.set(url, { verdict, timestamp: Date.now() });
  if (verdict !== "safe") {
    chrome.storage.local.get([CACHE_KEY], (data) => {
      const stored = data[CACHE_KEY] || {};
      stored[url] = { verdict, timestamp: Date.now() };
      const entries = Object.entries(stored);
      if (entries.length > 200) {
        chrome.storage.local.set({ [CACHE_KEY]: Object.fromEntries(entries.slice(-200)) });
      } else {
        chrome.storage.local.set({ [CACHE_KEY]: stored });
      }
    });
  }
}

async function warmCache() {
  return new Promise((resolve) => {
    chrome.storage.local.get([CACHE_KEY], (data) => {
      const stored = data[CACHE_KEY] || {};
      for (const [url, entry] of Object.entries(stored)) {
        if (!_memCache.has(url)) _memCache.set(url, entry);
      }
      console.log("[PHISHING_CACHE] Warmed", Object.keys(stored).length, "entries from storage");
      resolve();
    });
  });
}
