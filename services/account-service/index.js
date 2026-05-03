const express = require("express");
const { randomInt } = require("crypto");
const { withChaos } = require("./lib/chaos");
const { createIdempotencyStore, safeIdempotencyHeader } = require("./lib/idempotency");
const { log } = require("./lib/logger");

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3002;
const adjustIdem = createIdempotencyStore(12000);
const reconcileIdem = createIdempotencyStore(500);
const BAL = new Map();
const OPS = new Map();
for (let i = 1; i <= 20; i++) BAL.set("u" + i, 1000 + i * 50);
function getVel(user) {
  return OPS.get(user) || 0;
}
app.get("/health", (req, res) => res.json({ ok: true, service: "account-service" }));

app.get("/balance", async (req, res) => {
  try {
    await withChaos("account-service");
    if (randomInt(100) < 6) {
      return res.status(503).json({ error: "shed" });
    }
    const user = (req.query.user || "u1") + "";
    if (!BAL.has(user)) {
      BAL.set(user, 5000);
    }
    log({ msg: "balance" }, { user, balance: BAL.get(user) });
    res.json({ user, balance: BAL.get(user) });
  } catch (e) {
    res.status(e.status || 500).json({ error: (e && e.message) || "e" });
  }
});

app.get("/velocity", async (req, res) => {
  try {
    await withChaos("account-service");
    if (randomInt(100) < 5) {
      return res.status(500).json({ error: "shed" });
    }
    const user = (req.query.user || "u1") + "";
    log({ msg: "velocity" }, { user, hidden: true });
    res.json({ user, lastPeriodOps: getVel(user) });
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "e" });
  }
});

app.post("/adjust", async (req, res) => {
  const { user, delta, request_id, transaction_id } = req.body || {};
  const idemH = safeIdempotencyHeader(req);
  const idemKey =
    idemH ||
    (request_id && String(request_id)) ||
    (transaction_id && "txadj:" + String(transaction_id) + ":" + String(user) + ":" + (delta | 0));
  const k = (idemKey && String(idemKey).trim() && "adj:" + String(idemKey).trim()) || null;
  if (k) {
    const prior = adjustIdem.get(k);
    if (prior) {
      return res.status(prior.status).json(prior.body);
    }
  }
  try {
    await withChaos("account-service");
    if (!BAL.has(user + "")) {
      BAL.set(user + "", 1000);
    }
    const u = user + "";
    const b = BAL.get(u) + (delta | 0);
    if (b < 0) {
      const body = { error: "insufficient" };
      if (k) {
        adjustIdem.set(k, { status: 400, body });
      }
      return res.status(400).json(body);
    }
    BAL.set(u, b);
    OPS.set(u, (OPS.get(u) || 0) + 1);
    const outb = { user: u, balance: b, lastPeriodOps: getVel(u) };
    if (k) {
      adjustIdem.set(k, { status: 200, body: outb });
    }
    return res.json(outb);
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "e" });
  }
});

/**
 * Multi-hop ledger in one process / one HTTP round-trip (transfer debit + credit).
 * Idempotency: `X-Idempotency-Key` or `transaction_id` (body). On mid-batch failure, prior ops are rolled back.
 * `velocity_user` selects which user’s `lastPeriodOps` is returned for downstream fraud (defaults to first op’s user).
 */
app.post("/adjust-batch", async (req, res) => {
  const b = req.body || {};
  const { transaction_id, ops, velocity_user } = b;
  const idemH = safeIdempotencyHeader(req);
  const k = idemH
    ? "batadj:" + idemH
    : transaction_id
      ? "batadj:tx:" + String(transaction_id).trim()
      : null;
  if (k) {
    const prior = adjustIdem.get(k);
    if (prior) {
      return res.status(prior.status).json(prior.body);
    }
  }
  if (!Array.isArray(ops) || ops.length === 0) {
    return res.status(400).json({ error: "ops" });
  }
  try {
    await withChaos("account-service");
    const results = [];
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i] || {};
      const user = op.user;
      const delta = (op.delta | 0) + 0;
      if (user == null || user === "") {
        for (let j = i - 1; j >= 0; j--) {
          const rj = results[j];
          BAL.set(rj.user, BAL.get(rj.user) - rj.appliedDelta);
          OPS.set(rj.user, Math.max(0, (OPS.get(rj.user) || 0) - 1));
        }
        return res.status(400).json({ error: "user", at: i });
      }
      if (!BAL.has(user + "")) {
        BAL.set(user + "", 1000);
      }
      const u = user + "";
      const nb = BAL.get(u) + delta;
      if (nb < 0) {
        for (let j = i - 1; j >= 0; j--) {
          const rj = results[j];
          BAL.set(rj.user, BAL.get(rj.user) - rj.appliedDelta);
          OPS.set(rj.user, Math.max(0, (OPS.get(rj.user) || 0) - 1));
        }
        const body = { error: "insufficient", at: i };
        if (k) {
          adjustIdem.set(k, { status: 400, body });
        }
        return res.status(400).json(body);
      }
      BAL.set(u, nb);
      OPS.set(u, (OPS.get(u) || 0) + 1);
      results.push({ user: u, balance: nb, appliedDelta: delta });
    }
    const velU = (velocity_user != null ? String(velocity_user).trim() : results[0].user) + "";
    const out = {
      ok: true,
      transaction_id: transaction_id != null ? String(transaction_id) : null,
      results: results.map((r) => ({
        user: r.user,
        balance: r.balance,
        lastPeriodOps: getVel(r.user)
      })),
      velocity_subject: { user: velU, lastPeriodOps: getVel(velU) }
    };
    if (k) {
      adjustIdem.set(k, { status: 200, body: out });
    }
    return res.json(out);
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "e" });
  }
});

app.post("/reconcile", async (req, res) => {
  const rkh = safeIdempotencyHeader(req);
  const rk = rkh ? "recon:" + rkh : null;
  if (rk) {
    const prior = reconcileIdem.get(rk);
    if (prior) {
      return res.json(prior.body);
    }
  }
  try {
    await withChaos("account-service");
    for (const [k, v] of BAL) {
      if (v < 0) {
        BAL.set(k, 0);
      }
    }
    log({ msg: "reconcile" });
    const out = { ok: true };
    if (rk) {
      reconcileIdem.set(rk, { status: 200, body: out });
    }
    res.json(out);
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "e" });
  }
});
app.use((e, _req, res) => res.status(500).json({ error: e && e.message }));
app.listen(PORT, "0.0.0.0", () => log({ msg: "account_listen" }, { port: PORT }));
