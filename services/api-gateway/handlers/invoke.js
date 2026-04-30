const { randomInt } = require("crypto");
const { httpClient, resolveService } = require("../lib/httpClient");
const { withChaos } = require("../lib/chaos");
const { log } = require("../lib/logger");

const A = () => resolveService("auth");
const B = () => resolveService("account");
const T = () => resolveService("transaction");

/**
 * @param {import("express").Request} req
 * @returns {Promise<{ status: number, body: object }>}
 */
async function runHealth() {
  return { status: 200, body: { ok: true, service: "api-gateway" } };
}

/**
 * @param {import("express").Request} req
 */
async function runMeta() {
  const fromEnv = (process.env.HEALTH_URLS || "")
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const urls = fromEnv.length
    ? fromEnv
    : [
        A() + "/health",
        B() + "/health",
        T() + "/health",
        resolveService("payment") + "/health",
        resolveService("fraud") + "/health",
        resolveService("notification") + "/health",
        resolveService("dashboard") + "/health",
        resolveService("chaos") + "/health"
      ];
  let o = 0;
  for (const h of urls) {
    try {
      if ((await httpClient.get(h, { timeout: 2000, validateStatus: () => true })).status < 500) {
        o++;
      }
    } catch {
      0;
    }
  }
  return { status: 200, body: { activeServices: o, total: urls.length } };
}

/**
 * @param {import("express").Request} req
 */
async function runLogin(req) {
  try {
    await withChaos("api-gateway");
    const r = await httpClient.post(A() + "/login", req.body, {
      timeout: 15000,
      headers: { "x-ghost-path": "api-gateway" },
      validateStatus: () => true
    });
    return { status: r.status, body: r.data };
  } catch {
    return { status: 500, body: { e: 1 } };
  }
}

/**
 * @param {import("express").Request} req
 */
async function runBalance(req) {
  try {
    await withChaos("api-gateway");
    if (randomInt(100) < 5) {
      return { status: 503, body: { err: "shed" } };
    }
    const u = String((req.query && req.query.user) || "u1");
    const r = await httpClient.get(B() + "/balance?user=" + u, {
      timeout: 10000,
      headers: { "x-ghost-path": "api-gateway" },
      validateStatus: () => true
    });
    return { status: r.status, body: r.data };
  } catch {
    return { status: 500, body: { e: 1 } };
  }
}

/**
 * @param {import("express").Request} req
 * @param {string} type
 */
async function runExecute(req, type) {
  try {
    await withChaos("api-gateway");
    const b = { ...(req.body || {}), type };
    b.fromUser = b.fromUser || b.user || "u1";
    if (type === "transfer" && b.to) {
      b.toUser = b.to;
    }
    const h = { "x-ghost-path": "api-gateway" };
    const idem = req.get("X-Idempotency-Key") || req.get("Idempotency-Key");
    if (idem) {
      h["X-Idempotency-Key"] = idem;
    }
    h["X-Request-Id"] = req.get("X-Request-Id") || req.get("X-Request-ID") || req.id;
    const r = await httpClient.post(T() + "/execute", b, { timeout: 50000, headers: h, validateStatus: () => true });
    return { status: r.status, body: r.data };
  } catch (e) {
    log({ msg: "g_e" });
    return { status: 500, body: { e: 1 } };
  }
}

const routes = {
  health: runHealth,
  meta: (req) => runMeta(),
  login: (req) => runLogin(req),
  balance: (req) => runBalance(req),
  transfer: (req) => runExecute(req, "transfer"),
  withdraw: (req) => runExecute(req, "withdraw"),
  deposit: (req) => runExecute(req, "deposit")
};

/**
 * @param {import("express").Request} req
 * @param {keyof typeof routes} key
 */
function invokeByRouteKey(req, key) {
  const fn = routes[key];
  if (typeof fn !== "function") {
    return null;
  }
  return fn(req);
}

module.exports = { runHealth, runMeta, runLogin, runBalance, runExecute, invokeByRouteKey, routes };
