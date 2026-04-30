const http = require("http");
const https = require("https");
const { agentOptions } = require("./config");

/**
 * One pool per **process** on `globalThis` so the same keep-alive + DNS cache is used even if
 * `require()` ever resolved this module through more than one path (symlinks / edge bundlers).
 * @type {{ httpAgent: import("http").Agent, httpsAgent: import("https").Agent, dnsLookup: import("cacheable-lookup") | null } | undefined}
 */
const POOL_KEY = "__ghostLayerHttpPool_v1";

/**
 * Pooled, keep-alive agents — exactly one `http` + one `https` `Agent` per process.
 * One `CacheableLookup` per process, installed on both agents (process-level DNS cache, not per axios).
 */
function getAgents() {
  const g = globalThis;
  if (g[POOL_KEY]) {
    const p = g[POOL_KEY];
    return { httpAgent: p.httpAgent, httpsAgent: p.httpsAgent };
  }

  const httpAgent = new http.Agent({ ...agentOptions });
  const httpsAgent = new https.Agent({ ...agentOptions });
  let dnsLookup = null;
  try {
    // eslint-disable-next-line import/no-extraneous-dependencies, global-require
    const CacheableLookup = require("cacheable-lookup");
    dnsLookup = new CacheableLookup();
    dnsLookup.install(httpAgent);
    dnsLookup.install(httpsAgent);
  } catch {
    0;
  }

  g[POOL_KEY] = { httpAgent, httpsAgent, dnsLookup };
  return { httpAgent, httpsAgent };
}

module.exports = { getAgents };
