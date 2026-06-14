// ─────────────────────────────────────────────────────────────────────────────
// SafeWatch — sw_loader.js
// Service Worker entry point. Loads all background scripts in correct order.
//
// Load order matters — each file depends on what was defined before it:
//
//  DNS BLOCKING LAYER:
//   1. dns_blocklist.js           → defines SW_BLOCKED_DOMAINS
//   2. ip_blocklist.js            → defines SW_BLOCKED_IPS
//   3. pac_builder.js             → defines buildPacScript()
//   4. pac_runtime.js             → installs PAC (needs 1, 2, 3)
//   5. proxy.js                   → dynamic blocklist manager
//   6. cyclic_recheck_blacklist.js → monthly recheck
//
//  BACKGROUND LAYER:
//   7. always_blocked_domains.js  → defines ALWAYS_BLOCK_DOMAINS  ← FIX: was missing
//   8. main.js                    → shared state + registerAllBlocks() + startup
//   9. block_actions.js           → blockDomain/IP/Video/Netflix (needs 8)
//  10. ml_router.js               → offscreen document + ML routing
//  11. message_handler.js         → message switchboard (needs 8, 9, 10)
// ─────────────────────────────────────────────────────────────────────────────

console.log("[SW_LOADER] Starting service worker initialization...");

importScripts(
  // ── DNS blocking layer ──────────────────────────────────────────────────────
  "../dns_blocking/dns_blocklist.js",
  "../dns_blocking/ip_blocklist.js",
  "../dns_blocking/pac_builder.js",
  "../dns_blocking/pac_runtime.js",
  "../dns_blocking/proxy.js",
  "../dns_blocking/cyclic_recheck_blacklist.js",

  //ad block
  "../ad_block/ad_block_domains.js",
  "../ad_block/ad_block.js",

  // ── Background layer ────────────────────────────────────────────────────────
  // FIX: paths corrected from "../background/..." to "../setup/background_dnr/..."
  // FIX: always_blocked_domains.js added (was missing entirely)
  "../setup/background_dnr/always_blocked_domains.js",
  "../setup/background_dnr/main.js",
  "../setup/background_dnr/block_actions.js",
  "../setup/background_dnr/ml_router.js",

  // ── Phishing & scam detection ───────────────────────────────────────────────
  "../phishing_detection/url_cache.js",
  "../phishing_detection/heuristic_check.js",
  "../phishing_detection/safe_browsing.js",
  "../phishing_detection/phishing_router.js",

  "../setup/background_dnr/message_handler.js",
);

console.log("[SW_LOADER] All scripts loaded successfully");
