const { assertNotSent } = require("../core/assertNotSent");
const { invokeByRouteKey } = require("../handlers/invoke");

/**
 * Produces `req.pipelineResult` { status, body } for the respond stage. No `res.*` here.
 */
module.exports = async function executeStage(req, res, next) {
  assertNotSent(res);
  if (req.routeKey == null) {
    req.pipelineResult = { status: 404, body: { err: "not_found" } };
  } else {
    const p = invokeByRouteKey(req, req.routeKey);
    if (p == null) {
      req.pipelineResult = { status: 404, body: { err: "not_found" } };
    } else {
      req.pipelineResult = await p;
    }
  }
  req.state = "EXECUTED";
  return next();
};
