import express from 'express'
import { config } from '../config.js'
import { fetchUpstream, loginStakeholder } from '../services/upstream.js'

export const magmaRouter = express.Router()

async function proxyUpstream(
  req,
  res,
  { upstreamPath, query = {}, authRequired = true, ttl = 60, responseType = 'json' },
) {
  try {
    const result = await fetchUpstream(upstreamPath, { query, authRequired, ttl, responseType })
    res.setHeader('X-Magma-Source', result.fromCache ? 'upstream-cache' : 'upstream')
    if (result.fetchedAt) res.setHeader('X-Magma-Last-Updated', result.fetchedAt)
    if (result.lastUpdatedAt) res.setHeader('X-Magma-Last-Updated', result.lastUpdatedAt)
    if (result.contentType) res.setHeader('Content-Type', result.contentType)
    const isUiClient = req.headers['x-sigap-ui'] === '1'
    const outStatus = !result.ok && isUiClient && responseType === 'json' ? 200 : result.status
    return res.status(outStatus).send(result.data)
  } catch (err) {
    console.error('proxyUpstream error:', err?.message || err)
    return res.status(502).json({ available: false, message: 'Data tidak tersedia', reason: err?.message || 'Internal error' })
  }
}

// 1. Authentication (hanya untuk lokal; dinonaktifkan di produksi/Vercel)
magmaRouter.post('/login/stakeholder', async (req, res) => {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    return res.status(404).json({ available: false, message: 'Endpoint tidak tersedia' })
  }
  // Secret hanya dari body, tidak lagi dari query string (agar tidak masuk log)
  const app_id = req.body?.app_id
  const secret_key = req.body?.secret_key
  try {
    const result = await loginStakeholder(app_id, secret_key)
    return res.status(result.status).json(result.data)
  } catch (err) {
    return res.status(502).json({ available: false, message: 'Data tidak tersedia', reason: err.message })
  }
})

// 2. Status dan Informasi
magmaRouter.get('/v2/press-release', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/press-release',
    query: req.query,
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/press-release/:route', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/press-release/${encodeURIComponent(req.params.route)}`,
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/volcano/list', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/list',
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/volcano/list/status', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/list/status',
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/volcano/list/status-date', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/list/status-date',
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/home/esdm', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/home/esdm',
    ttl: config.cacheTtl.short,
  }),
)

// 3. Gunung Api > VAR
magmaRouter.get('/v2/volcano/var', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/var',
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/volcano/var/filter', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/var/filter',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/var/:code', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/volcano/var/${encodeURIComponent(req.params.code)}`,
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/var/:code/:noticenumber', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/volcano/var/${encodeURIComponent(req.params.code)}/${encodeURIComponent(req.params.noticenumber)}`,
    ttl: config.cacheTtl.long,
  }),
)

// 4. Gunung Api > VEN
magmaRouter.get('/v2/volcano/ven', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/ven',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/ven/latest', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/ven/latest',
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/ven/filter', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/ven/filter',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/ven/:id', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/volcano/ven/${encodeURIComponent(req.params.id)}`,
    ttl: config.cacheTtl.long,
  }),
)

// 5. Gunung Api > VONA
magmaRouter.get('/v2/volcano/vona', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/vona',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/vona/latest', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/vona/latest',
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/vona/filter', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/vona/filter',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/vona/:uuid', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/volcano/vona/${encodeURIComponent(req.params.uuid)}`,
    ttl: config.cacheTtl.long,
  }),
)

// 6. Gunung Api > Visual
magmaRouter.get('/v2/volcano/visual', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/visual',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/visual/:id/detail', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/volcano/visual/${encodeURIComponent(req.params.id)}/detail`,
    ttl: 30,
  }),
)

// 7. Gunung Api > Seismik (Helicorder)
magmaRouter.get('/v2/volcano/helicorder', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/volcano/helicorder',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/volcano/helicorder/:scnl/detail', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/volcano/helicorder/${encodeURIComponent(req.params.scnl)}/detail`,
    ttl: 30,
  }),
)

