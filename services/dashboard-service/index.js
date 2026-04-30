const http = require("http");
const express = require("express");
const cors = require("cors");
const { WebSocketServer } = require("ws");
const Redis = require("ioredis");
const { withChaos } = require("./lib/chaos");
const { log } = require("./lib/logger");

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "2mb" }));
const PORT = process.env.PORT || 3007;
const RURL = process.env.REDIS_URL;
const N = 200;
const mem = [];
const ssec = new Set();
const wsc = new Set();
let redis;
if (RURL) {
  redis = new Redis(RURL, { maxRetriesPerRequest: 2, retryStrategy: (n) => Math.min(n * 30, 1000) });
  redis.on("error", (e) => log({ msg: "redis" }, { m: (e && e.message) || "e" }));
}
function toAll(ev) {
  const j = JSON.stringify(ev);
  const p = "data: " + j + "\n\n";
  ssec.forEach((streamRes) => {
    try {
      streamRes.write(p);
    } catch {
      0;
    }
  });
  wsc.forEach((c) => {
    try {
      c.send(j);
    } catch {
      0;
    }
  });
  if (redis) {
    redis.publish("tx:ev", j, () => 0);
  }
}
app.post("/internal/transaction", (req, res) => {
  const b = { ...req.body };
  b.transaction_id = b.transaction_id || "tx_" + Date.now();
  b.timestamp = b.timestamp || new Date().toISOString();
  mem.unshift(b);
  if (mem.length > N) mem.length = N;
  toAll(b);
  res.json({ ok: 1, id: b.transaction_id });
});
app.get("/stream/transactions", (req, res) => {
  res.set({ "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
  res.setHeader("connection", "keep-alive");
  res.flushHeaders();
  res.write("event: open\ndata: {}\n\n");
  const t = setInterval(() => res.write(":\n\n"), 20000);
  ssec.add(res);
  for (let i = 0; i < Math.min(20, mem.length); i++) {
    res.write("data: " + JSON.stringify(mem[i]) + "\n\n");
  }
  req.on("close", () => {
    clearInterval(t);
    ssec.delete(res);
  });
});
app.get("/transactions/recent", async (req, res) => {
  try {
    await withChaos("dashboard-service");
  } catch (e) {
    if (e && e.status) {
      return res.status(500).json({ e: 1 });
    }
  }
  const t = (req.query.type || "").toLowerCase();
  const n = Math.min(100, Math.max(1, +req.query.limit || 20));
  const a = t ? mem.filter((x) => (x.type + "").toLowerCase() === t) : mem;
  res.json({ recent: a.slice(0, n), last10: mem.slice(0, 10) });
});
app.get("/transactions/replay", (_req, res) => res.json({ replay: mem.slice(0, 10) }));
app.get("/health", (_req, res) => res.json({ ok: 1, service: "dashboard-service" }));
const ser = http.createServer(app);
const wss = new WebSocketServer({ server: ser, path: "/stream/transactions/ws" });
wss.on("connection", (c) => {
  wsc.add(c);
  for (let i = 0; i < Math.min(20, mem.length); i++) {
    c.send(JSON.stringify(mem[i]));
  }
  c.on("close", () => wsc.delete(c));
});
ser.listen(PORT, "0.0.0.0", () => log({ msg: "dash" }, { port: PORT, redis: !!RURL }));
