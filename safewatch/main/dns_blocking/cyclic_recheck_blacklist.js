"use strict";

"use strict";

//  MONTHLY RECHECK OF BLOCKED CONTENT 
// This module performs monthly verification of blocked content:
// - Videos: Re-analyze thumbnails with ML
// - Domains: Check if still reachable, remove if not
// - IPs: Check if still reachable, remove if not

//  FETCH THUMBNAIL AS DATA URL 
async function fetchThumbnailDataUrl(videoId) {
  try {
    const thumbnailUrl = `https://img.youtube.com/vi/${videoId}/default.jpg`;
    const response = await fetch(thumbnailUrl);
    if (!response.ok) throw new Error("Thumbnail not found");
    const blob = await response.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  } catch (e) {
    console.warn(
      "[Recheck] Failed to fetch thumbnail for:",
      videoId,
      e.message,
    );
    return null;
  }
}

//  ANALYZE THUMBNAIL WITH ML 
async function analyzeThumbnail(dataUrl) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "ML_ANALYZE", dataUrl }, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({ blocked: false });
        return;
      }
      resolve(resp || { blocked: false });
    });
  });
}

// ── CHECK IF NETFLIX CONTENT IS STILL ACCESSIBLE ────────────────────────────
async function checkNetflixContentAccessible(contentId) {
  try {
    // Try to access the Netflix watch page
    const response = await fetch(`https://www.netflix.com/watch/${contentId}`, {
      method: "HEAD",
      mode: "no-cors",
      cache: "no-cache",
      signal: AbortSignal.timeout(10000), // 10 second timeout for Netflix
    });
    return true; // If we get any response, consider it accessible
  } catch (e) {
    console.log(
      "[Recheck] Netflix content not accessible:",
      contentId,
      e.message,
    );
    return false;
  }
}

// ── PERFORM MONTHLY RECHECK ──────────────────────────────────────────────────
async function performMonthlyRecheck() {
  console.log("[Recheck] Starting monthly verification of blocked content");

  // ── RECHECK BLOCKED VIDEOS ─────────────────────────────────────────────────
  const videoData = await chrome.storage.local.get(["blockedVideos"]);
  const blockedVideos = videoData.blockedVideos || {};

  for (const [videoId, timestamp] of Object.entries(blockedVideos)) {
    // Skip if blocked less than 30 days ago
    const daysSinceBlock = (Date.now() - timestamp) / (1000 * 60 * 60 * 24);
    if (daysSinceBlock < 30) continue;

    console.log("[Recheck] Checking video:", videoId);

    const dataUrl = await fetchThumbnailDataUrl(videoId);
    if (!dataUrl) {
      // If thumbnail not available, assume still bad or remove?
      // For now, keep blocked
      continue;
    }

    const analysis = await analyzeThumbnail(dataUrl);
    if (!analysis.blocked) {
      console.log("[Recheck] Video no longer bad, unblocking:", videoId);
      chrome.runtime.sendMessage({ type: "UNBLOCK_VIDEO", videoId });
    } else {
      console.log("[Recheck] Video still bad, keeping blocked:", videoId);
    }

    // Delay between checks to avoid rate limiting
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  // ── RECHECK BLOCKED NETFLIX CONTENT ────────────────────────────────────────
  const netflixData = await chrome.storage.local.get(["blockedNetflix"]);
  const blockedNetflix = netflixData.blockedNetflix || {};

  for (const [contentId, data] of Object.entries(blockedNetflix)) {
    // Skip if blocked less than 30 days ago
    const daysSinceBlock =
      (Date.now() - data.timestamp) / (1000 * 60 * 60 * 24);
    if (daysSinceBlock < 30) continue;

    console.log("[Recheck] Checking Netflix content:", contentId, data.title);

    // Check if the Netflix content is still accessible
    const isAccessible = await checkNetflixContentAccessible(contentId);
    if (!isAccessible) {
      console.log(
        "[Recheck] Netflix content no longer accessible, unblocking:",
        contentId,
      );
      chrome.runtime.sendMessage({ type: "UNBLOCK_NETFLIX", contentId });
    } else {
      console.log(
        "[Recheck] Netflix content still accessible, keeping blocked:",
        contentId,
      );
    }

    // Delay between Netflix checks
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  // ── RECHECK DYNAMIC DOMAINS ────────────────────────────────────────────────
  const domainData = await chrome.storage.local.get(["dynamicDomains"]);
  const dynamicDomains = domainData.dynamicDomains || [];

  for (let i = dynamicDomains.length - 1; i >= 0; i--) {
    const domain = dynamicDomains[i];
    console.log("[Recheck] Checking domain:", domain);

    // Check if domain is still reachable
    const isReachable = await checkReachable(`http://${domain}`);
    if (!isReachable) {
      console.log(
        "[Recheck] Domain no longer reachable, removing from blocklist:",
        domain,
      );
      dynamicDomains.splice(i, 1);
      // Note: The actual unblocking will happen when rules are re-registered
    } else {
      console.log("[Recheck] Domain still reachable, keeping blocked:", domain);
    }

    // Small delay between domain checks
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // Save updated dynamic domains
  await chrome.storage.local.set({ dynamicDomains });

  // ── RECHECK DYNAMIC IPs ────────────────────────────────────────────────────
  const ipData = await chrome.storage.local.get(["dynamicIps"]);
  const dynamicIps = ipData.dynamicIps || [];

  for (let i = dynamicIps.length - 1; i >= 0; i--) {
    const ip = dynamicIps[i];
    console.log("[Recheck] Checking IP:", ip);

    // Check if IP is still reachable
    const isReachable = await checkReachable(`http://${ip}`);
    if (!isReachable) {
      console.log(
        "[Recheck] IP no longer reachable, removing from blocklist:",
        ip,
      );
      dynamicIps.splice(i, 1);
      // Note: The actual unblocking will happen when rules are re-registered
    } else {
      console.log("[Recheck] IP still reachable, keeping blocked:", ip);
    }

    // Small delay between IP checks
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // Save updated dynamic IPs
  await chrome.storage.local.set({ dynamicIps });

  // ── RE-REGISTER RULES TO APPLY CHANGES ─────────────────────────────────────
  // Send message to background script to re-register all rules
  chrome.runtime.sendMessage({ type: "REFRESH_BLOCKS" });

  console.log("[Recheck] Monthly verification completed");
}

// ── SETUP MONTHLY ALARM ──────────────────────────────────────────────────────
function setupMonthlyAlarm() {
  chrome.alarms.create("monthly-recheck", {
    delayInMinutes: 1, // For testing, start soon; change to monthly
    periodInMinutes: 60 * 24 * 30, // 30 days
  });
}

// ── ALARM LISTENER ───────────────────────────────────────────────────────────
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "monthly-recheck") {
    performMonthlyRecheck();
  }
});

// ── INIT ─────────────────────────────────────────────────────────────────────
setupMonthlyAlarm();
console.log("[Recheck] Monthly recheck alarm set up");
