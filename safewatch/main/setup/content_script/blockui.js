"use strict";

// ─── BLOCK LABELS ─────────────────────────────────────────────────────────────
const BLOCK_LABELS = {
  violence: { label: "Violent Content" },
  nudity: { label: "Restricted Content" },
  sensitive: { label: "Sensitive Content" },
  fire: { label: "Dangerous Content" },
  weapons: { label: "Harmful Content" },
};

// ─── VIDEO ID UTILS ───────────────────────────────────────────────────────────
function getVideoId(href) {
  try {
    const u = new URL(href, location.href);
    return (
      u.searchParams.get("v") ||
      u.pathname.split("/shorts/")[1]?.split("?")[0]?.split("/")[0] ||
      null
    );
  } catch {
    return null;
  }
}

// ─── BLOCKED VIDEO ID REGISTRY ────────────────────────────────────────────────
// Shares blocked IDs from the isolated content-script world → page JS world
// so the injected fetch/XHR/play override (in hover_guard.js) can read them.
const SW_IDS_STORE = "sw-blocked-ids-store";

function publishBlockedId(videoId) {
  if (!videoId) return;
  let el = document.getElementById(SW_IDS_STORE);
  if (!el) {
    el = document.createElement("meta");
    el.id = SW_IDS_STORE;
    el.dataset.ids = "";
    (document.head || document.documentElement).appendChild(el);
  }
  const ids = new Set(el.dataset.ids ? el.dataset.ids.split(",") : []);
  ids.add(videoId);
  el.dataset.ids = [...ids].join(",");
}

// ─── HARD-KILL MEDIA ELEMENT ──────────────────────────────────────────────────
// Immediately stops any video or audio element from playing.
function hardKillMedia(el) {
  try {
    el.pause();
    el.muted = true;
    el.volume = 0;
    el.removeAttribute("src");
    el.srcObject = null;
    el.load();
    el.style.setProperty("display", "none", "important");
    el.style.setProperty("visibility", "hidden", "important");
    el.style.setProperty("pointer-events", "none", "important");
  } catch (_) {}
}

// ─── MAKE OVERLAY ─────────────────────────────────────────────────────────────
// Creates the black ⊘ overlay placed on top of blocked cards.
function makeOverlay(result, compact = true) {
  const { label } = BLOCK_LABELS[result.category] || { label: "Blocked" };
  const div = document.createElement("div");
  div.className = "sw-overlay";
  div.setAttribute("data-sw-overlay", "1");
  div.style.cssText = [
    "position:absolute",
    "inset:0",
    "z-index:2147483646",
    "background:#0a0c12",
    "display:flex",
    "flex-direction:column",
    "align-items:center",
    "justify-content:center",
    "border-radius:8px",
    "border:1px solid rgba(239,68,68,0.25)",
    "cursor:not-allowed",
    "pointer-events:none",
    // Pinterest-specific: Ensure overlay covers the entire pin
    "width:100%!important",
    "height:100%!important",
    "top:0!important",
    "left:0!important",
    "right:0!important",
    "bottom:0!important",
  ].join(";");

  div.innerHTML = compact
    ? `<span style="font-size:1.4rem;color:#ef4444;font-weight:900;font-family:monospace">⊘</span>
       <span style="color:#9ca3af;font-size:10px;font-weight:600;font-family:sans-serif;margin-top:4px;text-align:center;padding:0 6px">${label}</span>
       <span style="color:#374151;font-size:9px;font-family:sans-serif;margin-top:2px">SafeWatch</span>`
    : `<span style="font-size:2.5rem;color:#ef4444;font-weight:900;font-family:monospace">⊘</span>
       <span style="color:#e8eaf6;font-size:13px;font-weight:700;font-family:sans-serif;margin-top:8px">Blocked by SafeWatch</span>
       <span style="color:#6b7280;font-size:11px;margin-top:4px">${label}</span>
       <span style="color:#4b5563;font-size:10px;margin-top:2px">Matched: "${result.hit}"</span>`;

  return div;
}

