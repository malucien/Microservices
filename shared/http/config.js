/**
 * Single source of truth for HTTP client defaults (GhostLayer-friendly).
 * Per-request options (timeout, validateStatus) still override these.
 */
const defaultTimeoutEnv = process.env.HTTP_CLIENT_DEFAULT_TIMEOUT_MS;
const defaultTimeout = defaultTimeoutEnv != null && String(defaultTimeoutEnv).trim() !== "" ? +defaultTimeoutEnv : 5000;

/** Options passed to `http.Agent` / `https.Agent` (pooling / keep-alive). */
const agentOptions = {
  keepAlive: true,
  keepAliveMsecs: 10_000,
  maxSockets: 100,
  maxFreeSockets: 50
};

/** Base headers for observability; safe to merge with service-specific headers. */
const observabilityHeaders = {
  Connection: "keep-alive",
  "X-Http-Client": "ghostlayer-http"
};

/** Default axios instance config from the factory (overridable per `createHttpClient`). */
function getFactoryAxiosDefaults() {
  return {
    timeout: defaultTimeout,
    /** No follow redirects (avoids extra hops / duplicate work for internal service URLs). */
    maxRedirects: 0,
    /** Match existing services: treat 4xx/5xx as normal responses unless a call passes its own validateStatus. */
    validateStatus: () => true,
    headers: { ...observabilityHeaders }
  };
}

/**
 * Retries: only the shared factory may perform them; maxAttempts=0 = never.
 * Do not add per-service or per-call retry loops.
 */
const retryPolicy = {
  maxAttempts: 0,
  /** reserved: (err, config) => boolean */
  retryCondition: null
};

module.exports = {
  defaultTimeout,
  agentOptions,
  observabilityHeaders,
  getFactoryAxiosDefaults,
  retryPolicy
};
