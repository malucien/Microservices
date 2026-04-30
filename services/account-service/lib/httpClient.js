/**
 * Per-process singleton HTTP client for all services (lib/ is symlinked into each service).
 * Behavior lives only in /shared/http — this file just instantiates the factory once.
 */
const path = require("path");
const { createHttpClient } = require(path.join(__dirname, "..", "shared", "http", "httpClientFactory"));
const { getAgents } = require(path.join(__dirname, "..", "shared", "http", "agents"));
const { resolveService, defaults, envKeys } = require(path.join(__dirname, "..", "shared", "http", "serviceResolver"));

const CLIENT_KEY = "__ghostLayerHttpAxios_v1";

function getHttpClient() {
  const g = globalThis;
  if (!g[CLIENT_KEY]) {
    g[CLIENT_KEY] = createHttpClient();
  }
  return g[CLIENT_KEY];
}

module.exports = {
  getHttpClient,
  createHttpClient,
  getAgents,
  resolveService,
  serviceUrlDefaults: defaults,
  serviceUrlEnvKeys: envKeys
};

Object.defineProperty(module.exports, "httpClient", {
  enumerable: true,
  get: getHttpClient
});

Object.defineProperty(module.exports, "httpAgent", {
  enumerable: true,
  get: () => getAgents().httpAgent
});

Object.defineProperty(module.exports, "httpsAgent", {
  enumerable: true,
  get: () => getAgents().httpsAgent
});