// ─── BLOCK A THUMBNAIL CARD ───────────────────────────────────────────────────
// Overlays a blocked card, kills its media, and notifies background.js.
function blockCard(card, result, title) {
  if (card.dataset.swBlocked) return;
  card.dataset.swBlocked = "1";

  // Kill existing media immediately
  card.querySelectorAll("video,audio").forEach((m) => hardKillMedia(m));

  // Watch for future media injected into this card
  const ko = new MutationObserver((muts) => {
    muts.forEach((m) =>
      m.addedNodes.forEach((n) => {
        if (n.tagName === "VIDEO" || n.tagName === "AUDIO") hardKillMedia(n);
        n.querySelectorAll?.("video,audio").forEach(hardKillMedia);
      }),
    );
  });
  ko.observe(card, { childList: true, subtree: true });

  // Hide thumbnail image
  card
    .querySelectorAll("img,ytd-thumbnail,#thumbnail,#img,canvas,yt-image")
    .forEach((el) => {
      el.style.cssText += ";opacity:0!important;visibility:hidden!important;";
    });

  // Pinterest-specific: Also hide images with specific Pinterest classes
  card
    .querySelectorAll("[class*='Pin'],[class*='pin'],[data-test-id*='pin']")
    .forEach((el) => {
      if (el.tagName === "IMG") {
        el.style.cssText += ";opacity:0!important;visibility:hidden!important;";
      }
      // Hide background images too
      el.style.cssText += ";background-image:none!important;";
    });

  card.style.position = "relative";
  card.style.overflow = "hidden";
  card.appendChild(makeOverlay(result, true));

  // Extract video ID and publish to DOM for hover_guard.js Layer 3
  const linkEl = card.querySelector(
    'a[href*="watch"],a[href*="shorts"],a[href*="video"]',
  );
  const href = linkEl?.href || "";
  const videoId = getVideoId(href);
  if (videoId) publishBlockedId(videoId);

  // Notify background.js to add network-level block
  chrome.runtime.sendMessage({
    type: "BLOCK_VIDEO",
    title,
    category: result.category,
    score: result.score,
    method: "keyword",
    videoId,
    url: href || location.href,
  });

  // Add domain to dynamic blocklist if not a YouTube domain
  try {
    const domain = new URL(href || location.href).hostname;
    if (
      !domain.includes("youtube.com") &&
      !domain.includes("googlevideo.com") &&
      !domain.includes("ytimg.com") &&
      !domain.includes("pinterest.com")
    ) {
      chrome.runtime.sendMessage({ type: "ADD_BAD_SITE", domain });
    }
  } catch (_) {}
}

// ─── BLOCK FULL PAGE ──────────────────────────────────────────────────────────
// Shows a full-screen block overlay. Used on YouTube watch/Shorts pages.
function blockFullPage(result, title) {
  if (document.getElementById("sw-fullblock")) return;

  // Stop all media and prevent future src changes
  document.querySelectorAll("video,audio").forEach((m) => {
    hardKillMedia(m);
    try {
      Object.defineProperty(m, "src", {
        set() {},
        get() {
          return "";
        },
        configurable: true,
      });
    } catch (_) {}
  });

  // Block keyboard shortcuts that could dismiss the overlay
  document.addEventListener(
    "keydown",
    (e) => {
      if (document.getElementById("sw-fullblock")) e.stopImmediatePropagation();
    },
    { capture: true },
  );

  const block = document.createElement("div");
  block.id = "sw-fullblock";
  block.style.cssText = [
    "position:fixed",
    "inset:0",
    "background:#060810",
    "z-index:2147483647",
    "display:flex",
    "flex-direction:column",
    "align-items:center",
    "justify-content:center",
    'font-family:"Segoe UI",system-ui,sans-serif',
  ].join(";");

  block.innerHTML = `
    <div style="
      background:#111827;border:1px solid rgba(239,68,68,0.3);
      border-radius:16px;padding:40px 48px;text-align:center;max-width:420px;
      box-shadow:0 0 60px rgba(239,68,68,0.1)
    ">
      <div style="
        width:64px;height:64px;background:rgba(239,68,68,0.1);
        border-radius:50%;display:flex;align-items:center;justify-content:center;
        margin:0 auto 20px;border:2px solid rgba(239,68,68,0.3)
      ">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round">
          <circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
        </svg>
      </div>
      <div style="color:#f9fafb;font-size:20px;font-weight:700;margin-bottom:8px">Content Blocked</div>
      <div style="color:#6b7280;font-size:13px;margin-bottom:6px">
        Status: <strong style="color:#ef4444">Access Restricted</strong>
      </div>
      <div style="
        background:#1f2937;border-radius:8px;padding:8px 14px;
        margin:12px 0;font-size:12px;color:#6b7280;word-break:break-word
      ">
        This content has been restricted for your safety.
      </div>
      <div style="color:#4b5563;font-size:11px;margin-bottom:24px">
        This content has been blocked by SafeWatch network filter.<br>
        The video stream has been stopped at the network level.
      </div>
      <button id="sw-back-btn" style="
        background:rgba(91,106,245,0.15);border:1px solid rgba(91,106,245,0.4);
        color:#8a9af7;border-radius:10px;padding:10px 32px;
        font-size:14px;cursor:pointer;font-family:inherit;font-weight:500
      ">Go Back</button>
      <div style="color:#1f2937;font-size:10px;margin-top:20px;letter-spacing:0.5px">
        SAFEWATCH v5.1 — NETWORK-LEVEL CONTENT FILTER
      </div>
    </div>
  `;

  block.addEventListener("click", (e) => {
    if (e.target === block) e.preventDefault();
  });
  document.documentElement.appendChild(block);
  document.body.style.overflow = "hidden";
  block
    .querySelector("#sw-back-btn")
    .addEventListener("click", () => history.back());

  const videoId = getVideoId(location.href);
  chrome.runtime.sendMessage({
    type: "BLOCK_VIDEO",
    title,
    category: result.category,
    score: result.score,
    method: "keyword-fullpage",
    videoId,
    url: location.href,
  });

  try {
    const domain = new URL(location.href).hostname;
    if (
      !domain.includes("youtube.com") &&
      !domain.includes("googlevideo.com") &&
      !domain.includes("ytimg.com") &&
      !domain.includes("pinterest.com")
    ) {
      chrome.runtime.sendMessage({ type: "ADD_BAD_SITE", domain });
    }
  } catch (_) {}
}


