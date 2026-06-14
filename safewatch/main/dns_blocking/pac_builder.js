// This module generates a PAC (Proxy Auto-Configuration) script based on provided domain and IP.
// In other words, it creates a JavaScript function that Chrome can use to determine how to route
// network requests. If a website comes from a blocked domain or IP, we route it to a dead port
// to block it at the network level.
//
// NOTE: PAC only reliably blocks HTTP traffic. For HTTPS, DNR rules in main.js are used instead.
// PAC is kept here as a secondary/redundant layer for HTTP.

"use strict";

// Pure PAC generator — does not depend on SW_BLOCKED_DOMAINS/IPs directly.
function buildPacScript(domains, ips) {
  const domainEntries = domains.map((d) => `"${d}":1`).join(",");
  const ipEntries = ips.map((ip) => `"${ip}":1`).join(",");

  console.log(
    "[PAC_BUILDER] Building PAC script with domains:",
    domains.length,
  );
  console.log(
    "[PAC_BUILDER] Domain entries preview:",
    domainEntries.substring(0, 100) + "...",
  );
  console.log(
    "[PAC_BUILDER] stormfront.org in domains:",
    domains.includes("stormfront.org"),
  );

  return `
var SW_DOMAINS = {${domainEntries}};
var SW_IPS = {${ipEntries}};

function normalizeHost(host) {
  var h = host.toLowerCase();
  if (h.charAt(h.length - 1) === '.') h = h.slice(0, -1);
  if (h.charAt(0) === '[' && h.charAt(h.length - 1) === ']') h = h.slice(1, -1);
  return h;
}

function isDomainBlocked(host) {
  var h = normalizeHost(host);
  if (SW_DOMAINS[h]) return true;
  var parts = h.split('.');
  for (var i = 1; i < parts.length - 1; i++) {
    if (SW_DOMAINS[parts.slice(i).join('.')]) return true;
  }
  return false;
}

function isIpBlocked(host) {
  var h = normalizeHost(host);
  if (SW_IPS[h]) return true;
  try {
    var ip = dnsResolve(h);
    if (ip && SW_IPS[ip]) return true;
  } catch(e) {}
  return false;
}

function FindProxyForURL(url, host) {
  host = normalizeHost(host);

  if (isPlainHostName(host)) return "DIRECT";
  if (host === "localhost") return "DIRECT";
  if (isInNet(host, "127.0.0.0", "255.0.0.0")) return "DIRECT";
  if (isInNet(host, "10.0.0.0", "255.0.0.0")) return "DIRECT";
  if (isInNet(host, "172.16.0.0", "255.240.0.0")) return "DIRECT";
  if (isInNet(host, "192.168.0.0", "255.255.0.0")) return "DIRECT";

  // Block domains/IPs from blacklist via dead port (HTTP only — HTTPS is handled by DNR)
  if (isDomainBlocked(host) || isIpBlocked(host)) return "PROXY 127.0.0.1:1";

  return "DIRECT";
}
`;
}

// FIX: removed "module.exports = { buildPacScript };" — that line causes a
// ReferenceError crash in a Service Worker (CommonJS is not supported).
// buildPacScript is global via importScripts and needs no export.
