"use strict";

async function installPacBlock() {
  console.log("[PAC] Installing PAC for blacklist + ad blocking...");
  console.log("[PAC] SW_BLOCKED_DOMAINS:", SW_BLOCKED_DOMAINS?.length || 0);
  console.log("[PAC] SW_BLOCKED_IPS:", SW_BLOCKED_IPS?.length || 0);
  console.log("[PAC] AD_DOMAINS:", AD_DOMAINS?.length || 0);

  // Build combined PAC script with blacklist and ad blocking
  const blacklistPac = buildPacScript(
    SW_BLOCKED_DOMAINS || [],
    SW_BLOCKED_IPS || [],
  );
  const adPacLogic = generateAdPacLogic();
  const combinedPacScript = blacklistPac.replace(
    '  // Block domains/IPs from blacklist via dead port (HTTP only — HTTPS is handled by DNR)\n  if (isDomainBlocked(host) || isIpBlocked(host)) return "PROXY 127.0.0.1:1";\n\n  return "DIRECT";',
    `  // Block domains/IPs from blacklist via dead port (HTTP only — HTTPS is handled by DNR)
  if (isDomainBlocked(host) || isIpBlocked(host)) return "PROXY 127.0.0.1:1";

${adPacLogic}

  return "DIRECT";`,
  );

  console.log(
    "[PAC] Generated combined PAC script length:",
    combinedPacScript.length,
  );

  //doing this for verification
  console.log(
    "[PAC] First 10 blocked domains:",
    (SW_BLOCKED_DOMAINS || []).slice(0, 10),
  );
  console.log("[PAC] First 10 ad domains:", (AD_DOMAINS || []).slice(0, 10));

  chrome.proxy.settings.set(
    {
      value: {
        mode: "pac_script",
        pacScript: { data: combinedPacScript, mandatory: true },
      },
      scope: "regular",
    },
    () => {
      if (chrome.runtime.lastError) {
        console.error(
          "[PAC] Install failed:",
          chrome.runtime.lastError.message,
        );
      } else {
        console.log(
          "[PAC] PAC installed —",
          (SW_BLOCKED_DOMAINS?.length || 0) + (AD_DOMAINS?.length || 0),
          "domains (",
          SW_BLOCKED_DOMAINS?.length || 0,
          "blacklist +",
          AD_DOMAINS?.length || 0,
          "ads),",
          SW_BLOCKED_IPS?.length || 0,
          "IPs blocked via PAC",
        );

        // Verify the PAC script was set correctly
        chrome.proxy.settings.get({}, (config) => {
          console.log("[PAC] Current proxy config:", config);
          if (config.value && config.value.mode === "pac_script") {
            console.log("[PAC] PAC script is active");
          } else {
            console.warn(
              "[PAC] PAC script is NOT active, current mode:",
              config.value?.mode,
            );
          }
        });
      }
    },
  );
}

// startup
installPacBlock();
