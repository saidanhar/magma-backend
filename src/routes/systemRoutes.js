import express from 'express'
import { config } from '../config.js'
import { cache } from '../services/cache.js'
import { getAllLastKnownMeta } from '../services/lastKnown.js'
import { fetchBmkgShakemap, getBmkgEarthquakes } from '../services/bmkg.js'
import { fetchUpstream, getStoredToken } from '../services/upstream.js'
import { readStore, updateStore } from '../services/store.js'
import { ensureVapidKeys, runNotificationCheck } from '../services/notifications.js'
import { getCapFeedEntries, getLiveMapVolcanoes } from '../services/volcanoMap.js'

export const systemRouter = express.Router()

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

systemRouter.get('/status', (req, res) => {
  const token = getStoredToken()
  const authRaw = readStore().auth || {}
  res.json({
    ok: true,
    upstreamBase: config.upstreamBase,
    auth: {
      configured: Boolean(token?.token || (config.appId && config.secretKey)),
      hasToken: Boolean(token?.token),
      days_remaining: token?.days_remaining ?? null,
      expired_at: token?.expired_at ?? null,
      obtained_at: token?.obtained_at ?? null,
      lastAttemptAt: authRaw.last_login_attempt_at ?? null,
      lastError: authRaw.last_login_error ?? null,
    },
    cache: cache.stats(),
    lastKnownKeys: Object.keys(getAllLastKnownMeta()).length,
  })
})

systemRouter.post('/cache/clear', (req, res) => {
  cache.clear()
  res.json({ ok: true, cache: cache.stats() })
})

// BMKG Open Earthquake Data (with Tsunami Potensi)
systemRouter.get('/bmkg/gempa', async (req, res) => {
  const data = await getBmkgEarthquakes()
  res.json(data)
})

// Same-origin proxy for BMKG Shakemap images (avoids Cross-Origin-Resource-Policy: same-origin error)
systemRouter.get('/bmkg/shakemap/:file', async (req, res) => {
  const img = await fetchBmkgShakemap(req.params.file)
  if (!img) {
    return res.status(404).json({ available: false, message: 'Peta guncangan BMKG tidak tersedia' })
  }
  res.setHeader('Content-Type', img.contentType)
  res.setHeader('Cache-Control', 'public, max-age=600')
  return res.send(img.buffer)
})

// "Apakah Saya Aman?" aggregated real-data safety check
systemRouter.get('/sigap/safety', async (req, res) => {
  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  const hasCoords =
    Number.isFinite(lat) && Number.isFinite(lng) && lat >= -11.5 && lat <= 6.5 && lng >= 94.5 && lng <= 141.5

  const [locRes, mapVols, bmkg] = await Promise.all([
    hasCoords
      ? fetchUpstream('/api/public/geohazard/my-location', {
          query: { lat, lng },
          authRequired: false,
          ttl: config.cacheTtl.medium,
        })
      : Promise.resolve(null),
    getLiveMapVolcanoes(),
    getBmkgEarthquakes(),
  ])

  let nearestVolcano = null
  if (hasCoords && mapVols.available && mapVols.volcanoes.length > 0) {
    let minKm = Infinity
    for (const v of mapVols.volcanoes) {
      if (typeof v.lat === 'number' && typeof v.lng === 'number') {
        const km = haversineKm(lat, lng, v.lat, v.lng)
        if (km < minKm) {
          minKm = km
          nearestVolcano = {
            ga_code: v.code || '',
            ga_nama_gapi: v.name,
            ga_status: v.level,
            ga_elev_gapi: v.elevation || null,
            ga_lat_gapi: v.lat,
            ga_lon_gapi: v.lng,
            source: v.source,
            distanceKm: Number(km.toFixed(1)),
          }
        }
      }
    }
  }

  res.json({
    checkedAt: new Date().toISOString(),
    location: locRes
      ? locRes.ok
        ? {
            available: true,
            fetchedAt: locRes.fetchedAt,
            data: locRes.data?.data || null,
          }
        : {
            available: false,
            message: 'Data tidak tersedia',
            lastUpdatedAt: locRes.lastUpdatedAt || null,
          }
      : null,
    volcanoList: mapVols.available
      ? {
          available: true,
          v2Available: mapVols.v2Available,
          fetchedAt: mapVols.fetchedAt,
          total: mapVols.volcanoes.length,
          nearest: nearestVolcano,
        }
      : {
          available: false,
          message: 'Data tidak tersedia',
          lastUpdatedAt: mapVols.lastUpdatedAt || null,
          nearest: null,
        },
    bmkg,
  })
})

