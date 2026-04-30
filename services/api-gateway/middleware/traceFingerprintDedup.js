const { trace, context } = require("@opentelemetry/api");
const { log } = require("../lib/logger");

const TTL_MS = Math.min(60_000, Math.max(500, +(process.env.GW_DEDUP_TTL_MS || "") || 2_500));
const seen = new Map();

function resolveTraceId(req) {
  try {
    const sc = trace.getSpan(context.active())?.spanContext();
    if (sc && sc.traceId && sc.traceId !== "00000000000000000000000000000000") {
      return sc.traceId;
    }
  } catch {
    0;
  }
  const b3 = (req.get("X-B3-TraceId") || req.get("x-b3-traceid") || "").trim();
  if (b3) {
    return b3;
  }
  const tp = (req.get("traceparent") || req.get("Traceparent") || "").trim();
  if (tp) {
    const p = tp.split("-");
    if (p[1] && p[1].length >= 16) {
      return p[1];
    }
  }
  return "";
}

/**
 * Short-TTL deduplication: same (method, originalUrl, trace id) within `TTL_MS` returns 409.
 * Entries are removed by sweep when older than `TTL_MS` (process-global Map).
 * If no trace id, skip (avoids collapsing traffic without distributed tracing).
 */
module.exports = function traceFingerprintDedup(req, res, next) {
  if (req.method === "GET" && req.path === "/health") {
    return next();
  }

  const tr = resolveTraceId(req);
  if (!tr) {
    return next();
  }

  const u = (req.originalUrl != null ? req.originalUrl : req.url) || "";
  const key = req.method + "\0" + u + "\0" + tr;
  const now = Date.now();
  for (const [k, t] of seen.entries()) {
    if (now - t > TTL_MS) {
      seen.delete(k);
    }
  }

  if (seen.has(key)) {
    log(
      { msg: "gw_dedup_blocked" },
      { method: req.method, path: req.path, trace_tail: tr.slice(0, 8), duplicate: true }
    );
    return res.status(409).json({
      err: "duplicate_in_flight",
      message: "Request already processed for this trace and URL"
    });
  }

  seen.set(key, now);

  return next();
};

