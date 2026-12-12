import dns from 'node:dns'
import express from 'express'
import cors from 'cors'
import { config } from './config.js'
import { magmaRouter } from './routes/magmaRoutes.js'
import { systemRouter } from './routes/systemRoutes.js'
import { startNotificationPoller } from './services/notifications.js'

// Prefer IPv4 first to avoid IPv6 blackhole timeouts on upstream government APIs
dns.setDefaultResultOrder('ipv4first')

const app = express()

app.use(
  cors({
    origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(',') : true,
  }),
)
app.use(express.json())

app.use((req, res, next) => {
  const start = Date.now()
  res.on('finish', () => {
    const ms = Date.now() - start
    console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`)
  })
  next()
})

app.get('/', (req, res) => {
  res.json({
    service: 'SIGAP MAGMA Backend API',
    status: 'running',
    message: 'Server Backend API aktif. Gunakan /api/* untuk data MAGMA dan /api/system/* untuk status & BMKG.',
    endpoints: {
      health: '/health',
      systemStatus: '/api/system/status',
      bmkgGempa: '/api/system/bmkg/gempa',
      mapVolcanoes: '/api/system/map/volcanoes',
    },
  })
})

app.get('/favicon.ico', (req, res) => res.status(204).end())

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'sigap-magma-backend', timestamp: new Date().toISOString() })
})

// Exact MAGMA Open API v2 endpoints (44 endpoints)
app.use('/api', magmaRouter)

// Backend system, BMKG earthquake, safety summary, & watchlist routes
app.use('/api/system', systemRouter)

app.use((req, res) => {
  res.status(404).json({ available: false, message: `Endpoint tidak ditemukan: ${req.method} ${req.originalUrl}` })
})

app.use((err, req, res, _next) => {
  void _next
  console.error('Unhandled backend error:', err?.message || err)
  res.status(502).json({ available: false, message: 'Data tidak tersedia', reason: err?.message || 'Internal error' })
})

// Di Vercel (serverless) tidak ada app.listen dan tidak ada poller latar belakang
if (!process.env.VERCEL) {
  const server = app.listen(config.port, () => {
    console.log(`SIGAP MAGMA Backend running at http://localhost:${config.port}`)
    startNotificationPoller()
  })

  function shutdown(signal) {
    console.log(`Menerima ${signal}, menutup server backend...`)
    server.close(() => process.exit(0))
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

export default app
