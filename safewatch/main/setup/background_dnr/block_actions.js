"use strict";

// ─── BLOCK A FULL DOMAIN ──────────────────────────────────────────────────────
async function blockDomain(domain) {
  if (!domain || blockedDomains.has(domain)) return;
  blockedDomains.add(domain);
  const id = ruleCounter++;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      addRules: [
        {
          id,
          priority: 85,
          action: { type: "block" },
          condition: {
            urlFilter: `||${domain}`,
            resourceTypes: [
              "main_frame",
              "sub_frame",
              "media",
              "xmlhttprequest",
            ],
          },
        },
      ],
    });
    console.log("[BLOCK] Domain blocked:", domain);
  } catch (e) {
    console.warn("[BLOCK] Domain rule error:", e.message);
  }
}

// ─── BLOCK AN IP ADDRESS ──────────────────────────────────────────────────────
async function blockIp(ip) {
  if (!ip || blockedDomains.has(ip)) return;
  blockedDomains.add(ip);
  const id = ruleCounter++;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      addRules: [
        {
          id,
          priority: 85,
          action: { type: "block" },
          condition: {
            // FIX: was urlFilter: ip (e.g. "1.2.3.4") which never matched anything.
            // Must use "||" prefix so DNR matches it as a URL host pattern.
            urlFilter: `||${ip}`,
            resourceTypes: [
              "main_frame",
              "sub_frame",
              "media",
              "xmlhttprequest",
            ],
          },
        },
      ],
    });
    console.log("[BLOCK] IP blocked:", ip);
  } catch (e) {
    console.warn("[BLOCK] IP rule error:", e.message);
  }
}

// ─── BLOCK A YOUTUBE VIDEO ID ─────────────────────────────────────────────────
async function blockVideoId(videoId) {
  if (!videoId || blockedVideoIds.has(videoId)) return;
  blockedVideoIds.add(videoId);

  // Persist to storage so it survives service worker restarts
  const data = await chrome.storage.local.get(["blockedVideos"]);
  const blockedVideos = data.blockedVideos || {};
  blockedVideos[videoId] = Date.now();
  await chrome.storage.local.set({ blockedVideos });

  const rules = [
    {
      id: ruleCounter++,
      priority: 90,
      action: { type: "block" },
      condition: {
        urlFilter: `*youtube.com/watch*v=${videoId}*`,
        resourceTypes: ["main_frame", "sub_frame"],
      },
    },
    {
      id: ruleCounter++,
      priority: 90,
      action: { type: "block" },
      condition: {
        urlFilter: `*youtube.com/shorts/${videoId}*`,
        resourceTypes: ["main_frame", "sub_frame"],
      },
    },
    {
      id: ruleCounter++,
      priority: 90,
      action: { type: "block" },
      condition: {
        urlFilter: `*googlevideo.com/*${videoId}*`,
        resourceTypes: ["media", "xmlhttprequest"],
      },
    },
  ];

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ addRules: rules });
    console.log("[BLOCK] Video ID blocked:", videoId);
  } catch (e) {
    console.warn("[BLOCK] Video rule error:", e.message);
  }
}

// ─── UNBLOCK A YOUTUBE VIDEO ID ───────────────────────────────────────────────
async function unblockVideoId(videoId) {
  if (!videoId || !blockedVideoIds.has(videoId)) return;
  blockedVideoIds.delete(videoId);

  const data = await chrome.storage.local.get(["blockedVideos"]);
  const blockedVideos = data.blockedVideos || {};
  delete blockedVideos[videoId];
  await chrome.storage.local.set({ blockedVideos });

  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  const rulesToRemove = rules
    .filter(
      (r) =>
        r.condition.urlFilter &&
        (r.condition.urlFilter.includes(`v=${videoId}`) ||
          r.condition.urlFilter.includes(`shorts/${videoId}`) ||
          r.condition.urlFilter.includes(`*${videoId}*`)),
    )
    .map((r) => r.id);

  if (rulesToRemove.length > 0) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: rulesToRemove,
      });
      console.log("[BLOCK] Video ID unblocked:", videoId);
    } catch (e) {
      console.warn("[BLOCK] Video unblock error:", e.message);
    }
  }
}

// ─── BLOCK YOUTUBE THUMBNAIL CDN ──────────────────────────────────────────────
async function blockThumbnail(videoId) {
  if (!videoId) return;
  const id = ruleCounter++;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      addRules: [
        {
          id,
          priority: 95,
          action: { type: "block" },
          condition: {
            urlFilter: `*ytimg.com/vi/${videoId}/*`,
            resourceTypes: ["image", "media", "xmlhttprequest"],
          },
        },
      ],
    });
  } catch (e) {
    /* non-critical */
  }
}

// ─── BLOCK NETFLIX CONTENT ────────────────────────────────────────────────────
async function blockNetflixContent(contentId, title) {
  if (!contentId) return;

  const data = await chrome.storage.local.get(["blockedNetflix"]);
  const blockedNetflix = data.blockedNetflix || {};
  blockedNetflix[contentId] = { title, timestamp: Date.now() };
  await chrome.storage.local.set({ blockedNetflix });

  const rules = [
    {
      id: ruleCounter++,
      priority: 90,
      action: { type: "block" },
      condition: {
        urlFilter: `*netflix.com/watch/${contentId}*`,
        resourceTypes: ["main_frame", "sub_frame"],
      },
    },
    {
      id: ruleCounter++,
      priority: 90,
      action: { type: "block" },
      condition: {
        urlFilter: `*nflxvideo.net/*${contentId}*`,
        resourceTypes: ["media", "xmlhttprequest"],
      },
    },
    {
      id: ruleCounter++,
      priority: 90,
      action: { type: "block" },
      condition: {
        urlFilter: `*nflximg.net/*${contentId}*`,
        resourceTypes: ["image", "xmlhttprequest"],
      },
    },
  ];

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ addRules: rules });
    console.log("[BLOCK] Netflix content blocked:", contentId, title);
  } catch (e) {
    console.warn("[BLOCK] Netflix rule error:", e.message);
  }
}

// ─── UNBLOCK NETFLIX CONTENT ──────────────────────────────────────────────────
async function unblockNetflixContent(contentId) {
  if (!contentId) return;

  const data = await chrome.storage.local.get(["blockedNetflix"]);
  const blockedNetflix = data.blockedNetflix || {};
  delete blockedNetflix[contentId];
  await chrome.storage.local.set({ blockedNetflix });

  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  const rulesToRemove = rules
    .filter((r) =>
      r.condition.urlFilter?.includes(`netflix.com/watch/${contentId}`),
    )
    .map((r) => r.id);

  if (rulesToRemove.length > 0) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: rulesToRemove,
      });
      console.log("[BLOCK] Netflix content unblocked:", contentId);
    } catch (e) {
      console.warn("[BLOCK] Netflix unblock error:", e.message);
    }
  }
}
