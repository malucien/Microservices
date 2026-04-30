const { createHttpClient } = require("./httpClientFactory");
const { getAgents } = require("./agents");
const { resolveService, defaults, envKeys } = require("./serviceResolver");
const config = require("./config");

module.exports = {
  createHttpClient,
  getAgents,
  resolveService,
  serviceDefaults: defaults,
  serviceEnvKeys: envKeys,
  config
};
