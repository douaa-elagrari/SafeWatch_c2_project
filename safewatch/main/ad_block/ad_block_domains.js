"use strict";

// ── AD BLOCKING DOMAINS ──────────────────────────────────────────────────────
// Comprehensive list of known ad serving domains
// These will be blocked via PAC redirection to ad blocker proxy

const AD_DOMAINS = [
  // Google Ad Services
  "googlesyndication.com",
  "googleadservices.com",
  "googletagservices.com",
  "googletagmanager.com",
  "doubleclick.net",
  "google-analytics.com",
  "googletagmanager.com",

  // Other major ad networks
  "adsystem.amazon.com",
  "amazon-adsystem.com",

  "ads.twitter.com",
  "ads.linkedin.com",
  "ads.microsoft.com",
  "ads.msn.com",
  "ads.bing.com",

  // Ad servers
  "adserver.com",
  "adserver.net",
  "adserver.org",
  "adserver.co.uk",
  "adserver.de",
  "adserver.fr",
  "adserver.it",
  "adserver.es",
  "adserver.nl",
  "adserver.be",
  "adserver.ch",
  "adserver.at",
  "adserver.pl",
  "adserver.cz",
  "adserver.sk",
  "adserver.hu",
  "adserver.ro",
  "adserver.bg",
  "adserver.hr",
  "adserver.si",
  "adserver.mk",
  "adserver.al",
  "adserver.me",
  "adserver.rs",
  "adserver.ba",
  "adserver.me",
  "adserver.mk",
  "adserver.al",

  // Common ad domains
  "adsystem.net",
  "adsystem.org",
  "adsystem.co.uk",
  "adsystem.de",
  "adsystem.fr",
  "adsystem.it",
  "adsystem.es",
  "adsystem.nl",
  "adsystem.be",
  "adsystem.ch",
  "adsystem.at",
  "adsystem.pl",
  "adsystem.cz",
  "adsystem.sk",
  "adsystem.hu",
  "adsystem.ro",
  "adsystem.bg",
  "adsystem.hr",
  "adsystem.si",
  "adsystem.mk",
  "adsystem.al",
  "adsystem.me",
  "adsystem.rs",
  "adsystem.ba",

  // More ad networks
  "outbrain.com",
  "taboola.com",
  "criteo.com",
  "pubmatic.com",
  "openx.net",
  "appnexus.com",
  "thetradedesk.com",
  "media.net",
  "sovrn.com",
  "lijit.com",
  "sharethrough.com",
  "districtm.io",
  "gumgum.com",
  "conversantmedia.com",
  "contextweb.com",
  "pulsepoint.com",
  "smartadserver.com",
  "adroll.com",
  "cpx.to",
  "propellerads.com",
  "popads.net",
  "onclickads.net",
  "onclickmax.com",
  "zeropark.com",
  "trafficfactory.biz",
  "trafficjunky.net",
  "exoclick.com",
  "adsterra.com",
  "hilltopads.net",
  "mgid.com",
  "revcontent.com",
  "content.ad",
  "adthrive.com",
  "ezoic.com",
  "monetizemore.com",
];
// ── EXPORTS ──────────────────────────────────────────────────────────────────
// No module system in Chrome extension service worker. expose AD_DOMAINS globally.
if (typeof window === "undefined" && typeof self !== "undefined") {
  self.AD_DOMAINS = AD_DOMAINS;
}
// Export for ad_block.js
if (typeof module !== "undefined") {
  module.exports = { AD_DOMAINS };
}
