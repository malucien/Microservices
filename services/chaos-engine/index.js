const express = require("express");
const { randomInt } = require("crypto");
const { log } = require("./lib/logger");

const app = express();
app.use(express.json());
const P = +process.env.CHAOS_PERIOD_MS || 5000;
const CHAOS_DISABLED =
  process.env.CHAOS_DISABLED === "1" || String(process.env.CHAOS_DISABLED || "").toLowerCase() === "true";
const efx = {
  "api-gateway": { latencyMs: 0, error500: 0 },
  "auth-service": { latencyMs: 0, error500: 0 },
  "account-service": { latencyMs: 0, error500: 0 },
  "transaction-service": { latencyMs: 0, error500: 0 },
  "payment-service": { latencyMs: 0, error500: 0 },
  "fraud-service": { latencyMs: 0, error500: 0 },
  "notification-service": { latencyMs: 0, error500: 0 },
  "background-worker": { latencyMs: 0, error500: 0 },
  "dashboard-service": { latencyMs: 0, error500: 0 },
  "traffic-generator": { latencyMs: 0, error500: 0 }
};
setInterval(rotate, P);
rotate();
function rotate() {
  for (const k of Object.keys(efx)) efx[k] = { latencyMs: 0, error500: 0 };
  if (CHAOS_DISABLED) {
    return;
  }
  for (let i = 0; i < 2 + (randomInt(2) | 0); i++) {
    const a = Object.keys(efx);
    const k = a[randomInt(a.length)];
    if (randomInt(2)) {
      efx[k].latencyMs = 2000;
    } else {
      efx[k].error500 = 1;
    }
  }
  log({ msg: "chaos_round" });
}
app.get("/health", (req, res) => res.json({ ok: true, service: "chaos-engine" }));
app.get("/effect", (req, res) => {
  const svc = (req.query.service || "") + "";
  if (!svc || !efx[svc]) {
    return res.json({ latencyMs: 0, error500: 0 });
  }
  res.json(efx[svc] || { latencyMs: 0, error500: 0 });
});
app.get("/state", (req, res) => res.json(efx));
const n = process.env.PORT || 3010;
app.listen(n, "0.0.0.0", () => log({ msg: "ch_listen" }, { port: +n, period: P }));
