"use strict";

// ── BLOCKED DOMAINS ───────────────────────────────────────────────────────────
const SW_BLOCKED_DOMAINS = [
  // Adult / Pornography
  "pornhub.com",
  "xvideos.com",
  "xnxx.com",
  "xhamster.com",
  "redtube.com",
  "youporn.com",
  "tube8.com",
  "spankbang.com",
  "porntrex.com",
  "eporner.com",

  // Live cam / adult streaming
  "onlyfans.com",
  "chaturbate.com",
  "livejasmin.com",
  "bongacams.com",
  "camsoda.com",
  "myfreecams.com",

  // Gore / violence
  "bestgore.com",
  "gore.com",
  "kaotic.com",
  "liveleak.com",
  "watchpeopledie.tv",

  // Hate / extremism
  "stormfront.org",
  "dailystormer.name",
  "4chan.org",
  "8kun.top",

  // Drug marketplaces
  "silk-road.to",
  "darkfox.io",
];

// Export for dns_block.js
if (typeof module !== "undefined") {
  module.exports = { SW_BLOCKED_DOMAINS };
}
