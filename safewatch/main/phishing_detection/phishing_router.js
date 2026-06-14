"use strict";

// ─── PHISHING ROUTER ──────────────────────────────────────────────────────────

// Trusted base domains — any subdomain is also allowed.
// e.g. "google.com" covers colab.research.google.com, mail.google.com, etc.
const ALWAYS_ALLOW_BASE_DOMAINS = [
  "google.com", "youtube.com", "github.com",
  "wikipedia.org", "stackoverflow.com", "mozilla.org",
  "microsoft.com", "apple.com", "amazon.com",
  "paypal.com", "facebook.com", "instagram.com",
  "twitter.com", "x.com", "linkedin.com",
  "netflix.com", "twitch.tv", "reddit.com",
  "discord.com", "whatsapp.com", "tiktok.com",
  "pinterest.com", "office.com", "live.com",
  "outlook.com", "yahoo.com", "cloudflare.com",
  "amazonaws.com", "gitlab.com", "notion.so",
  "figma.com", "canva.com", "zoom.us",
  "slack.com", "dropbox.com",
];

function isWhitelisted(hostname) {
  return ALWAYS_ALLOW_BASE_DOMAINS.some(
    (base) => hostname === base || hostname.endsWith("." + base)
  );
}

// ─── GAMBLING PAGE CONTENT SCANNER ───────────────────────────────────────────
// Last-resort pass: fires only when URL heuristics + Safe Browsing both pass.
// Scans visible page text for gambling signals using a weighted keyword score.
// Threshold of 6 prevents false positives on sports news mentioning odds/betting.
const GAMBLING_CONTENT_KEYWORDS = [
  // Weight 3 — unambiguous gambling UI / regulatory text
  { w: "responsible gambling",  score: 3 },
  { w: "begambleaware",         score: 3 },
  { w: "gambleaware",           score: 3 },
  { w: "18+ only",              score: 3 },
  { w: "play for real money",   score: 3 },
  { w: "win real money",        score: 3 },
  { w: "free spins",            score: 3 },
  { w: "welcome bonus",         score: 3 },
  { w: "deposit bonus",         score: 3 },
  { w: "cash out",              score: 3 },
  { w: "live dealer",           score: 3 },
  { w: "in-play betting",       score: 3 },
  { w: "sports betting",        score: 3 },
  { w: "online casino",         score: 3 },
  { w: "place your bet",        score: 3 },
  { w: "bet now",               score: 3 },
  // Weight 2 — strong gambling terminology
  { w: "sportsbook",            score: 2 },
  { w: "bookmaker",             score: 2 },
  { w: "accumulator",           score: 2 },
  { w: "each way",              score: 2 },
  { w: "casino",                score: 2 },
  { w: "gambling",              score: 2 },
  { w: "blackjack",             score: 2 },
  { w: "roulette",              score: 2 },
  { w: "baccarat",              score: 2 },
  { w: "poker",                 score: 2 },
  { w: "jackpot",               score: 2 },
  { w: "slot machine",          score: 2 },
  { w: "wager",                 score: 2 },
  { w: "odds",                  score: 2 },
  // Weight 1 — ambiguous, only count when combined with others
  { w: "betting",               score: 1 },
  { w: "bet",                   score: 1 },
  { w: "gamble",                score: 1 },
  { w: "slots",                 score: 1 },
  { w: "lottery",               score: 1 },
  { w: "bingo",                 score: 1 },
];
const GAMBLING_CONTENT_THRESHOLD = 6;

function scorePageForGambling(pageText) {
  const t = pageText.toLowerCase();
  let total = 0;
  const hits = [];
  for (const { w, score } of GAMBLING_CONTENT_KEYWORDS) {
    if (t.includes(w)) {
      total += score;
      hits.push(w);
      if (total >= GAMBLING_CONTENT_THRESHOLD) break;
    }
  }
  return { total, hits };
}

async function scanPageForGambling(tabId) {
  if (!tabId) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            const tag = node.parentElement?.tagName?.toLowerCase();
            return (tag === "script" || tag === "style" || tag === "noscript")
              ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
          }
        });
        let text = "";
        let node;
        while ((node = walker.nextNode())) {
          text += " " + node.textContent;
          if (text.length > 50000) break;
        }
        return text;
      },
    });
    return results?.[0]?.result || null;
  } catch (e) {
    console.warn("[PHISHING_ROUTER] Content scan failed:", e.message);
    return null;
  }
}

function resolveCategory(heurResult, apiResult) {
  if (apiResult?.flagged) {
    if (apiResult.threatType === "MALWARE") return "malware";
    if (apiResult.threatType === "SOCIAL_ENGINEERING") return "phishing";
    if (apiResult.threatType === "UNWANTED_SOFTWARE") return "scam";
    return "phishing";
  }
  return heurResult?.confidence === "high" ? "phishing" : "scam";
}

