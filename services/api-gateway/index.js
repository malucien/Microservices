const express = require("express");
const { Pipeline } = require("./core/pipeline");
const parseStage = require("./stages/parse");
const validateStage = require("./stages/validate");
const authStage = require("./stages/auth");
const routeStage = require("./stages/route");
const executeStage = require("./stages/execute");
const respondStage = require("./stages/respond");
const { log } = require("./lib/logger");
const traceFingerprintDedup = require("./middleware/traceFingerprintDedup");

const app = express();
app.use(express.json());
app.use(traceFingerprintDedup);

const pipeline = new Pipeline([parseStage, validateStage, authStage, routeStage, executeStage, respondStage]);
app.use((req, res, next) => {
  return pipeline.run(req, res).catch(next);
});

const PORT = process.env.PORT || 3000;
app.use((err, _req, res, _next) => {
  if (res.headersSent) {
    return;
  }
  log({ msg: "gw_express_err" }, { m: (err && err.message) || String(err) });
  res.status(500).json({ e: 1 });
});
app.listen(PORT, "0.0.0.0", () => log({ msg: "gw_listen" }, { port: PORT, pipeline: "single_pass" }));
