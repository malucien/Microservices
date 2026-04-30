const { trace, context } = require("@opentelemetry/api");

function ctx() {
  const sc = trace.getSpan(context.active())?.spanContext();
  return { trace_id: sc?.traceId, span_id: sc?.spanId, correlation: sc?.traceId?.slice(0, 8) };
}

function log(ctxMsg, data = {}) {
  const base = typeof ctxMsg === "string" ? { msg: ctxMsg } : { ...ctxMsg };
  const o = { ts: new Date().toISOString(), ...ctx(), ...base, ...data };
  console.log(JSON.stringify(o));
}

module.exports = { log, ctx };
