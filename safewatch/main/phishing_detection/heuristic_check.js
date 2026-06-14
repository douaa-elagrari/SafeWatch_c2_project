"use strict";

// ─── HEURISTIC PHISHING / SCAM DETECTOR ──────────────────────────────────────
const TYPOSQUAT_MAP = [
  ["paypal", "paypa1", "paypa-l", "paypall", "pay-pal"],
  ["google", "gooogle", "googgle", "gogle", "g00gle", "g0ogle"],
  ["facebook", "facebo0k", "facebok", "face-book", "faceb00k"],
  ["apple", "app1e", "app-le", "aple", "aplle"],
  ["microsoft", "microsofl", "micros0ft", "micr0soft", "m1crosoft"],
  ["amazon", "amaz0n", "amazom", "arnazon", "amzon"],
  ["netflix", "netfl1x", "netfllx", "nettflix"],
  ["instagram", "instagran", "1nstagram", "instagrarn", "instgram"],
  ["twitter", "tw1tter", "twltter", "twitterr", "twiter"],
  ["linkedin", "linkedln", "1inkedin", "linke-din", "linkdin"],
  ["whatsapp", "whatssapp", "whats-app", "whatsap", "watsapp"],
  ["snapchat", "snapchet", "snaps-chat", "snapehat"],
  ["tiktok", "t1ktok", "tik-tok", "tikttok"],
  ["login", "l0gin", "Iogin", "log1n"],
  ["verify", "ver1fy", "verifyy", "ver-ify"],
  ["secure", "secur3", "sec-ure", "secuure"],
  ["account", "acc0unt", "acccount", "accomt"],
  ["update", "upd4te", "up-date", "updaet"],
  ["support", "supp0rt", "suport", "supportt"],
];

const _typoToCanonical = new Map();
for (const [canonical, ...typos] of TYPOSQUAT_MAP) {
  for (const typo of typos) _typoToCanonical.set(typo.toLowerCase(), canonical);
}

const SUSPICIOUS_HOSTING = [
  "ngrok.io", "ngrok.app", "tunnel.run",
  "glitch.me", "repl.co", "replit.dev",
  "000webhostapp.com", "weebly.com",
  "cf-ipfs.com", "ipfs.io",
];

// Only include TLDs that are almost exclusively used for abuse.
// Removed: live, xyz, top, club, online, site, website, space, fun, click, link, cc
// — these are used by too many legitimate sites (schools, businesses, devs).
const HIGH_RISK_TLDS = new Set([
  "tk", "ml", "ga", "cf", "gq",   // Freenom free TLDs — overwhelmingly phishing
  "pw", "cam",                     // Heavily abused, very rare legitimate use
  "bar", "cfd", "sbs", "cyou",     // Used almost exclusively for gambling/scam redirects
]);

// ─── KNOWN SCAM / PREDATORY DOMAINS ──────────────────────────────────────────
// Sites that look clean to heuristics but are known scams, illegal gambling
// platforms, or predatory services. Add any domain to permanently block it.
const BLOCKED_DOMAINS = new Set([
  // ── Illegal / predatory gambling ──────────────────────────────────────────
  "1xbet.com", "1xbet.ng", "1xbet.cm",
  "melbet.com", "22bet.com", "linebet.com",
  "mostbet.com", "parimatch.com", "betonline.ag",
  "bovada.lv", "mybet.com",
  "stake.com", "stake.mba", "stake.us", "stake.bet",
  "stake.fr", "stake.de", "stake.co.uk", "stake.ca", "stake.au",
  "coral.co.uk", "coral.com", "coral.fr", "coral.ie",
  "ladbrokes.com", "williamhill.com", "paddypower.com",
  "skybet.com", "betfair.com", "unibet.com",
  "bwin.com", "888casino.com", "888sport.com", "888poker.com",
  "pokerstars.com", "pokerstars.eu", "pokerstars.uk",
  "partypoker.com", "casumo.com", "leovegas.com",
  "betvictor.com", "betsson.com", "betsafe.com",
  "roobet.com", "rollbit.com", "csgoempire.com",
  "thunderpick.io", "duelbits.com", "bcgame.com",
  "netbet.co.uk", "netbet.com",
  "betmgm.com", "pointsbet.com", "wynnbet.com",
  "betway.com", "bet365.com", "draftkings.com",
  "fanduel.com", "sportsbetting.ag", "mybookie.ag",
  "cloudbet.com", "fortunejack.com", "bitcasino.io",

  // ── Predatory ad networks (serve gambling/scam/adult ads to minors) ───────
  "propellerads.com", "propeller-ads.com",
  "rtbpanda.com",
  "popads.net", "popcash.net",
  "plugrush.com",
  "trafficjunky.com",
  "exoclick.com",
  "juicyads.com",
  "trafficstars.com",
  "adsterra.com",
  "hilltopads.net",
  "clickadu.com",
  "evadav.com",
  "kadam.net",
  "adcash.com",
  "zeropark.com",
  "mgid.com",
  "revcontent.com",

  // ── Fake prize / survey scam sites ────────────────────────────────────────
  "survey-voice.com", "prizegrab.com",
  "claimprize.net", "winprize.org",
  "spintowin.net", "dailyprize.net",
  "specialrewards.net", "giftcardrewards.co",
  "reward-survey.com", "take-survey-win.com",
  "sheingivesback.com", "swagbucks-rewards.com",
  "claimyourgift.net",

  // ── Fake shops (never deliver) ────────────────────────────────────────────
  "luvasti.com", "piloltd.com",
  "trendypalace.com", "dealslands.co.uk",

  // ── Crypto scams ──────────────────────────────────────────────────────────
  "bitconnect.co",
  "moonpay-claim.com", "eth-giveaway.com",
  "bitcoin-doubler.com", "crypto-reward.net",
]);