// ─── SESSION PROCEED LIST ─────────────────────────────────────────────────────
// Defined here (before showPhishingBlock) so it's always available.
// Resets on page refresh — intentional, user must confirm each session.
const _phishingProceededUrls = new Set();

// ─── PHISHING BLOCK OVERLAY ───────────────────────────────────────────────────
function showPhishingBlock(reason, source, confidence) {
  if (document.getElementById("sw-phishing-block")) return;

  document.querySelectorAll("video,audio").forEach((m) => hardKillMedia(m));

  // Proceed button always shown — user can always dismiss and visit at own risk
  const isConfirmed = false;

  const block = document.createElement("div");
  block.id = "sw-phishing-block";
  block.style.cssText = [
    "position:fixed", "inset:0", "background:#060810",
    "z-index:2147483647", "display:flex", "flex-direction:column",
    "align-items:center", "justify-content:center",
    'font-family:"Segoe UI",system-ui,sans-serif',
  ].join(";");

  block.innerHTML = `
    <div style="
      background:#111827;border:1px solid rgba(239,68,68,0.3);
      border-radius:16px;padding:40px 48px;text-align:center;max-width:440px;
      box-shadow:0 0 60px rgba(239,68,68,0.1)
    ">
      <div style="
        width:64px;height:64px;background:rgba(239,68,68,0.1);
        border-radius:50%;display:flex;align-items:center;justify-content:center;
        margin:0 auto 20px;border:2px solid rgba(239,68,68,0.3)
      ">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none"
             stroke="#ef4444" stroke-width="2.5" stroke-linecap="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0
                   1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>
      </div>
      <div style="color:#f9fafb;font-size:20px;font-weight:700;margin-bottom:8px">
        ${isConfirmed ? "Dangerous Site Blocked" : "Suspicious Site Warning"}
      </div>
      <div style="color:#6b7280;font-size:13px;margin-bottom:6px">
        Status: <strong style="color:#ef4444">
          ${isConfirmed ? "Phishing / Scam Confirmed" : "Potentially Suspicious"}
        </strong>
      </div>
      <div style="
        background:#1f2937;border-radius:8px;padding:8px 14px;
        margin:12px 0;font-size:12px;color:#9ca3af;word-break:break-all
      ">${reason}</div>
      <div style="color:#4b5563;font-size:11px;margin-bottom:24px">
        ${isConfirmed
          ? "This site is confirmed as a phishing or scam page.<br>Your personal information is at risk."
          : "This site shows signs of suspicious activity.<br>Proceed only if you fully trust this site."}
      </div>

      <div style="display:flex;flex-direction:column;gap:10px;align-items:center">
        <button id="sw-phishing-back" style="
          background:rgba(91,106,245,0.15);border:1px solid rgba(91,106,245,0.4);
          color:#8a9af7;border-radius:10px;padding:10px 32px;
          font-size:14px;cursor:pointer;font-family:inherit;font-weight:500;width:220px
        ">Go Back to Safety</button>

        ${!isConfirmed ? `
        <button id="sw-phishing-proceed" style="
          background:transparent;border:1px solid rgba(107,114,128,0.3);
          color:#4b5563;border-radius:10px;padding:8px 32px;
          font-size:12px;cursor:pointer;font-family:inherit;width:220px"
          onmouseover="this.style.color='#9ca3af';this.style.borderColor='rgba(107,114,128,0.6)'"
          onmouseout="this.style.color='#4b5563';this.style.borderColor='rgba(107,114,128,0.3)'"
        >Proceed at my own risk</button>` : ""}
      </div>

      <div style="color:#1f2937;font-size:10px;margin-top:20px;letter-spacing:0.5px">
        SAFEWATCH — PHISHING & SCAM PROTECTION
      </div>
    </div>`;

  document.documentElement.appendChild(block);
  document.body.style.overflow = "hidden";

  block.querySelector("#sw-phishing-back")
       .addEventListener("click", () => history.back());

  // Proceed button — always present, sets a session flag so the background
  // message listener won't re-trigger the overlay on the same URL.
  block.querySelector("#sw-phishing-proceed")
       .addEventListener("click", () => {
         const url = location.href;
         // Mark locally — overlay won't re-appear during this page session only.
         // Resets on refresh (intentional — user must confirm each session).
         _phishingProceededUrls.add(url);
         block.remove();
         document.body.style.overflow = "";
       });
}

// ─── LISTEN FOR PHISHING_BLOCK FROM BACKGROUND ────────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "PHISHING_BLOCK") {
    // Don't re-show if user already chose to proceed on this URL
    if (_phishingProceededUrls.has(location.href)) return;
    showPhishingBlock(msg.reason || "Phishing / Scam site detected", msg.source, msg.confidence);
  }
});