async function routePhishingCheck(url, tabId, sendResponse) {
  // Only check http/https
  if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) {
    sendResponse({ blocked: false });
    return;
  }

  // Whitelist check
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    sendResponse({ blocked: false });
    return;
  }

  // Unicode homograph check runs BEFORE whitelist — "раypal.com" looks like
  // "paypal.com" to the whitelist but contains Cyrillic chars
  if (/(?:^|\.)xn--/i.test(hostname)) {
    setCached(url, "phishing");
    await saveBlock({ title: hostname, category: "phishing", score: 1.0, method: "heuristic", url, timestamp: Date.now(), reason: "Domain uses lookalike Unicode characters (homograph attack)" });
    _sendPhishingBlockMessage(tabId, url, "phishing", "heuristic", "Domain uses lookalike Unicode characters (homograph attack)", "high");
    sendResponse({ blocked: true, verdict: "phishing", source: "heuristic", reason: "Domain uses lookalike Unicode characters (homograph attack)", confidence: "high" });
    return;
  }

  if (isWhitelisted(hostname)) {
    sendResponse({ blocked: false });
    return;
  }

  // Cache lookup
  const cached = getCached(url);
  if (cached) {
    const blocked = cached !== "safe";
    // Cache doesn't store confidence — treat cached blocks as high confidence
    // (they were already evaluated once and confirmed)
    // If the user already clicked proceed this session, never re-block
    if (blocked && _hasProceeded(tabId, url)) {
      sendResponse({ blocked: false, verdict: "safe", source: "proceeded" });
      return;
    }
    if (blocked) _sendPhishingBlockMessage(tabId, url, cached, "cache", "Blocked by SafeWatch (cached)", "high");
    sendResponse({ blocked, verdict: cached, source: "cache", confidence: "high" });
    return;
  }

  // Run heuristics + Safe Browsing API in parallel
  const [heurResult, apiResult] = await Promise.all([
    Promise.resolve(runHeuristics(url)),
    checkWithSafeBrowsing(url),
  ]);

  const blocked = heurResult.flagged || apiResult.flagged;

  if (blocked) {
    const category = resolveCategory(heurResult, apiResult);
    const source = apiResult.flagged ? "safe_browsing" : "heuristic";
    const reason = apiResult.flagged ? threatTypeLabel(apiResult.threatType) : heurResult.reason;

    setCached(url, category);

    await saveBlock({
      title: hostname,
      category,
      score: apiResult.flagged ? 1.0 : 0.75,
      method: source,
      url,
      timestamp: Date.now(),
      reason,
    });

    const confidence = apiResult.flagged ? "high" : (heurResult.confidence || "medium");
    _sendPhishingBlockMessage(tabId, url, category, source, reason, confidence);

    console.log(`[PHISHING_ROUTER] ⛔ Blocked [${category}] via ${source} (${confidence}): ${url} | reason: ${reason}`);
    sendResponse({ blocked: true, verdict: category, source, reason, confidence });
  } else {
    // Content scan — only runs when URL + API both passed clean
    const pageText = await scanPageForGambling(tabId);
    if (pageText) {
      const { total, hits } = scorePageForGambling(pageText);
      if (total >= GAMBLING_CONTENT_THRESHOLD) {
        const reason = `Page contains gambling content (matched: ${hits.slice(0, 4).join(", ")})`;
        setCached(url, "gambling");
        await saveBlock({ title: hostname, category: "gambling", score: Math.min(1.0, total / 10), method: "content_scan", url, timestamp: Date.now(), reason });
        _sendPhishingBlockMessage(tabId, url, "gambling", "content_scan", reason, "high");
        console.log(`[PHISHING_ROUTER] ⛔ Blocked [gambling] via content_scan: ${url} | score:${total} hits:${hits.join(", ")}`);
        sendResponse({ blocked: true, verdict: "gambling", source: "content_scan", reason, confidence: "high" });
        return;
      }
    }
    setCached(url, "safe");
    sendResponse({ blocked: false, verdict: "safe" });
  }
}

function _sendPhishingBlockMessage(tabId, url, category, source, reason, confidence = "high") {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, {
    type: "PHISHING_BLOCK",
    url,
    category,
    source,
    reason,
    confidence,
  }).catch(() => {});
}

async function initPhishingDetection() {
  await warmCache();
  console.log("[PHISHING_ROUTER] Phishing detection module initialised");
}

// ─── PROCEED / BYPASS HANDLER ─────────────────────────────────────────────────
// Tracks URLs the user has explicitly chosen to proceed through this session.
// Stored per tab so different tabs are isolated.
// Key: tabId, Value: Set of normalised URLs the user proceeded on.
const _proceededByTab = new Map();

function _markProceeded(tabId, url) {
  if (!_proceededByTab.has(tabId)) _proceededByTab.set(tabId, new Set());
  // Normalise: strip hash, trailing slash — same logic as url_cache.js
  let normalised = url;
  try {
    const u = new URL(url);
    u.hash = "";
    normalised = u.href.replace(/\/$/, "");
  } catch { /* keep raw */ }
  _proceededByTab.get(tabId).add(normalised);
  // Also mark as "safe" in the cache so routePhishingCheck skips it immediately
  setCached(normalised, "safe");
  console.log(`[PHISHING_ROUTER] ✅ Proceed granted for tab ${tabId}: ${normalised}`);
}

function _hasProceeded(tabId, url) {
  if (!_proceededByTab.has(tabId)) return false;
  let normalised = url;
  try {
    const u = new URL(url);
    u.hash = "";
    normalised = u.href.replace(/\/$/, "");
  } catch { /* keep raw */ }
  return _proceededByTab.get(tabId).has(normalised);
}

// Clean up when a tab is closed so memory doesn't grow forever
chrome.tabs.onRemoved.addListener((tabId) => {
  _proceededByTab.delete(tabId);
});

// Listen for PHISHING_PROCEED sent by the blockui proceed button
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== "PHISHING_PROCEED") return false;
  const tabId = sender.tab?.id;
  const url   = msg.url || sender.tab?.url;
  if (tabId && url) _markProceeded(tabId, url);
  return false; // no async response needed
});