// 8. Gerakan Tanah
magmaRouter.get('/v2/ground-movement', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/ground-movement',
    query: req.query,
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/ground-movement/latest', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/ground-movement/latest',
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/ground-movement/filter', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/ground-movement/filter',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/ground-movement/:id', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/ground-movement/${encodeURIComponent(req.params.id)}`,
    ttl: config.cacheTtl.long,
  }),
)

// 9. Gempa Bumi & Tsunami
magmaRouter.get('/v2/earthquake-tsunami', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/earthquake-tsunami',
    query: req.query,
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/earthquake-tsunami/latest', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/earthquake-tsunami/latest',
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/earthquake-tsunami/filter', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/earthquake-tsunami/filter',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

magmaRouter.get('/v2/earthquake-tsunami/:id', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/earthquake-tsunami/${encodeURIComponent(req.params.id)}`,
    ttl: config.cacheTtl.long,
  }),
)

// 10. Geohazard Dashboard
magmaRouter.get('/v2/geohazard-dashboard/gunung-api', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/geohazard-dashboard/gunung-api',
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/geohazard-dashboard/rektek', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/geohazard-dashboard/rektek',
    ttl: config.cacheTtl.medium,
  }),
)

magmaRouter.get('/v2/geohazard-dashboard/statistics', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/geohazard-dashboard/statistics',
    query: req.query,
    ttl: config.cacheTtl.short,
  }),
)

// 11. Wilayah Administratif
magmaRouter.get('/v2/area/provinces', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/v2/area/provinces',
    ttl: config.cacheTtl.long,
  }),
)

magmaRouter.get('/v2/area/provinces/:province_id/cities', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/area/provinces/${encodeURIComponent(req.params.province_id)}/cities`,
    ttl: config.cacheTtl.long,
  }),
)

magmaRouter.get('/v2/area/cities/:city_id/districts', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/v2/area/cities/${encodeURIComponent(req.params.city_id)}/districts`,
    ttl: config.cacheTtl.long,
  }),
)

// 12. Geospatial API (No Auth)
magmaRouter.get('/public/geohazard/my-location', (req, res) => {
  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -11.5 || lat > 6.5 || lng < 94.5 || lng > 141.5) {
    return res.status(400).json({
      available: false,
      message: 'Koordinat berada di luar wilayah Indonesia (lat: -11.5..6.5, lng: 94.5..141.5)',
    })
  }
  return proxyUpstream(req, res, {
    upstreamPath: '/api/public/geohazard/my-location',
    query: { lat, lng },
    authRequired: false,
    ttl: config.cacheTtl.medium,
  })
})

magmaRouter.get('/public/geohazard/map-layer/layers', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/public/geohazard/map-layer/layers',
    authRequired: false,
    ttl: config.cacheTtl.long,
  }),
)

magmaRouter.get('/public/geohazard/map-layer/wms', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/public/geohazard/map-layer/wms',
    query: req.query,
    authRequired: false,
    ttl: config.cacheTtl.medium,
    responseType: 'buffer',
  }),
)

// 13. Common Alerting Protocol (CAP) XML (No Auth)
magmaRouter.get('/public/cap/feed', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: '/api/public/cap/feed',
    authRequired: false,
    ttl: 30,
    responseType: 'xml',
  }),
)

magmaRouter.get('/public/cap/vona/latest/:smithsonianId', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/public/cap/vona/latest/${encodeURIComponent(req.params.smithsonianId)}`,
    authRequired: false,
    ttl: 30,
    responseType: 'xml',
  }),
)

magmaRouter.get('/public/cap/vona/:noticeNumber', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/public/cap/vona/${encodeURIComponent(req.params.noticeNumber)}`,
    authRequired: false,
    ttl: 21600,
    responseType: 'xml',
  }),
)

magmaRouter.get('/public/cap/ven/:uuid', (req, res) =>
  proxyUpstream(req, res, {
    upstreamPath: `/api/public/cap/ven/${encodeURIComponent(req.params.uuid)}`,
    authRequired: false,
    ttl: 21600,
    responseType: 'xml',
  }),
)
