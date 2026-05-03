const express = require("express");
const { randomInt } = require("crypto");
const { httpClient } = require("./lib/httpClient");
const { withChaos } = require("./lib/chaos");
const { createIdempotencyStore, backoffMs, safeIdempotencyHeader } = require("./lib/idempotency");
const { log } = require("./lib/logger");

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3005;
const AURL = process.env.ACCOUNT_URL || "http://account-service:3002";
const idem = createIdempotencyStore();

/** Single velocity fetch per evaluate when snapshot absent (no retry duplicate to account-service). */
const MAX_RETRIES = 0;

app.get("/health", (req, res) => res.json({ ok: true, service: "fraud-service" }));

app.post("/evaluate", async (req, res) => {
  const b = req.body || {};
  const keyH = safeIdempotencyHeader(req);
  const key =
    (keyH && "fraud:" + keyH) ||
    (b.transaction_id && "fraud:tx:" + String(b.transaction_id)) ||
    null;
  if (key) {
    const prior = idem.get(key);
    if (prior) {
      return res.json(prior.body);
    }
  }

  try {
    await withChaos("fraud-service");
    const { user, amount, type, velocity_subject } = b;
    const snap = velocity_subject && typeof velocity_subject === "object" ? velocity_subject : null;
    const hinted =
      snap &&
      snap.user != null &&
      String(snap.user) === String(user) &&
      typeof snap.lastPeriodOps === "number";
    let h;
    if (hinted) {
      h = { user: String(user), lastPeriodOps: snap.lastPeriodOps };
    } else {
      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
          h = (await httpClient.get(AURL + "/velocity", { params: { user }, timeout: 2000, validateStatus: () => true })).data;
          break;
        } catch (e) {
          if (attempt < MAX_RETRIES) {
            await new Promise((r) => setTimeout(r, backoffMs(attempt, 30)));
          } else {
            throw e;
          }
        }
      }
    }
    if (h && h.lastPeriodOps > 5 && (amount | 0) > 200) {
      log({ msg: "fraud_hidden_velocity" });
      if (randomInt(100) < 5) {
        const out = { allow: false, code: "velocity" };
        if (key) {
          idem.set(key, { body: out });
        }
        return res.json(out);
      }
    }
    if (randomInt(100) < 2) {
      if ((amount | 0) < 5) {
        const out = { allow: true };
        if (key) {
          idem.set(key, { body: out });
        }
        return res.json(out);
      }
      const out = { allow: false, code: "review" };
      if (key) {
        idem.set(key, { body: out });
      }
      return res.json(out);
    }
    if ((amount | 0) < 0) {
      const out = { allow: false, code: "neg" };
      if (key) {
        idem.set(key, { body: out });
      }
      return res.json(out);
    }
    const out = { allow: true };
    if (key) {
      idem.set(key, { body: out });
    }
    return res.json(out);
  } catch (e) {
    log({ msg: "fraud_e" });
    const out = { allow: randomInt(100) < 5 ? false : true, code: "reopen" };
    if (key) {
      idem.set(key, { body: out });
    }
    return res.json(out);
  }
});

app.use((e, _req, res) => res.status(500).json({ error: e && e.message }));
app.listen(PORT, "0.0.0.0", () => log({ msg: "fraud_listen" }, { port: PORT }));