// Map Volcanoes (combines /api/v2/volcano/list and public CAP XML polygons/coordinates)
systemRouter.get('/map/volcanoes', async (req, res) => {
  const data = await getLiveMapVolcanoes()
  res.json(data)
})

// Riwayat (Location Check History + CAP Feed + Notification History)
systemRouter.get('/history', async (req, res) => {
  const store = readStore()
  const [capFeed, bmkg] = await Promise.all([getCapFeedEntries(), getBmkgEarthquakes()])
  res.json({
    locationHistory: store.locationHistory || [],
    notificationHistory: store.notificationState?.history || [],
    capFeed,
    bmkg,
  })
})

systemRouter.post('/history/location', (req, res) => {
  const { lat, lng, kab_kota, provinsi, volcanoName, krb, groundMovement, earthquake, tsunami } = req.body || {}
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return res.status(400).json({ message: 'Koordinat lat/lng wajib valid' })
  }
  const entry = {
    id: `hist-${Date.now()}`,
    lat: Number(lat),
    lng: Number(lng),
    kab_kota: kab_kota || '-',
    provinsi: provinsi || '-',
    volcanoName: volcanoName || null,
    krb: krb || null,
    groundMovement: groundMovement || null,
    earthquake: earthquake || null,
    tsunami: Boolean(tsunami),
    checkedAt: new Date().toISOString(),
  }
  const updated = updateStore((s) => {
    const prev = s.locationHistory || []
    // Avoid immediate duplicate back-to-back check for same coordinate
    const last = prev[0]
    if (last && Math.abs(last.lat - entry.lat) < 0.0001 && Math.abs(last.lng - entry.lng) < 0.0001) {
      prev[0] = entry
      s.locationHistory = prev.slice(0, 50)
    } else {
      s.locationHistory = [entry, ...prev].slice(0, 50)
    }
    return s
  })
  res.json({ ok: true, entry, locationHistory: updated.locationHistory })
})

systemRouter.delete('/history/location', (req, res) => {
  updateStore((s) => {
    s.locationHistory = []
    return s
  })
  res.json({ ok: true })
})

// Watchlist CRUD (persisted user preferences)
systemRouter.get('/watchlist', (req, res) => {
  res.json(readStore().watchlist)
})

systemRouter.post('/watchlist/location', (req, res) => {
  const { name, lat, lng } = req.body || {}
  if (!name || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return res.status(400).json({ message: 'Nama, lat, dan lng wajib valid' })
  }
  const entry = {
    id: `loc-${Date.now()}`,
    name: String(name).trim(),
    lat: Number(lat),
    lng: Number(lng),
    createdAt: new Date().toISOString(),
  }
  const updated = updateStore((s) => {
    s.watchlist.locations.unshift(entry)
    return s
  })
  res.json({ ok: true, entry, watchlist: updated.watchlist })
})

systemRouter.delete('/watchlist/location/:id', (req, res) => {
  const updated = updateStore((s) => {
    s.watchlist.locations = s.watchlist.locations.filter((l) => l.id !== req.params.id)
    return s
  })
  res.json({ ok: true, watchlist: updated.watchlist })
})

// Notifications & Web Push routes
systemRouter.get('/notifications/status', (req, res) => {
  const keys = ensureVapidKeys()
  const store = readStore()
  res.json({
    vapidPublicKey: keys.publicKey,
    subscriberCount: store.pushSubscriptions.length,
    lastCheckedAt: store.notificationState.lastCheckedAt,
    history: store.notificationState.history,
  })
})

systemRouter.post('/notifications/subscribe', (req, res) => {
  const sub = req.body
  if (!sub?.endpoint) {
    return res.status(400).json({ message: 'Data subscription Web Push tidak valid' })
  }
  const updated = updateStore((s) => {
    const exists = s.pushSubscriptions.some((item) => item.endpoint === sub.endpoint)
    if (!exists) s.pushSubscriptions.push(sub)
    return s
  })
  res.json({ ok: true, subscriberCount: updated.pushSubscriptions.length })
})

systemRouter.post('/notifications/unsubscribe', (req, res) => {
  const { endpoint } = req.body || {}
  const updated = updateStore((s) => {
    s.pushSubscriptions = s.pushSubscriptions.filter((item) => item.endpoint !== endpoint)
    return s
  })
  res.json({ ok: true, subscriberCount: updated.pushSubscriptions.length })
})

systemRouter.post('/notifications/check-now', async (req, res) => {
  const result = await runNotificationCheck()
  res.json({ ok: true, ...result })
})
