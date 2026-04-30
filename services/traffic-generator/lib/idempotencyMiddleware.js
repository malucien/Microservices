const { randomBytes } = require("crypto");
const { context: otelContext, trace } = require("@opentelemetry/api");
const { suppressTracing } = require("@opentelemetry/core");
const { safeIdempotencyHeader } = require("./idempotency");
const { log } = require("./logger");

/**
 * Build stable idempotency key for POST /execute:
 * X-Idempotency-Key (or Idempotency-Key) → X-Request-Id → body.transaction_id → generated request id.
 * @param {import("express").Request} req
 */
function buildExecuteIdempotencyKey(req) {
  const h = safeIdempotencyHeader(req);
  if (h) {
    return "exec:idem:" + h;
  }
  const xr = (req.get("X-Request-Id") || req.get("X-Request-ID") || "").trim();
  if (xr) {
    return "exec:req:" + xr;
  }
  const b = req.body || {};
  if (b.transaction_id && String(b.transaction_id).trim()) {
    return "exec:txid:" + String(b.transaction_id).trim();
  }
  if (req.requestId) {
    return "exec:gen:" + req.requestId;
  }
  return "exec:gen:" + randomBytes(8).toString("hex");
}

/**
 * @param {import("express").Request} req
 */
function shouldWarnKeySource(req) {
  const b = req.body || {};
  const hasIdem = !!safeIdempotencyHeader(req);
  const hasReq = !!((req.get("X-Request-Id") || req.get("X-Request-ID") || "").trim());
  const hasTx = !!(b.transaction_id && String(b.transaction_id).trim());
  return !hasIdem && !hasReq && !hasTx;
}

/**
 * @param {import("express").Request} req
 * @param {import("http").ServerResponse} res
 * @param {import("express").NextFunction} next
 * @param {{ getCached: (k:string)=>Promise<any>, tryLock:(k:string)=>Promise<boolean> }} store
 */
function sendCachedDuplicate(executeKey, res, data) {
  const act = () => {
    if (res.headersSent) {
      return;
    }
    const sp = trace.getActiveSpan();
    if (sp) {
      sp.setAttribute("app.duplicate_request", true);
      sp.setAttribute("idempotency.key", executeKey);
    }
    return res
      .status(data.status)
      .set("X-Idempotent-Replay", "true")
      .set("X-Duplicate-Request", "true")
      .json(attachDuplicateFlag(data.body));
  };
  return otelContext.with(suppressTracing(otelContext.active()), act);
}

function attachDuplicateFlag(body) {
  if (body && typeof body === "object" && !Array.isArray(body) && !Object.isFrozen(body)) {
    return { ...body, duplicate: true };
  }
  return { result: body, duplicate: true };
}

/**
 * Assigns `req.requestId` for correlation.
 */
function requestIdMiddleware(req, res, next) {
  const incoming = (req.get("X-Request-Id") || req.get("X-Request-ID") || "").trim();
  if (incoming) {
    req.requestId = incoming;
  } else {
    req.requestId = randomBytes(8).toString("hex");
    res.set("X-Request-Id", req.requestId);
    log(
      { msg: "tx_request_id_generated" },
      { id: req.requestId, path: req.path, method: req.method }
    );
  }
  next();
}

/**
 * @param {import('./executeIdempotencyStore').ExecuteIdempotencyStore} store
 */
function createExecuteIdempotencyMiddleware(store) {
  return async function executeIdempotencyMiddleware(req, res, next) {
    if (req.method !== "POST" || req.path !== "/execute") {
      return next();
    }
    if (shouldWarnKeySource(req) && !req.get("X-Idempotency-Key")) {
      log(
        { msg: "tx_idem_key_weak" },
        { hint: "prefer X-Idempotency-Key or X-Request-Id", request_id: req.requestId, path: req.path }
      );
    }

    const executeKey = buildExecuteIdempotencyKey(req);
    req.idempotencyExecutionKey = executeKey;

    const prior = await store.getCached(executeKey);
    if (prior) {
      log(
        { msg: "tx_execute_cache_hit" },
        { idempotency: executeKey, duplicate: true, request_id: req.requestId }
      );
      return sendCachedDuplicate(executeKey, res, prior);
    }

    if (!(await store.tryLock(executeKey))) {
      const again = await store.getCached(executeKey);
      if (again) {
        log(
          { msg: "tx_execute_race_replay" },
          { idempotency: executeKey, duplicate: true, request_id: req.requestId }
        );
        return sendCachedDuplicate(executeKey, res, again);
      }
      if (res.headersSent) {
        return;
      }
      return res.status(409).json({
        err: "duplicate_in_flight",
        message: "A request with the same idempotency key is being processed"
      });
    }

    res.on("finish", () => {
      store.releaseLock(executeKey).catch(() => {});
    });
    res.on("close", () => {
      if (!res.writableEnded) {
        store.releaseLock(executeKey).catch(() => {});
      }
    });

    next();
  };
}

module.exports = {
  buildExecuteIdempotencyKey,
  requestIdMiddleware,
  createExecuteIdempotencyMiddleware,
  sendCachedDuplicate
};
