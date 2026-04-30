const { assertNotSent } = require("../core/assertNotSent");

/**
 * Place for body/schema checks. Gateway currently has no global schema; state only.
 */
module.exports = async function validateStage(req, res, next) {
  assertNotSent(res);
  req.state = "VALIDATED";
  return next();
};
