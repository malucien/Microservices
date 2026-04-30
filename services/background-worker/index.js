const { httpClient } = require("./lib/httpClient");
const { withChaos } = require("./lib/chaos");
const { log } = require("./lib/logger");

const T = process.env.TX || "http://transaction-service:3003";
const A = process.env.ACC2 || "http://account-service:3002";
const p = 30000;
function tick() {
  (async () => {
    try {
      await withChaos("background-worker");
    } catch {
      0;
    }
    try {
      await httpClient.post(T + "/reconcile", {}, { timeout: 20000, validateStatus: () => true });
    } catch {
      log({ msg: "rec_tx" });
    }
    try {
      await httpClient.post(A + "/reconcile", {}, { timeout: 20000, validateStatus: () => true });
    } catch {
      log({ msg: "rec_acc" });
    }
  })();
}
setInterval(tick, p);
log({ msg: "worker" }, { every_ms: p });
tick();
