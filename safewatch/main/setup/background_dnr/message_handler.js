"use strict";

// ─── SAVE BLOCK TO LOG ────────────────────────────────────────────────────────
async function saveBlock(entry) {
  const data = await chrome.storage.local.get(["blocks"]);
  const blocks = data.blocks || [];
  blocks.unshift({ ...entry, id: Date.now() });
  if (blocks.length > 500) blocks.splice(500); // keep last 500 only
  await chrome.storage.local.set({ blocks });

  // update badge with today's block count
  const today = new Date().toDateString();
  const todayCount = blocks.filter(
    (b) => new Date(b.timestamp).toDateString() === today,
  ).length;
  chrome.action.setBadgeText({ text: String(todayCount) });
  chrome.action.setBadgeBackgroundColor({ color: "#ef4444" });
}

// ─── CENTRAL MESSAGE HANDLER ──────────────────────────────────────────────────
// All messages from content_script.js and popup.html arrive here.
// Each message type is routed to the correct function in the other files.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // ── BLOCK_VIDEO ─────────────────────────────────────────────────────────────
  if (msg.type === "BLOCK_VIDEO") {
    (async () => {
      if (msg.videoId) {
        await blockVideoId(msg.videoId);
        await blockThumbnail(msg.videoId);
      }
      await saveBlock({
        title: msg.title || "Unknown",
        category: msg.category || "unknown",
        score: msg.score || 0,
        method: msg.method || "keyword",
        videoId: msg.videoId || null,
        url: msg.url || "",
        timestamp: Date.now(),
      });
      sendResponse({ success: true });
    })();
    return true;
  }

  // ── ML_ANALYZE ──────────────────────────────────────────────────────────────
  if (msg.type === "ML_ANALYZE") {
    routeMlAnalyze(msg.dataUrl, sendResponse);
    return true;
  }

  // ── BLOCK_DOMAIN ────────────────────────────────────────────────────────────
  if (msg.type === "BLOCK_DOMAIN") {
    if (msg.domain?.includes("pinterest.com")) {
      console.log("[BLOCK_DOMAIN] Skipping Pinterest domain block");
      sendResponse({ success: false });
      return true;
    }
    blockDomain(msg.domain).then(() => sendResponse({ success: true }));
    return true;
  }

  // ── ADD_DYNAMIC_DOMAIN ───────────────────────────────────────────────────────
  if (msg.type === "ADD_DYNAMIC_DOMAIN") {
    if (msg.domain?.includes("pinterest.com")) {
      console.log("[ADD_DYNAMIC_DOMAIN] Skipping Pinterest dynamic block");
      sendResponse({ success: false });
      return true;
    }
    blockDomain(msg.domain).then(() => sendResponse({ success: true }));
    return true;
  }

  // ── ADD_DYNAMIC_IP ───────────────────────────────────────────────────────────
  if (msg.type === "ADD_DYNAMIC_IP") {
    blockIp(msg.ip).then(() => sendResponse({ success: true }));
    return true;
  }

  // ── UNBLOCK_VIDEO ────────────────────────────────────────────────────────────
  if (msg.type === "UNBLOCK_VIDEO") {
    unblockVideoId(msg.videoId).then(() => sendResponse({ success: true }));
    return true;
  }

  // ── BLOCK_NETFLIX ────────────────────────────────────────────────────────────
  if (msg.type === "BLOCK_NETFLIX") {
    (async () => {
      if (msg.contentId) {
        await blockNetflixContent(msg.contentId, msg.title);
      }
      await saveBlock({
        title: msg.title || "Unknown Netflix Content",
        category: msg.category || "unknown",
        score: msg.score || 0,
        method: msg.method || "keyword",
        contentId: msg.contentId || null,
        platform: "netflix",
        url: msg.url || "",
        timestamp: Date.now(),
      });
      sendResponse({ success: true });
    })();
    return true;
  }

  // ── UNBLOCK_NETFLIX ──────────────────────────────────────────────────────────
  if (msg.type === "UNBLOCK_NETFLIX") {
    unblockNetflixContent(msg.contentId).then(() =>
      sendResponse({ success: true }),
    );
    return true;
  }

  // ── GET_BLOCKS ───────────────────────────────────────────────────────────────
  if (msg.type === "GET_BLOCKS") {
    chrome.storage.local.get(["blocks"], (d) =>
      sendResponse({ blocks: d.blocks || [] }),
    );
    return true;
  }

  // ── GET_DNS_RULES ────────────────────────────────────────────────────────────
  if (msg.type === "GET_DNS_RULES") {
    chrome.declarativeNetRequest.getDynamicRules((rules) =>
      sendResponse({ rules, count: rules.length }),
    );
    return true;
  }

  // ── GET_STATS ────────────────────────────────────────────────────────────────
  if (msg.type === "GET_STATS") {
    chrome.declarativeNetRequest.getDynamicRules((rules) => {
      chrome.storage.local.get(["blocks"], (d) => {
        const blocks = d.blocks || [];
        const today = new Date().toDateString();
        sendResponse({
          ruleCount: rules.length,
          totalBlocked: blocks.length,
          todayBlocked: blocks.filter(
            (b) => new Date(b.timestamp).toDateString() === today,
          ).length,
          domainCount: blockedDomains.size,
          videoCount: blockedVideoIds.size,
        });
      });
    });
    return true;
  }

  // ── REFRESH_BLOCKS ───────────────────────────────────────────────────────────
  if (msg.type === "REFRESH_BLOCKS") {
    registerAllBlocks().then(() => sendResponse({ success: true }));
    return true;
  }

  // ── CHECK_PHISHING ────────────────────────────────────────────────────────────
  if (msg.type === "CHECK_PHISHING") {
    routePhishingCheck(msg.url, sender.tab?.id, sendResponse);
    return true;
  }

  // ── CLEAR_BLOCKS ─────────────────────────────────────────────────────────────
  if (msg.type === "CLEAR_BLOCKS") {
    chrome.declarativeNetRequest.getDynamicRules((rules) => {
      const dynIds = rules.filter((r) => r.id >= 200).map((r) => r.id);
      if (dynIds.length > 0) {
        chrome.declarativeNetRequest.updateDynamicRules({
          removeRuleIds: dynIds,
        });
      }
    });
    blockedVideoIds.clear();
    chrome.storage.local.set({ blocks: [] });
    chrome.action.setBadgeText({ text: "" });
    sendResponse({ success: true });
    return true;
  }
});
