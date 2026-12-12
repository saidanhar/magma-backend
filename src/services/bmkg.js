import { cache } from './cache.js'
import { getLastKnown, saveLastKnown } from './lastKnown.js'

const BMKG_BASE = 'https://data.bmkg.go.id/DataMKG/TEWS'

async function fetchBmkgFile(filename, ttlSeconds = 60) {
  const cacheKey = `bmkg:${filename}`
  const mem = cache.get(cacheKey)
  if (mem) return { ok: true, ...mem, fromCache: true }

  const lastKey = `bmkg:${filename}`
  try {
    const res = await fetch(`${BMKG_BASE}/${filename}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'SIGAP-MAGMA-HACK-2026' },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = await res.json()
    const saved = saveLastKnown(lastKey, json, 'application/json')
    const out = { data: json, fetchedAt: saved.fetchedAt }
    cache.set(cacheKey, out, ttlSeconds)
    return { ok: true, ...out, fromCache: false }
  } catch (err) {
    const prev = getLastKnown(lastKey)
    return {
      ok: false,
      message: 'Data tidak tersedia',
      error: err.message,
      lastUpdatedAt: prev?.fetchedAt || null,
      lastData: prev?.data || null,
    }
  }
}

const SAFE_SHAKEMAP_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp|gif)$/i

export async function fetchBmkgShakemap(filename) {
  if (!SAFE_SHAKEMAP_RE.test(String(filename || ''))) return null
  const cacheKey = `bmkg:shakemap:${filename}`
  const mem = cache.get(cacheKey)
  if (mem !== undefined) return mem

  try {
    const res = await fetch(`${BMKG_BASE}/${filename}`, {
      headers: {
        Accept: 'image/*,*/*',
        'User-Agent': 'SIGAP-MAGMA-HACK-2026',
        Referer: 'https://www.bmkg.go.id/',
      },
      signal: AbortSignal.timeout(4000),
    })
    const ct = res.headers.get('content-type') || ''
    if (!res.ok || !ct.startsWith('image/')) {
      cache.set(cacheKey, null, 300)
      return null
    }
    const buf = Buffer.from(await res.arrayBuffer())
    const out = { contentType: ct, buffer: buf }
    cache.set(cacheKey, out, 600)
    return out
  } catch {
    cache.set(cacheKey, null, 120)
    return null
  }
}

export async function getBmkgEarthquakes() {
  const [auto, felt, strong] = await Promise.all([
    fetchBmkgFile('autogempa.json', 60),
    fetchBmkgFile('gempadirasakan.json', 120),
    fetchBmkgFile('gempaterkini.json', 120),
  ])

  const latest = auto.ok ? auto.data?.Infogempa?.gempa || null : null
  const feltList = felt.ok ? felt.data?.Infogempa?.gempa || [] : []
  const strongList = strong.ok ? strong.data?.Infogempa?.gempa || [] : []

  let shakemapAvailable = false
  let shakemapUrl = null
  if (latest?.Shakemap && SAFE_SHAKEMAP_RE.test(latest.Shakemap)) {
    const img = await fetchBmkgShakemap(latest.Shakemap)
    if (img) {
      shakemapAvailable = true
      shakemapUrl = `/api/system/bmkg/shakemap/${encodeURIComponent(latest.Shakemap)}`
    }
  }

  const anyAvailable = Boolean(latest || feltList.length || strongList.length)
  const fetchedAt = auto.fetchedAt || felt.fetchedAt || strong.fetchedAt || null
  const lastUpdatedAt = fetchedAt || auto.lastUpdatedAt || felt.lastUpdatedAt || strong.lastUpdatedAt || null

  return {
    available: anyAvailable,
    source: 'BMKG (https://data.bmkg.go.id/gempabumi)',
    fetchedAt,
    lastUpdatedAt,
    message: anyAvailable ? null : 'Data tidak tersedia',
    shakemapAvailable,
    shakemapUrl,
    latest,
    felt: Array.isArray(feltList) ? feltList : [feltList].filter(Boolean),
    strong: Array.isArray(strongList) ? strongList : [strongList].filter(Boolean),
  }
}
