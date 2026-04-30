const axios = require("axios");
const { getAgents } = require("./agents");
const { getFactoryAxiosDefaults } = require("./config");

/**
 * Create an axios instance that always uses the process-wide `http` / `https` `Agent` pair
 * from `getAgents()` (one Agent each per process; DNS is installed once, not per axios).
 * For production, prefer a single `getHttpClient()` from `lib/httpClient.js` and pass per-call options.
 *
 * @param {import("axios").AxiosRequestConfig} [config]
 */
function createHttpClient(config = {}) {
  const { httpAgent, httpsAgent } = getAgents();
  const base = getFactoryAxiosDefaults();
  const merged = {
    ...base,
    ...config,
    httpAgent,
    httpsAgent,
    headers: {
      ...base.headers,
      ...(config.headers || {})
    }
  };
  if (config.validateStatus !== undefined) {
    merged.validateStatus = config.validateStatus;
  }
  return axios.create(merged);
}

module.exports = { createHttpClient };