function isBlockedDomain(hostname) {
  return BLOCKED_DOMAINS.has(hostname) ||
    [...BLOCKED_DOMAINS].some((d) => hostname.endsWith("." + d));
}

const SUSPICIOUS_PATH_PATTERNS = [
  /\/verify[-_]?(account|email|identity|payment|card|billing|info)/i,
  /\/confirm[-_]?(account|email|identity|purchase|payment|billing|card|order)/i,
  /\/account[-_]?(suspended|locked|limited|blocked|compromised|verify|update)/i,
  /\/secure[-_]?(login|signin|access|verify|account|payment)/i,
  /\/update[-_]?(billing|payment|card|account|info|details)/i,
  /\/billing[-_]?(update|verify|confirm|details|info)/i,
  /\/payment[-_]?(update|verify|confirm|details|failed|issue)/i,
  /\/(login|signin|logon)\.(php|asp|html?|jsp)/i,
  /\/prize|\/winner|\/congratulations|\/claim[-_]?reward/i,
  /\/free[-_]?(iphone|gift|money|bitcoin|crypto)/i,
  /\/(wallet|crypto|bitcoin|ethereum)[-_]?(connect|verify|sync|claim)/i,
  /\/recover[-_]?(account|password|access)/i,
  /\/suspended|\/locked[-_]?account|\/unusual[-_]?activity/i,

  // ── Prize / win ad scam patterns (kids clicking ads) ─────────────────────
  /\/you[-_]?(are|have|ve)[-_]?(won|selected|chosen|winner)/i,
  /\/congratulations[-_]?(winner|prize|gift|iphone|samsung|ps5)/i,
  /\/spin([-_]the)?[-_]?(wheel|to[-_]?win|and[-_]?win)/i,
  /\/claim[-_]?(your[-_]?)?(prize|gift|reward|iphone|samsung|ps5|xbox)/i,
  /\/you[-_]?are[-_]?the[-_]?(lucky|selected|chosen)/i,
  /\/limited[-_]?(offer|time|prize|gift)/i,
  /\/survey[-_]?(reward|prize|gift|win|winner)/i,
  /\/(win|won|winner)[-_]?(iphone|samsung|ps5|xbox|macbook|gift|prize)/i,
  /\/lucky[-_]?(winner|draw|spin|wheel|prize)/i,
  /\/gift[-_]?(card|claim|redeem|code|free)/i,
];

const SUSPICIOUS_QUERY_PATTERNS = [
  /[?&](redirect|return|continue|next)=https?:\/\//i,

  // ── Gambling / scam affiliate tracking patterns ───────────────────────────
  // Matches patterns like: d_34142m_18609c_...clickunder (1xbet, melbet, etc.)
  /[?&]tag=d_\d+m_\d+c_/i,
  // Matches PropellerAds / RTBPanda clickunder campaigns
  /clickunder/i,
  // Matches generic affiliate tag patterns used by betting sites
  /[?&](aff_id|affid|affiliate|btag|ref)=[a-z0-9_-]{6,}/i,
  // Matches utm campaigns explicitly targeting display/popunder registration
  /utm_term=[^&]*(popunder|clickunder|display)[^&]*(registration|signup|deposit)/i,
];

const IP_HOSTNAME_RE = /^(\d{1,3}\.){3}\d{1,3}$/;
// Punycode labels (xn--) indicate non-ASCII characters in the domain
// Browsers auto-convert Unicode hostnames to punycode before JS sees them
const HAS_PUNYCODE_RE = /(?:^|\.)xn--/i;
const KEYWORD_STUFFED_RE =
  /(secure|login|verify|account|update|bank|pay|wallet|crypto|support|official|service|signin).{0,3}(secure|login|verify|account|update|bank|pay|wallet|crypto|support|official|service|signin)/i;

