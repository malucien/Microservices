const { httpClient } = require("./httpClient");

const DASH = process.env.DASHBOARD_URL || "http://dashboard-service:3007";

/**
 * @param {object} payload
 */
module.exports = async function emitDash(payload) {
  try {
    await httpClient.post(`${DASH}/internal/transaction`, payload, {
      timeout: 3000,
      headers: { "content-type": "application/json" }
    });
  } catch (e) {
    console.error(JSON.stringify({ err: "dash_emit_failed", message: (e && e.message) || String(e) }));
  }
};
