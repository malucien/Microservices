const express = require("express");
const { httpClient } = require("./lib/httpClient");
const { randomInt } = require("crypto");
const { trace, SpanStatusCode } = require("@opentelemetry/api");
const { withChaos } = require("./lib/chaos");
const { createExecuteIdempotencyStore } = require("./lib/executeIdempotencyStore");
const { requestIdMiddleware, createExecuteIdempotencyMiddleware } = require("./lib/idempotencyMiddleware");
const { log } = require("./lib/logger");
const emitDash = require("./lib/dash-emit");
const { createNodeCache } = require("./lib/executeContext");

const app = express();
app.use(express.json());
app.use(requestIdMiddleware);
const executeIdemStore = createExecuteIdempotencyStore();
app.use(createExecuteIdempotencyMiddleware(executeIdemStore));

const PORT = process.env.PORT || 3003;
const A = process.env.ACCOUNT_URL || "http://account-service:3002";
const FU = process.env.FRAUD_URL || "http://fraud-service:3005";
const P = process.env.PAYMENT_URL || "http://payment-service:3004";
const N = process.env.NOTIFY_URL || "http://notification-service:3006";

function buildOutboundHeaders(req, more) {
  return {
    ...(req && req.requestId ? { "X-Request-Id": req.requestId } : {}),
    ...more
  };
}

/**
 * No implicit retries; single outbound call (retries, if any, are centralized in shared HTTP only).
 */
function postJson(url, body, extraHeaders, req) {
  return httpClient.post(url, body, {
    timeout: +(process.env.TX_HTTP_TIMEOUT_MS || "") || 15000,
    validateStatus: () => true,
    headers: buildOutboundHeaders(req, extraHeaders)
  });
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "transaction-service" }));
app.post("/reconcile", async (_req, res) => {
  try {
    await withChaos("transaction-service");
    log({ msg: "tx_reconcile" });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ e: 1 });
  }
});

app.post("/execute", async (req, res) => {
  const t0 = Date.now();
  const execKey = req.idempotencyExecutionKey;
  if (!execKey) {
    return res.status(500).json({ e: 1, err: "idempotency_key" });
  }

  const b = req.body || {};
  const type = b.type;
  const fromUser = b.fromUser;
  const toUser = b.toUser;
  const id =
    (b.transaction_id && String(b.transaction_id).trim()) || "tx_" + Date.now() + "_" + randomInt(1e6);
  const { amount: ra } = b;
  const amt = Math.max(1, Math.abs((ra | 0) + randomInt(3) - 1));
  const u = (fromUser || b.user || "u1") + "";
  const tto = toUser && (String(toUser).trim() + "") !== u ? (String(toUser).trim() + "") : null;
  const sc = trace.getActiveSpan() && trace.getActiveSpan().spanContext();
  const tr = (sc && sc.traceId) || "n_" + String(randomInt(1e7));

  async function finish(status, body, cacheable) {
    if (execKey && cacheable) {
      await executeIdemStore.setCached(execKey, status, body);
    }
    if (res.headersSent) {
      return;
    }
    return res.status(status).json(body);
  }

  /** Non-blocking: dashboard must not extend critical path (was inflating latency_ms avg ~1s+). */
  function scheduleDash(status, latencyMs) {
    const path =
      status === "success"
        ? ["api-gateway", "transaction-service", "fraud-service", "payment-service", "notification-service"]
        : ["api-gateway", "transaction-service", "fraud-service", "payment-service"];
    void emitDash({
      transaction_id: id,
      type,
      amount: amt,
      status,
      latency_ms: latencyMs,
      trace_id: tr,
      path,
      timestamp: new Date().toISOString()
    }).catch(() => {});
  }

  try {
    await withChaos("transaction-service");
    /** Single-request orchestration cache (idempotent reads / snapshots). */
    const execCtx = createNodeCache();
    if (type === "transfer" && !tto) {
      const lm = Date.now() - t0;
      await finish(400, { err: "to" }, true);
      scheduleDash("failed", lm);
      return;
    }
    if (!["transfer", "withdraw", "deposit"].includes(type)) {
      const lm = Date.now() - t0;
      await finish(400, { err: "type" }, true);
      scheduleDash("failed", lm);
      return;
    }
    let velocityForFraud = null;
    if (type === "transfer" && tto) {
      const batch = await execCtx.getOr("transfer-ledger:" + id, () => postTransferBatch(u, tto, amt, id, req));
      if (!batch.ok) {
        const lm = Date.now() - t0;
        await finish(400, { err: batch.err || "debit" }, true);
        scheduleDash("failed", lm);
        return;
      }
      velocityForFraud = batch.velocity_subject;
    } else if (type === "withdraw") {
      const ar = await adj(u, -amt, id, req);
      if (!ar.ok) {
        const lm = Date.now() - t0;
        await finish(400, { err: "w" }, true);
        scheduleDash("failed", lm);
        return;
      }
      if (ar.body && typeof ar.body.lastPeriodOps === "number") {
        velocityForFraud = { user: u, lastPeriodOps: ar.body.lastPeriodOps };
      }
    } else if (type === "deposit") {
      const ar = await adj(u, +amt, id, req);
      if (!ar.ok) {
        const lm = Date.now() - t0;
        await finish(500, { err: "d" }, false);
        scheduleDash("failed", lm);
        return;
      }
      if (ar.body && typeof ar.body.lastPeriodOps === "number") {
        velocityForFraud = { user: u, lastPeriodOps: ar.body.lastPeriodOps };
      }
    }
    const fraudBody = { user: u, amount: amt, type, transaction_id: id };
    if (velocityForFraud) {
      fraudBody.velocity_subject = velocityForFraud;
    }
    const [fR, pR] = await Promise.all([
      postJson(FU + "/evaluate", fraudBody, { "X-Idempotency-Key": id + "-fraud" }, req),
      pay3(u, amt, id, req)
    ]);
    const fraudOK = fR && fR.data && fR.data.allow === true;
    const payOK = pR && pR.data && pR.data.status === "success" && pR.status < 300;
    if (!fraudOK || !payOK) {
      if (type === "transfer" && tto) {
        await postJson(
          A + "/adjust-batch",
          {
            transaction_id: id + "-rollback",
            velocity_user: u,
            ops: [
              { user: tto, delta: -amt, request_id: id + "-rb-" + tto + "-m" },
              { user: u, delta: +amt, request_id: id + "-rb-" + u + "-p" }
            ]
          },
          { "X-Idempotency-Key": id + "-batch-rollback" },
          req
        ).catch(() => {});
      } else if (type === "withdraw") {
        await adj(u, +amt, id, req).catch(() => {});
      } else {
        await adj(u, -amt, id, req).catch(() => {});
      }
      const lm = Date.now() - t0;
      await finish(409, { id, err: "fraud_or_pay" }, true);
      scheduleDash("failed", lm);
      return;
    }
    setImmediate(() => {
      postJson(
        N + "/send",
        { user: u, event: "tx", ref: id, amount: amt },
        { "X-Idempotency-Key": "notify-" + id },
        req
      ).catch(() => {});
    });
    const lmOk = Date.now() - t0;
    const span = trace.getActiveSpan();
    if (span) {
      span.setStatus({ code: SpanStatusCode.OK });
    }
    await finish(200, { id, type, amount: amt, trace_id: tr }, true);
    scheduleDash("success", lmOk);
    return;
  } catch (e) {
    const span = trace.getActiveSpan();
    if (span) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: (e && e.message) || "execute" });
    }
    try {
      scheduleDash("failed", Date.now() - t0);
    } catch {
      0;
    }
    if (!res.headersSent) {
      return res.status(500).json({ e: 1 });
    }
  }
});

