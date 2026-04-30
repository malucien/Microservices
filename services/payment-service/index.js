const express = require("express");
const { randomInt } = require("crypto");
const { withChaos, jitter } = require("./lib/chaos");
const { createIdempotencyStore, backoffMs, safeIdempotencyHeader } = require("./lib/idempotency");
const { log } = require("./lib/logger");

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3004;
const idem = createIdempotencyStore();

function idKey(req) {
  const b = req.body || {};
  const h = safeIdempotencyHeader(req);
  if (h) {
    return "pay:" + h;
  }
  if (b.txId) {
    return "pay:txId:" + String(b.user) + ":" + String(b.txId);
  }
  return null;
}

app.get("/health", (req, res) => res.json({ ok: true, service: "payment-service" }));

app.post("/pay", async (req, res) => {
  const start = Date.now();
  const b = req.body || {};
  const { amount, user, txId } = b;
  const key = idKey(req);
  if (key) {
    const p = idem.get(key);
    if (p) {
      return res.status(p.status).json(p.body);
    }
  }

  /* One withChaos per request; loop only for simulated PSP / transport retry (idempotent at pay layer). */
  try {
    await withChaos("payment-service");
  } catch (e) {
    return res.status(500).json({ error: (e && e.message) || "chaos" });
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await pspCall(amount, user, txId);
      if (randomInt(100) < 6) {
        if (attempt < 1) {
          await new Promise((r) => setTimeout(r, backoffMs(attempt, 40)));
          continue;
        }
        const out = { status: "failed", reason: "psp" };
        if (key) {
          idem.set(key, { status: 502, body: out });
        }
        return res.status(502).json(out);
      }
      log({ msg: "pay_ok" }, { user, amount, attempt });
      const ok = { status: "success", took_ms: Date.now() - start };
      if (key) {
        idem.set(key, { status: 200, body: ok });
      }
      return res.json(ok);
    } catch (e) {
      if (attempt < 1) {
        await new Promise((r) => setTimeout(r, backoffMs(attempt, 50)));
        continue;
      }
      return res.status(e.status || 500).json({ error: (e && e.message) || "e" });
    }
  }
});

async function pspCall() {
  await new Promise((r) => setTimeout(r, 15 + randomInt(45)));
  await jitter();
}
app.use((e, _req, res) => res.status(500).json({ error: e && e.message }));
app.listen(PORT, "0.0.0.0", () => log({ msg: "pay_listen" }, { port: PORT }));
