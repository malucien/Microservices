const express = require("express");
const { randomInt } = require("crypto");
const { withChaos } = require("./lib/chaos");
const { createIdempotencyStore, safeIdempotencyHeader } = require("./lib/idempotency");
const { log } = require("./lib/logger");

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3006;
const idem = createIdempotencyStore(4000);

app.get("/health", (req, res) => res.json({ ok: true, service: "notification-service" }));

app.post("/send", async (req, res) => {
  const h = safeIdempotencyHeader(req);
  const b = req.body || {};
  const k = (h && "n:" + h) || (b.ref && "n:ref:" + String(b.ref)) || null;
  if (k) {
    const prior = idem.get(k);
    if (prior) {
      return res.json(prior.body);
    }
  }
  try {
    await withChaos("notification-service");
    if (randomInt(100) < 6) {
      return res.status(500).json({ error: "send_fail" });
    }
    const { user, event, ref } = b;
    log({ msg: "notify" }, { user, event, ref });
    const out = { status: "queued" };
    if (k) {
      idem.set(k, { status: 200, body: out });
    }
    return res.json(out);
  } catch (e) {
    return res.status(500).json({ error: (e && e.message) || "e" });
  }
});

app.use((e, _req, res) => res.status(500).json({ error: e && e.message }));
app.listen(PORT, "0.0.0.0", () => log({ msg: "notif_listen" }, { port: PORT }));
