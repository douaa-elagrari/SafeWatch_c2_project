"use strict";

// ─── HOVER BYPASS PREVENTION ──────────────────────────────────────────────────
// YouTube injects <video> elements on hover even on blocked cards.
// Three layers stop this completely.
//
// Layer 1 — event capture:     catches mouseover on blocked cards → kills media
// Layer 2 — MutationObserver:  kills any <video> injected into blocked cards
// Layer 3 — page-context JS:   overrides YouTube's own player prototype methods
//                              + intercepts fetch() and XHR for stream URLs

function installHoverGuard() {
  // ── LAYER 1: capture pointer/hover events ──────────────────────────────────
  function onHover(e) {
    const card = e.target.closest("[data-sw-blocked]");
    if (!card) return;
    card.querySelectorAll("video,audio").forEach(hardKillMedia);
  }

  ["mouseover", "mouseenter", "pointerover", "pointerenter"].forEach((ev) =>
    document.addEventListener(ev, onHover, { capture: true }),
  );

  // ── LAYER 2: MutationObserver ──────────────────────────────────────────────
  const videoWatcher = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        const medias = [];
        if (node.tagName === "VIDEO" || node.tagName === "AUDIO")
          medias.push(node);
        node.querySelectorAll?.("video,audio").forEach((m) => medias.push(m));
        for (const m of medias) {
          if (m.closest("[data-sw-blocked]")) hardKillMedia(m);
        }
      }
    }
  });
  videoWatcher.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // ── LAYER 3: page-context prototype overrides ──────────────────────────────
  // Runs inside the page's own JS realm (not the isolated extension world)
  // so it intercepts YouTube's player code directly.
  // SW_IDS_STORE is defined in block_ui.js and shared via global scope.
  const SW_IDS_STORE_ID = SW_IDS_STORE;

  const pageScript = document.createElement("script");
  pageScript.textContent = `(function () {
    'use strict';

    function inBlockedCard(el) {
      return !!el?.closest('[data-sw-blocked]');
    }

    function blockedIds() {
      const el = document.getElementById('${SW_IDS_STORE_ID}');
      if (!el || !el.dataset.ids) return [];
      return el.dataset.ids.split(',').filter(Boolean);
    }

    function shouldBlock(url) {
      if (typeof url !== 'string') return false;
      const isStreamUrl = url.includes('googlevideo') || url.includes('youtubei');
      if (!isStreamUrl) return false;
      if (document.getElementById('sw-fullblock')) return true;
      const ids = blockedIds();
      return ids.length > 0 && ids.some(id => url.includes(id));
    }

    // Override play()
    const _origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (inBlockedCard(this)) {
        this.pause(); this.muted = true; this.volume = 0;
        return Promise.resolve();
      }
      return _origPlay.apply(this, arguments);
    };

    // Override src setter
    const _srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (_srcDesc?.set) {
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        configurable: true,
        get: function () { return _srcDesc.get.call(this); },
        set: function (v) { if (!inBlockedCard(this)) _srcDesc.set.call(this, v); }
      });
    }

    // Override srcObject setter
    const _srcObjDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
    if (_srcObjDesc?.set) {
      Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
        configurable: true,
        get: function () { return _srcObjDesc.get.call(this); },
        set: function (v) { if (!inBlockedCard(this)) _srcObjDesc.set.call(this, v); }
      });
    }

    // Override fetch()
    const _origFetch = window.fetch;
    window.fetch = function (resource, init) {
      const url = typeof resource === 'string' ? resource
                : (resource instanceof Request ? resource.url : '');
      if (shouldBlock(url)) return Promise.resolve(new Response('{}', { status: 200 }));
      return _origFetch.apply(this, arguments);
    };

    // Override XHR.open()
    const _origXhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      if (shouldBlock(url)) arguments[1] = 'about:blank';
      return _origXhrOpen.apply(this, arguments);
    };

  })();`;

  (document.head || document.documentElement).prepend(pageScript);
  pageScript.remove(); // code already executed — remove the tag
}