/** Idempotent at payment by txId / idempotency header; single call (no local retry). */
async function pay3(u, a, i, req) {
  return postJson(
    P + "/pay",
    { user: u, amount: a, txId: i, transaction_id: i },
    { "X-Idempotency-Key": "pay-" + i },
    req
  );
}

/** One adjust call per part; no local retry. */
async function adj(user, d, tx, req) {
  const part = tx + "-adj-" + user + "-" + (d | 0);
  const r = await postJson(
    A + "/adjust",
    { user, delta: d | 0, request_id: part, transaction_id: tx },
    { "X-Idempotency-Key": part },
    req
  );
  if (r && r.status < 400) {
    return { ok: true, body: r.data };
  }
  return { ok: false, body: r && r.data };
}

/**
 * Transfer debit + credit in one HTTP round-trip; includes velocity for fraud (no extra account GET in fraud-service).
 */
async function postTransferBatch(from, to, amt, txId, req) {
  const r = await postJson(
    A + "/adjust-batch",
    {
      transaction_id: txId,
      velocity_user: from,
      ops: [
        { user: from, delta: -amt, request_id: txId + "-adj-" + from + "-" + (-amt) },
        { user: to, delta: +amt, request_id: txId + "-adj-" + to + "-" + (+amt) }
      ]
    },
    { "X-Idempotency-Key": txId + "-batch-adj" },
    req
  );
  if (r && r.status < 400 && r.data && r.data.ok && r.data.velocity_subject) {
    return { ok: true, velocity_subject: r.data.velocity_subject };
  }
  const d = r && r.data;
  const at = d && typeof d.at === "number" ? d.at : -1;
  if (at === 0) {
    return { ok: false, err: "debit" };
  }
  if (at === 1) {
    return { ok: false, err: "credit" };
  }
  return { ok: false, err: "ledger" };
}

app.use((_e, _req, res) => res.status(500).json({ e: 1 }));
app.listen(PORT, "0.0.0.0", () => log({ msg: "tx_listen" }, { port: PORT }));
