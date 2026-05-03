const { httpClient } = require("./lib/httpClient");
const { randomInt } = require("crypto");
const { withChaos } = require("./lib/chaos");
const { log } = require("./lib/logger");

const G = process.env.GW || "http://api-gateway:3000";
const syntheticHeaders = { "X-Trace-Synthetic": "true" };
function scheduleTick() {
  setTimeout(tick, 40 + randomInt(120));
}
function pickU() {
  return "u" + (1 + randomInt(20));
}
function pickU2not(u) {
  const a = 1 + randomInt(20);
  const v = "u" + a;
  return v === u ? (u === "u1" ? "u2" : "u1") : v;
}
async function tick() {
  try {
    if (randomInt(10) < 2) {
      try {
        await withChaos("traffic-generator");
      } catch (e) {
        if (e && e.status) {
          0;
        }
      }
    }
    const u = pickU();
    /** Bias toward execute paths so dashboard TPS reflects transfers (was ~25% TX-only traffic). */
    const t = randomInt(5);
    if (t === 0) {
      await httpClient.post(
        G + "/login",
        { username: u, password: "p" },
        { timeout: 10000, headers: syntheticHeaders, validateStatus: () => true }
      );
    } else if (t === 1) {
      await httpClient.get(G + "/balance?user=" + u, { timeout: 10000, headers: syntheticHeaders, validateStatus: () => true });
    } else if (t === 2 || t === 4) {
      const o = pickU2not(u);
      await httpClient.post(
        G + "/transfer",
        { fromUser: u, to: o, amount: 5 + randomInt(150) },
        { timeout: 60000, headers: syntheticHeaders, validateStatus: () => true }
      );
    } else {
      if (randomInt(2)) {
        await httpClient.post(
          G + "/withdraw",
          { fromUser: u, user: u, amount: 1 + randomInt(80) },
          { timeout: 60000, headers: syntheticHeaders, validateStatus: () => true }
        );
      } else {
        await httpClient.post(
          G + "/deposit",
          { fromUser: u, user: u, amount: 1 + randomInt(120) },
          { timeout: 60000, headers: syntheticHeaders, validateStatus: () => true }
        );
      }
    }
  } catch (e) {
    log({ msg: "tr" }, { m: (e && e.message) || "x" });
  } finally {
    scheduleTick();
  }
}
log({ msg: "traf" }, { gateway: G });
scheduleTick();
