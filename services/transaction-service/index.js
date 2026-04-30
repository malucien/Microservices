const express = require("express");
const { httpClient } = require("./lib/httpClient");
const { randomInt } = require("crypto");
const { trace, SpanStatusCode } = require("@opentelemetry/api");
const { withChaos } = require("./lib/chaos");
const { createExecuteIdempotencyStore } = require("./lib/executeIdempotencyStore");
const { requestIdMiddleware, createExecuteIdempotencyMiddleware } = require("./lib/idempotencyMiddleware");
const { log } = require("./lib/logger");
const emitDash = require("./lib/dash-emit");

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
    timeout: 15000,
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

  async function emit1(status) {
    const p =
      status === "success"
        ? ["api-gateway", "transaction-service", "fraud-service", "payment-service", "notification-service"]
        : ["api-gateway", "transaction-service", "fraud-service", "payment-service"];
    return emitDash({
      transaction_id: id,
      type,
      amount: amt,
      status,
      latency_ms: Date.now() - t0,
      trace_id: tr,
      path: p,
      timestamp: new Date().toISOString()
    });
  }

  try {
    await withChaos("transaction-service");
    if (type === "transfer" && !tto) {
      await emit1("failed");
      return finish(400, { err: "to" }, true);
    }
    if (!["transfer", "withdraw", "deposit"].includes(type)) {
      await emit1("failed");
      return finish(400, { err: "type" }, true);
    }
    if (type === "transfer" && tto) {
      if (!(await adj(u, -amt, id, req))) {
        await emit1("failed");
        return finish(400, { err: "debit" }, true);
      }
      if (!(await adj(tto, +amt, id, req))) {
        await adj(u, +amt, id, req);
        await emit1("failed");
        return finish(400, { err: "credit" }, true);
      }
    } else if (type === "withdraw" && !(await adj(u, -amt, id, req))) {
      await emit1("failed");
      return finish(400, { err: "w" }, true);
    } else if (type === "deposit" && !(await adj(u, +amt, id, req))) {
      await emit1("failed");
      return finish(500, { err: "d" }, false);
    }
    const [fR, pR] = await Promise.all([
      postJson(
        FU + "/evaluate",
        { user: u, amount: amt, type, transaction_id: id },
        { "X-Idempotency-Key": id + "-fraud" },
        req
      ),
      pay3(u, amt, id, req)
    ]);
    const fraudOK = fR && fR.data && fR.data.allow === true;
    const payOK = pR && pR.data && pR.data.status === "success" && pR.status < 300;
    if (!fraudOK || !payOK) {
      if (type === "transfer" && tto) {
        await adj(tto, -amt, id, req).catch(() => {});
        await adj(u, +amt, id, req).catch(() => {});
      } else if (type === "withdraw") {
        await adj(u, +amt, id, req).catch(() => {});
      } else {
        await adj(u, -amt, id, req).catch(() => {});
      }
      await emit1("failed");
      return finish(409, { id, err: "fraud_or_pay" }, true);
    }
    setImmediate(() => {
      postJson(
        N + "/send",
        { user: u, event: "tx", ref: id, amount: amt },
        { "X-Idempotency-Key": "notify-" + id },
        req
      ).catch(() => {});
    });
    await emit1("success");
    const span = trace.getActiveSpan();
    if (span) {
      span.setStatus({ code: SpanStatusCode.OK });
    }
    return finish(200, { id, type, amount: amt, trace_id: tr }, true);
  } catch (e) {
    const span = trace.getActiveSpan();
    if (span) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: (e && e.message) || "execute" });
    }
    try {
      await emit1("failed");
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
    return 1;
  }
  return 0;
}

app.use((_e, _req, res) => res.status(500).json({ e: 1 }));
app.listen(PORT, "0.0.0.0", () => log({ msg: "tx_listen" }, { port: PORT }));