// ─── GAMBLING / BETTING HOSTNAME KEYWORDS ────────────────────────────────────
// Blocks any domain that contains these words — covers every variation of
// gambling sites without needing to list every domain individually.
const GAMBLING_HOSTNAME_RE =
  /(^|[-._])(1xbet|1x-bet|1xslot|1xcasino|xbet|bet365|betway|betsport|betonline|betfair|betmaster|betclic|betsson|betsafe|bethard|betfirst|betvictor|bwin|unibet|ladbrokes|william-?hill|paddypower|skybet|pokerstars|partypoker|888casino|888poker|888sport|casinobonus|casinobet|casinogames|casinoonline|gambling|gamble|poker-?stars|online-?casino|live-?casino|roulette|sport-?bet|sportsbet|sportwetten|sportybet|megapari|melbet|linebet|mostbet|parimatch|22bet|pmbet|dafabet|bodog|betboom|pin-?up|marathon-?bet|marathonbet|winline|fonbet|olimpbet|ggbet|gg-?bet|bcgame|rollbit|roobet|csgoempire|thunderpick|duelbits|coral|casumo|leovegas|betmgm|pointsbet|wynnbet|draftkings|fanduel|netbet|betsson|bovada|cloudbet|fortunejack|bitcasino|sportsbetting|mybookie)([-._]|$)/i;

function runHeuristics(url) {
  let hostname, pathname, search;
  try {
    const u = new URL(url);
    hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    pathname = u.pathname;
    search = u.search;
  } catch {
    return { flagged: true, reason: "Malformed URL", confidence: "medium" };
  }

  if (IP_HOSTNAME_RE.test(hostname)) {
    return { flagged: true, reason: "Site uses a raw IP address instead of a domain name", confidence: "high" };
  }

  // 1b. Known scam / predatory domain blocklist
  if (isBlockedDomain(hostname)) {
    return { flagged: true, reason: "Site is on the SafeWatch blocked domain list", confidence: "high" };
  }

  if (HAS_PUNYCODE_RE.test(hostname)) {
    return { flagged: true, reason: "Domain uses lookalike Unicode characters (homograph attack)", confidence: "high" };
  }

  const labels = hostname.split(".");
  const sld = labels[labels.length - 2] || "";
  if (_typoToCanonical.has(sld)) {
    return { flagged: true, reason: `Domain looks like a typosquat of "${_typoToCanonical.get(sld)}"`, confidence: "high" };
  }

  const tld = labels[labels.length - 1];
  if (HIGH_RISK_TLDS.has(tld)) {
    return { flagged: true, reason: `Site uses a high-risk free TLD (.${tld})`, confidence: "low" };
  }

  if (KEYWORD_STUFFED_RE.test(hostname)) {
    return { flagged: true, reason: "Domain contains multiple security keywords (common phishing tactic)", confidence: "high" };
  }

  // Gambling / betting keyword in hostname
  if (GAMBLING_HOSTNAME_RE.test(hostname)) {
    return { flagged: true, reason: "Domain contains a gambling or betting keyword", confidence: "high" };
  }

  for (const host of SUSPICIOUS_HOSTING) {
    if (hostname === host || hostname.endsWith("." + host)) {
      const pathSuspicious = SUSPICIOUS_PATH_PATTERNS.some((re) => re.test(pathname));
      if (pathSuspicious) {
        return { flagged: true, reason: `Phishing page on free hosting platform (${host})`, confidence: "high" };
      }
    }
  }

  for (const re of SUSPICIOUS_PATH_PATTERNS) {
    if (re.test(pathname)) {
      return { flagged: true, reason: "URL path matches a known phishing page pattern", confidence: "medium" };
    }
  }

  for (const re of SUSPICIOUS_QUERY_PATTERNS) {
    if (re.test(search)) {
      return { flagged: true, reason: "URL contains suspicious open redirect parameters", confidence: "medium" };
    }
  }

  // Random-looking hostname: mix of letters+digits, 10+ chars, no real words
  // e.g. "q1ayxwi7tuwrn.bar" — typical gambling/scam redirect domain
  const sld2 = labels.slice(0, -1).join(".");
  const RANDOM_HOSTNAME_RE = /^[a-z0-9]{10,}$/;
  if (RANDOM_HOSTNAME_RE.test(sld2) && /\d/.test(sld2) && /[a-z]/.test(sld2)) {
    return { flagged: true, reason: "Domain appears to be a randomly generated redirect domain (common in scam ad networks)", confidence: "medium" };
  }

  if (hostname.length > 50) {
    return { flagged: true, reason: "Domain name is unusually long — common in generated phishing domains", confidence: "low" };
  }

  return { flagged: false, reason: "", confidence: "low" };
}
