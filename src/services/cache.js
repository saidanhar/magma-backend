class MemoryCache {
  constructor() {
    this.map = new Map()
    this.hits = 0
    this.misses = 0
  }

  get(key) {
    const entry = this.map.get(key)
    if (!entry) {
      this.misses++
      return null
    }
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key)
      this.misses++
      return null
    }
    this.hits++
    return entry.value
  }

  set(key, value, ttlSeconds = 60) {
    this.map.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    })
  }

  clear() {
    this.map.clear()
    this.hits = 0
    this.misses = 0
  }

  stats() {
    // purge expired lazily for accurate count
    const now = Date.now()
    for (const [k, v] of this.map.entries()) {
      if (now > v.expiresAt) this.map.delete(k)
    }
    return {
      entries: this.map.size,
      hits: this.hits,
      misses: this.misses,
    }
  }
}

export const cache = new MemoryCache()
