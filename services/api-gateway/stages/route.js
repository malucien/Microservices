const { assertNotSent } = require("../core/assertNotSent");

function normPath(p) {
  if (!p) {
    return "/";
  }
  const s = p.split("?")[0] || p;
  return s.endsWith("/") && s.length > 1 ? s.slice(0, -1) : s;
}

/**
 * @param {import("express").Request} req
 */
function resolveRouteKey(req) {
  const path = normPath(req.path || (req.url && String(req.url).split("?")[0]) || "");
  const m = (req.method || "GET").toUpperCase();
  if (m === "GET" && path === "/health") {
    return "health";
  }
  if (m === "GET" && path === "/meta") {
    return "meta";
  }
  if (m === "POST" && path === "/login") {
    return "login";
  }
  if (m === "GET" && path === "/balance") {
    return "balance";
  }
  if (m === "POST" && path === "/transfer") {
    return "transfer";
  }
  if (m === "POST" && path === "/withdraw") {
    return "withdraw";
  }
  if (m === "POST" && path === "/deposit") {
    return "deposit";
  }
  return null;
}

module.exports = async function routeStage(req, res, next) {
  assertNotSent(res);
  req.state = "ROUTED";
  req.routeKey = resolveRouteKey(req);
  return next();
};
