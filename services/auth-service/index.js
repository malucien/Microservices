const express = require("express");
const { randomInt } = require("crypto");
const { withChaos } = require("./lib/chaos");
const { log } = require("./lib/logger");

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3001;
const USERS = new Set(["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8", "u9", "u10", "u11", "u12", "u13", "u14", "u15", "u16", "u17", "u18", "u19", "u20"]);

app.get("/health", (req, res) => res.json({ ok: true, service: "auth-service" }));

app.post("/login", async (req, res) => {
  try {
    await withChaos("auth-service");
    const { username, password } = req.body || {};
    if (randomInt(100) < 8) {
      log({ msg: "auth_fail" }, { username });
      return res.status(401).json({ error: "unauthorized" });
    }
    const u = username && USERS.has(username) ? username : "u" + (1 + randomInt(20));
    const token = `tok_${u}_${Date.now()}`;
    log({ msg: "auth_ok" }, { user: u });
    return res.json({ token, user: u });
  } catch (e) {
    const s = e.status || 500;
    res.status(s).json({ error: (e && e.message) || "auth" });
  }
});

app.get("/validate", (req, res) => {
  res.json({ user: (req.get("authorization") || "").replace(/^Bearer\s+tok_([a-z0-9_]+)_.*$/i, "$1") || "u1" });
});

app.use((e, _req, res, _next) => {
  res.status(500).json({ error: e && e.message });
});
app.listen(PORT, "0.0.0.0", () => log({ msg: "auth_listen" }, { port: PORT }));
