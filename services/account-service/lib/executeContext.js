/**
 * Per-request node cache: idempotent in-process memo for a single /execute handler.
 */
function createNodeCache() {
  const m = new Map();
  return {
    /**
     * @template T
     * @param {string} key
     * @param {() => T | Promise<T>} fn
     * @returns {Promise<T>}
     */
    getOr(key, fn) {
      if (m.has(key)) {
        return m.get(key);
      }
      const p = Promise.resolve().then(fn);
      m.set(key, p);
      return p;
    }
  };
}

module.exports = { createNodeCache };
