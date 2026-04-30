const { assertNotSent } = require("../core/assertNotSent");

/**
 * Gateway is a BFF: no per-route token gate here. Attach AUTHED and wire real auth in this stage later if needed.
 */
module.exports = async function authStage(req, res, next) {
  assertNotSent(res);
  req.state = "AUTHED";
  return next();
};
