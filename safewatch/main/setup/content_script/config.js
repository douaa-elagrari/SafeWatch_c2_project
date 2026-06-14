"use strict";

// ─── CONFIG CACHE ─────────────────────────────────────────────────────────────
// Holds the current user settings loaded from chrome.storage.local.
// Every other file checks _cfg before doing anything.
// Must be loaded FIRST in manifest.json content_scripts list.

let _cfg = {
  enabled: true,
  kidsMode: true,
  filters: {
    nudity: true,
    violence: true,
    sensitive: true,
    fire: true,
    weapons: true,
  },
  mlEnabled: true,
};

function refreshConfig() {
  return new Promise((r) =>
    chrome.storage.local.get(
      ["enabled", "kidsMode", "filters", "mlEnabled"],
      (d) => {
        _cfg = {
          enabled: d.enabled !== false,
          kidsMode: d.kidsMode !== false,
          filters: d.filters || {
            nudity: true,
            violence: true,
            sensitive: true,
            fire: true,
            weapons: true,
          },
          mlEnabled: d.mlEnabled !== false,
        };
        r(_cfg);
      },
    ),
  );
}

// Re-load config whenever the user changes a setting in the popup
chrome.storage.onChanged.addListener((changes) => {
  if (
    changes.enabled ||
    changes.filters ||
    changes.kidsMode ||
    changes.mlEnabled
  ) {
    refreshConfig();
  }
});
