const { log } = require("../lib/logger");

class Pipeline {
  /**
   * @param {((req:import("express").Request, res:import("express").Response, next:() => Promise<void>) => Promise<void>)[]} stages
   */
  constructor(stages) {
    this.stages = stages;
  }

  /**
   * Single linear pass: each stage calls `next()` at most once to continue, or only sends a response and returns.
   * @param {import("express").Request} req
   * @param {import("http").ServerResponse} res
   */
  async run(req, res) {
    if (req.__executed_pipeline) {
      return;
    }
    req.__executed_pipeline = true;
    if (req.state == null) {
      req.state = "NEW";
    }
    let index = 0;
    const next = async () => {
      if (res.headersSent) {
        return;
      }
      const stage = this.stages[index++];
      if (!stage) {
        return;
      }
      await stage(req, res, next);
    };
    try {
      await next();
    } catch (e) {
      if (e && e.name === "PipelineResponseAlreadySentError") {
        return;
      }
      if (!res.headersSent) {
        res.status(500).json({ e: 1, err: (e && e.message) || "pipeline" });
        req.state = "RESPONDED";
      } else {
        log({ msg: "gw_pipe_err_after_send" }, { m: (e && e.message) || String(e) });
      }
    }
  }
}

module.exports = { Pipeline };
