const { httpClient } = require("./httpClient");
const { context: otelContext } = require("@opentelemetry/api");
const { suppressTracing } = require("@opentelemetry/core");
const { log } = require("./logger");

const CHAOS = process.env.CHAOS_URL || "http://chaos-engine:3010";

/** When set (default in compose), skip chaos HTTP, injected latency, and artificial jitter — fast stable paths. */
const CHAOS_DISABLED =
  process.env.CHAOS_DISABLED === "1" || String(process.env.CHAOS_DISABLED || "").toLowerCase() === "true";

/** Optional simulated jitter cap in ms (0 = none). Ignored when CHAOS_DISABLED. */
function jitterMs() {
  const n = +(process.env.CHAOS_JITTER_MAX_MS || "0");
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function jitter() {
  const max = jitterMs();
  if (max <= 0) {
    return Promise.resolve();
  }
  return new Promise((r) => setTimeout(r, Math.random() * max));
}

/**
 * Chaos HTTP is non-business; do not create child HTTP spans in the app trace
 * (keeps the trace tree to real service work only).
 * @param {string} service
 */
async function applyChaos(service) {
  if (CHAOS_DISABLED) {
    return;
  }
  return otelContext.with(suppressTracing(otelContext.active()), async () => {
    try {
      const { data } = await httpClient.get(`${CHAOS}/effect`, { params: { service }, timeout: 2000, validateStatus: () => true });
      if (data && data.latencyMs) {
        await new Promise((r) => setTimeout(r, +data.latencyMs));
      }
      if (data && data.error500) {
        const e = new Error("chaos_inject_500");
        e.status = 500;
        throw e;
      }
    } catch (e) {
      if (e.status) {
        throw e;
      }
      log({ msg: "chaos_unavailable" }, { err: e.message });
    }
  });
}

/**
 * @param {string} service
 */
async function withChaos(service) {
  if (CHAOS_DISABLED) {
    return;
  }
  await applyChaos(service);
  await jitter();
}

module.exports = { withChaos, applyChaos, jitter };
