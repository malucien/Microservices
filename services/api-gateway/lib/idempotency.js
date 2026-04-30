/**
 * In-memory idempotency for MVP. Keys from Idempotency-Key header or stable request ids.
 * Capped size with FIFO-style eviction (Map insertion order).
 */
const DEFAULT_MAX = 8000;

/**
 * `Idempotency-Key` / `X-Idempotency-Key` (express lowercases; both accepted).
 * Avoids `(undefined) + ""` which becomes the literal string "undefined".
 */
function safeIdempotencyHeader(req) {
  if (!req || !req.headers) {
    return "";
  }
  const h = req.headers;
  const v = h["x-idempotency-key"] ?? h["idempotency-key"] ?? h["X-Idempotency-Key"] ?? h["Idempotency-Key"];
  if (v == null || v === "") {
    return "";
  }
  return String(v).trim();
}

function createIdempotencyStore(maxEntries = DEFAULT_MAX) {
  const map = new Map();
  return {
    /**
     * @param {import('http').IncomingMessage} req
     * @param {object} [body] parsed body
     * @param {string} [namespace] e.g. "fraud" — avoids cross-route collisions
     */
    getKey(req, body, namespace = "") {
      const h = safeIdempotencyHeader(req);
      if (h) {
        return namespace + ":" + h;
      }
      return null;
    },
    get(k) {
      if (!k) {
        return undefined;
      }
      return map.get(k);
    },
    /**
     * @param {string} k
     * @param {{ status: number, body: object }} entry
     */
    set(k, entry) {
      if (!k) {
        return;
      }
      if (map.size >= maxEntries && !map.has(k)) {
        const first = map.keys().next();
        if (!first.done) {
          map.delete(first.value);
        }
      }
      map.set(k, { ...entry, at: Date.now() });
    }
  };
}

/**
 * @param {number} attempt 0-based
 * @param {number} baseMs
 */
function backoffMs(attempt, baseMs) {
  return baseMs * Math.pow(2, attempt);
}

module.exports = { createIdempotencyStore, backoffMs, safeIdempotencyHeader };
