const { assertNotSent } = require("../core/assertNotSent");

/**
 * Single place that writes the HTTP body for the pipeline. Does not call `next()`.
 */
module.exports = async function respondStage(req, res) {
  assertNotSent(res);
  const p = req.pipelineResult;
  if (p == null) {
    res.status(500).json({ e: 1, err: "no_pipeline_result" });
  } else {
    res.status(p.status).json(p.body);
  }
  req.state = "RESPONDED";
};
