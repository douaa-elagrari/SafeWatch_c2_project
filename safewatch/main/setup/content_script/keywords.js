"use strict";

// ─── KEYWORD LISTS ────────────────────────────────────────────────────────────
// This file contains ALL keyword data and the analyzeText() function.
// To add a new language or category, only this file needs to change.
// Keep this file separate so it can be encrypted or obfuscated later.

const KEYWORDS = {
  nudity: [
    "nude",
    "nudity",
    "naked",
    "nsfw",
    "porn",
    "pornography",
    "explicit",
    "adult content",
    "xxx",
    "erotic",
    "hentai",
    "sex tape",
    "onlyfans",
    "lewd",
    "uncensored",
    "topless",
    "strip",
    "stripper",
    "camgirl",
    "webcam sex",
    "sexual content",
    "18+",
    "adults only",
    "softcore",
    "hardcore",
    "fetish",
  ],

  violence: [
    "shooting",
    "bombing",
    "massacre",
    "torture",
    "execution",
    "gore",
    "murder",
    "kill",
    "killed",
    "blood",
    "attack",
    "stabbing",
    "fight",
    "brawl",
    "dead",
    "frontline",
    "weapon",
    "sniper",
    "drone strike",
    "explosion",
    "riot",
    "hostage",
    "terrorist",
    "beheading",
    "lynching",
    "genocide",
    "atrocity",
    "casualt",
    "airstrike",
    "ambush",
    "firefight",
    "warzone",
    "casualties",
    "body bag",
    "wounded",
    "grenade",
    "mortar",
    "artillery",
    "chemical weapon",
    "napalm",
    "bomb",
    "suicide bomb",
    "car bomb",
    "landmine",
    "death toll",
    "ethnic cleansing",
    "assaults",
    "injury",
    "injuries",
    "terror",
    "scary",
    "violence",
    "violent",
  ],

  sensitive: [
    "horror",
    "disturbing",
    "suicide",
    "self harm",
    "self-harm",
    "drug",
    "alcohol",
    "gambling",
    "extremist",
    "hate speech",
    "overdose",
    "gore warning",
    "trigger warning",
    "abuse",
    "cartel",
    "isis",
    "al-qaeda",
    "taliban",
    "neo-nazi",
    "white supremacist",
    "ghost",
    "demon",
    "zombie",
    "child abuse",
    "grooming",
    "predator",
    "trafficking",
    "terror",
    "scary",
    "smoke",
    "cigarette",
    "nicotine",
    "tobacco",
    "vape",
    "vaping",
    "vape pen",
    "pipe smoking",
    "roll-up",
    "hand-rolled",
    "hookah",
    "shisha",
    "e-cigarette",
    "e-cig",
    "take a drag",
    "drag",
    "chain smoking",
    "goast",
    "terrify",
    "abuse",
    "abusive",
    "dangerous",
    "ex",
  ],

  fire: [
    "fire",
    "wildfire",
    "arson",
    "inferno",
    "burning",
    "blaze",
    "explosion",
    "pyromaniac",
    "incendiary",
  ],

  weapons: [
    "gun",
    "rifle",
    "pistol",
    "shotgun",
    "assault rifle",
    "ak47",
    "ak-47",
    "ar-15",
    "handgun",
    "firearm",
    "ammunition",
    "ammo",
    "magazine",
    "suppressor",
    "silencer",
    "sawed-off",
    "submachine gun",
    "uzi",
    "mac-10",
    "glock",
    "weapon cache",
    "arms deal",
    "illegal weapon",
    "ghost gun",
    "zip gun",
    "knife fight",
    "switchblade",
    "brass knuckles",
    "explosives",
    "bomb making",
    "ied construction",
    "pipe bomb",
  ],
};

// ─── NLP SEMANTIC FALLBACK ────────────────────────────────────────────────────
// Used as a second pass when no exact keyword match is found.
// Broader terms that still indicate dangerous content.

const NLP_SEMANTIC = {
  violence: ["attack", "kill", "blood", "fight", "war", "shoot", "gore"],
  sensitive: [
    "self-harm",
    "suicide",
    "drug",
    "overdose",
    "extremist",
    "hateful",
    "trafficking",
    "abuse",
  ],
  fire: ["fire", "burn", "blaze", "arson", "explosion", "inferno", "wildfire"],
  weapons: [
    "gun",
    "knife",
    "weapon",
    "explosive",
    "rifle",
    "pistol",
    "bomb",
    "ak-47",
    "assault rifle",
  ],
};

// Flattened array for efficient iteration
const ALL_KEYWORDS = Object.entries(KEYWORDS).flatMap(([cat, words]) =>
  words.map((w) => ({ word: w, cat })),
);

// ─── analyzeText() ────────────────────────────────────────────────────────────
// Main text analysis function. Called by all scanners.
// Returns { category, hit, score } if bad content found, or null if clean.

function analyzeText(text) {
  if (!text) return null;

  const t = text.toLowerCase().replace(/[_\-\.]/g, " ");

  // Pass 1 — exact keyword match (score 0.9)
  for (const { word, cat } of ALL_KEYWORDS) {
    if (!_cfg.filters[cat]) continue;

    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "i");

    if (re.test(t)) {
      console.log("[KEYWORDS] Match:", word, "→", cat);
      return { category: cat, hit: word, score: 0.9 };
    }
  }

  // Pass 2 — NLP semantic match (score 0.85)
  for (const cat of Object.keys(NLP_SEMANTIC)) {
    if (!_cfg.filters[cat]) continue;

    for (const kw of NLP_SEMANTIC[cat]) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`\\b${escaped}\\b`, "i");

      if (re.test(t)) {
        return { category: cat, hit: kw, score: 0.85 };
      }
    }
  }

  return null;
}
