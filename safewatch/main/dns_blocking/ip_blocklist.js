"use strict";

// ── BLOCKED IP ADDRESSES ──────────────────────────────────────────────────────
const SW_BLOCKED_IPS = [
  // Pornhub / MindGeek infrastructure
  "66.254.114.41",
  "66.254.114.42",
  "66.254.114.43",
  "205.185.216.42",

  // xVideos
  "141.0.173.118",
  "185.88.181.7",

  // xHamster
  "88.99.67.72",

  // Chaturbate
  "192.161.56.30",

  // LiveJasmin
  "193.33.64.10",

  // Gore sites
  "104.21.44.130",

  // Stormfront
  "198.54.117.200",

  // 8kun
  "103.103.0.56",
];

// Export for dns_block.js
if (typeof module !== "undefined") {
  module.exports = { SW_BLOCKED_IPS };
}
