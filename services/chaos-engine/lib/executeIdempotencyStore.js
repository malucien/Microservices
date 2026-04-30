const crypto = require("crypto");
const { log } = require("./logger");

/** 8 min default (within 5–10 min spec). */
const DEFAULT_RESULT_TTL_MS = +(process.env.TX_IDEM_TTL_MS || "") || 8 * 60 * 1000;
const LOCK_TTL_SEC = Math.min(300, Math.max(60, +(process.env.TX_IDEM_LOCK_SEC || "") || 120));
const RES_PREFIX = "txidem:res:";
const LOCK_PREFIX = "txidem:lock:";

function hashKey(executeKey) {
  return crypto.createHash("sha256").update(String(executeKey), "utf8").digest("hex");
}

function isExpired(stored, ttlMs) {
  return !stored || Date.now() - (stored.at || 0) > ttlMs;
}

/**
 * In-memory: LRU-ish with TTL; optional Redis for multi-instance.
 */
class ExecuteIdempotencyStore {
  /**
   * @param {import("ioredis") | null} redis
   * @param {{ resultTtlMs?: number, lockTtlSec?: number }} [opts]
   */
  constructor(redis, opts) {
    this._redis = redis;
    this._resultTtlMs = opts && opts.resultTtlMs != null ? opts.resultTtlMs : DEFAULT_RESULT_TTL_MS;
    this._lockTtlSec = opts && opts.lockTtlSec != null ? opts.lockTtlSec : LOCK_TTL_SEC;
    /** @type {Map<string, { status: number, body: object, at: number }>} */
    this._cache = new Map();
    this._locks = new Set();
    this._useRedis = !!redis;
  }

  resKey(executeKey) {
    return RES_PREFIX + hashKey(executeKey);
  }

  lockKey(executeKey) {
    return LOCK_PREFIX + hashKey(executeKey);
  }

  /**
   * @returns {Promise<{ status: number, body: object } | null>}
   */
  async getCached(executeKey) {
    if (this._useRedis) {
      const raw = await this._redis.get(this.resKey(executeKey));
      if (!raw) {
        return null;
      }
      try {
        const p = JSON.parse(raw);
        return { status: p.status, body: p.body };
      } catch {
        return null;
      }
    }
    const h = hashKey(executeKey);
    const o = this._cache.get(h);
    if (isExpired(o, this._resultTtlMs)) {
      this._cache.delete(h);
      return null;
    }
    return o ? { status: o.status, body: o.body } : null;
  }

  /**
   * @returns {Promise<void>}
   */
  async setCached(executeKey, status, body) {
    const entry = { status, body, at: Date.now() };
    if (this._useRedis) {
      const s = JSON.stringify({ status, body, at: entry.at });
      await this._redis.setex(this.resKey(executeKey), Math.ceil(this._resultTtlMs / 1000), s);
      return;
    }
    const h = hashKey(executeKey);
    if (this._cache.size >= 8000 && !this._cache.has(h)) {
      const k = this._cache.keys().next();
      if (!k.done) {
        this._cache.delete(k.value);
      }
    }
    this._cache.set(h, entry);
  }

  /**
   * @returns {Promise<boolean>} true if lock acquired
   */
  async tryLock(executeKey) {
    if (this._useRedis) {
      const v = await this._redis.set(this.lockKey(executeKey), "1", "EX", this._lockTtlSec, "NX");
      return v === "OK";
    }
    const h = hashKey(executeKey);
    if (this._locks.has(h)) {
      return false;
    }
    this._locks.add(h);
    return true;
  }

  /**
   * @returns {Promise<void>}
   */
  async releaseLock(executeKey) {
    if (this._useRedis) {
      await this._redis.del(this.lockKey(executeKey));
      return;
    }
    this._locks.delete(hashKey(executeKey));
  }
}

/**
 * @returns {ExecuteIdempotencyStore & { end?: () => void }}
 */
function createExecuteIdempotencyStore() {
  const url = process.env.REDIS_URL;
  if (url) {
    try {
      // eslint-disable-next-line global-require
      const Redis = require("ioredis");
      const r = new Redis(url, { maxRetriesPerRequest: 2, retryStrategy: (n) => Math.min(n * 30, 1000) });
      r.on("error", (e) => log({ msg: "tx_redis_err" }, { m: (e && e.message) || String(e) }));
      log({ msg: "tx_idem_store" }, { backend: "redis" });
      const store = new ExecuteIdempotencyStore(r, {});
      store._redisClient = r;
      store.end = () => {
        try {
          r.disconnect();
        } catch {
          0;
        }
      };
      return store;
    } catch (e) {
      log({ msg: "tx_idem_redis_fail" }, { m: (e && e.message) || String(e) });
    }
  }
  log({ msg: "tx_idem_store" }, { backend: "memory" });
  return new ExecuteIdempotencyStore(null, {});
}

module.exports = {
  createExecuteIdempotencyStore,
  ExecuteIdempotencyStore
};
