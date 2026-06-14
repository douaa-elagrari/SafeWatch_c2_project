"use strict";

// ─── SHARED STATE ────────────────────────────────────────────────────────────
let ruleCounter = 200;
const blockedVideoIds = new Set();
const blockedDomains = new Set();

// ─── LOAD PERSISTED BLOCKED VIDEOS ───────────────────────────────────────────
async function loadBlockedVideos() {
  const data = await chrome.storage.local.get(["blockedVideos"]);
  const blockedVideos = data.blockedVideos || {};
  for (const [videoId] of Object.entries(blockedVideos)) {
    blockedVideoIds.add(videoId);
  }
  console.log("[CORE] Loaded blocked videos:", blockedVideoIds.size);
}

async function removePinterestDynamicRules() {
  try {
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    const pinterestRuleIds = rules
      .filter((rule) => rule.condition?.urlFilter?.includes("pinterest.com"))
      .map((rule) => rule.id);
    if (pinterestRuleIds.length) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: pinterestRuleIds,
      });
      console.log("[CORE] Removed Pinterest dynamic DNR rules:", pinterestRuleIds);
    }
  } catch (e) {
    console.warn("[CORE] Pinterest DNR cleanup failed:", e.message);
  }
}

async function removePinterestFromStorage() {
  try {
    const data = await chrome.storage.local.get(["dynamicDomains"]);
    const dynamicDomains = data.dynamicDomains || [];
    const cleanDomains = dynamicDomains.filter(
      (domain) => !domain.includes("pinterest.com"),
    );
    if (cleanDomains.length !== dynamicDomains.length) {
      await chrome.storage.local.set({ dynamicDomains: cleanDomains });
      console.log("[CORE] Removed Pinterest from stored dynamicDomains");
    }
  } catch (e) {
    console.warn("[CORE] Pinterest storage cleanup failed:", e.message);
  }
}

// ─── ALL RESOURCE TYPES ───────────────────────────────────────────────────────
// FIX: Include ALL resource types so no request type slips through.
// Extreme adblocker tests fire image/font/stylesheet/ping/beacon requests —
// previously only main_frame/sub_frame/media/xmlhttprequest/script were blocked.
const ALL_RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "media",
  "websocket",
  "other",
];

// ─── REGISTER ALL BLOCKS AT STARTUP ──────────────────────────────────────────
async function registerAllBlocks() {
  console.log("[CORE] Starting registerAllBlocks...");

  const allStaticDomains = [
    ...new Set([
      ...ALWAYS_BLOCK_DOMAINS,
      ...SW_BLOCKED_DOMAINS,
      ...(AD_DOMAINS || []),
    ]),
  // FIX: filter out any path-suffixed entries (e.g. "domain.com/ads") — those
  // are invalid as domain-level urlFilter values and will never match.
  ].filter((d) => !d.includes("/"));

  const staticRules = allStaticDomains.map((domain, i) => ({
    // FIX: IDs 1–999 reserved for static domain rules.
    id: i + 1,
    priority: 100,
    action: { type: "block" },
    condition: {
      // FIX: Added "^" anchor after domain — prevents substring false matches.
      urlFilter: `||${domain}^`,
      resourceTypes: ALL_RESOURCE_TYPES,
    },
  }));

  const data = await chrome.storage.local.get(["dynamicDomains", "dynamicIps"]);
  const dynamicDomains = data.dynamicDomains || [];
  const dynamicIps = data.dynamicIps || [];

  const dynamicDomainRules = dynamicDomains.map((domain, i) => ({
    // FIX: IDs 1000–1999 for dynamic domains (no overlap with static 1–999).
    id: 1000 + i + 1,
    priority: 85,
    action: { type: "block" },
    condition: {
      urlFilter: `||${domain}^`,
      resourceTypes: ALL_RESOURCE_TYPES,
    },
  }));

  const dynamicIpRules = dynamicIps.map((ip, i) => ({
    id: 2000 + i + 1,
    priority: 85,
    action: { type: "block" },
    condition: {
      urlFilter: `||${ip}^`,
      resourceTypes: ALL_RESOURCE_TYPES,
    },
  }));

  const staticIpRules = SW_BLOCKED_IPS.map((ip, i) => ({
    // FIX: IDs 3000–3999 for static IPs.
    id: 3000 + i + 1,
    priority: 100,
    action: { type: "block" },
    condition: {
      urlFilter: `||${ip}^`,
      resourceTypes: ALL_RESOURCE_TYPES,
    },
  }));

  const allRules = [
    ...staticRules,
    ...staticIpRules,
    ...dynamicDomainRules,
    ...dynamicIpRules,
  ];

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: allRules.map((r) => r.id),
      addRules: allRules,
    });
    allStaticDomains.forEach((d) => blockedDomains.add(d));
    SW_BLOCKED_IPS.forEach((ip) => blockedDomains.add(ip));
    dynamicDomains.forEach((d) => blockedDomains.add(d));
    dynamicIps.forEach((ip) => blockedDomains.add(ip));
    console.log(
      "[CORE] DNR rules registered — Static domains:",
      staticRules.length,
      "(",
      ALWAYS_BLOCK_DOMAINS.length,
      "always +",
      SW_BLOCKED_DOMAINS.length,
      "blacklist +",
      AD_DOMAINS?.length || 0,
      "ads), Static IPs:",
      staticIpRules.length,
      "Dynamic domains:",
      dynamicDomainRules.length,
      "Dynamic IPs:",
      dynamicIpRules.length,
    );
  } catch (e) {
    console.warn("[CORE] DNR registration error:", e.message);
  }
}

// ─── INSTALL / STARTUP LISTENERS ─────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  console.log("[CORE] Extension installed, initializing...");
  await chrome.storage.local.set({
    enabled: true,
    kidsMode: true,
    filters: {
      nudity: true,
      violence: true,
      sensitive: true,
      fire: true,
      weapons: true,
    },
    blocks: [],
    mlEnabled: true,
  });
  await removePinterestFromStorage();
  await removePinterestDynamicRules();
  await registerAllBlocks();
  await loadBlockedVideos();
  await initPhishingDetection();
  await ensureOffscreenDocument();
  console.log("[CORE] v5.3 installed — network-level blocking + ML active");
});

chrome.runtime.onStartup.addListener(async () => {
  console.log("[CORE] Extension started, initializing...");
  await removePinterestFromStorage();
  await removePinterestDynamicRules();
  await registerAllBlocks();
  await loadBlockedVideos();
  await initPhishingDetection();
  await ensureOffscreenDocument();
  console.log("[CORE] v5.3 started — static rules refreshed, ML ready");
});
