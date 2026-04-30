const { randomBytes } = require("crypto");
const { assertNotSent } = require("../core/assertNotSent");
const { log } = require("../lib/logger");

/**
 * Body must already be parsed (express.json before pipeline).
 */
module.exports = async function parseStage(req, res, next) {
  assertNotSent(res);
  req.state = "PARSED";

  const incoming = (req.get("X-Request-Id") || req.get("X-Request-ID") || "").trim();
  if (incoming) {
    req.id = incoming;
  } else {
    req.id = randomBytes(8).toString("hex");
    res.set("X-Request-Id", req.id);
  }
  const synthetic = (req.get("X-Trace-Synthetic") || req.get("x-trace-synthetic") || "").toLowerCase() === "true";
  log({ msg: "gw_req" }, { req_id: req.id, method: req.method, url: req.url, synthetic: synthetic || undefined });

  return next();
};
