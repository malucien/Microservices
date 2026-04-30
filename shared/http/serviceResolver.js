/**
 * Stable service base URLs (Docker DNS names + default ports in this repo).
 * Prefer env vars set by compose or k8s so you never re-resolve ad-hoc strings in handlers.
 */
const defaults = {
  auth: "http://auth-service:3001",
  account: "http://account-service:3002",
  transaction: "http://transaction-service:3003",
  payment: "http://payment-service:3004",
  fraud: "http://fraud-service:3005",
  notification: "http://notification-service:3006",
  dashboard: "http://dashboard-service:3007",
  chaos: "http://chaos-engine:3010",
  "api-gateway": "http://api-gateway:3000"
};

const envKeys = {
  auth: "AUTH_URL",
  /* compose uses both names for account; prefer explicit ACCOUNT_URL then ACC_URL. */
  account: ["ACCOUNT_URL", "ACC_URL"],
  transaction: "TRAN_URL",
  payment: "PAYMENT_URL",
  fraud: "FRAUD_URL",
  notification: "NOTIFY_URL",
  dashboard: "DASHBOARD_URL",
  chaos: "CHAOS_URL",
  "api-gateway": "GW"
};

function firstEnv(keys) {
  if (!keys) {
    return "";
  }
  if (Array.isArray(keys)) {
    for (const k of keys) {
      if (process.env[k]) {
        return String(process.env[k]).replace(/\/$/, "");
      }
    }
    return "";
  }
  if (process.env[keys]) {
    return String(process.env[keys]).replace(/\/$/, "");
  }
  return "";
}

/**
 * @param {keyof typeof defaults} name
 * @returns {string}
 */
function resolveService(name) {
  const k = envKeys[name];
  const fromEnv = firstEnv(k);
  if (fromEnv) {
    return fromEnv;
  }
  const b = defaults[name];
  if (!b) {
    throw new Error(`serviceResolver: unknown service "${name}"`);
  }
  return b;
}

module.exports = { resolveService, defaults, envKeys };
