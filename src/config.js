import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(__dirname, '../.env') })

export const config = {
  port: Number(process.env.PORT || 4000),
  upstreamBase: (process.env.MAGMA_UPSTREAM_BASE || 'https://vsi.esdm.go.id/data').replace(/\/+$/, ''),
  appId: (process.env.MAGMA_APP_ID || process.env.APP_ID || '').trim(),
  secretKey: (process.env.MAGMA_SECRET_KEY || process.env.SECRET_KEY || '').trim(),
  bearerToken: (process.env.MAGMA_BEARER_TOKEN || '').trim(),
  cacheTtl: {
    short: Number(process.env.CACHE_TTL_SHORT || 60),
    medium: Number(process.env.CACHE_TTL_MEDIUM || 300),
    long: Number(process.env.CACHE_TTL_LONG || 3600),
  },
  pollIntervalSeconds: Number(process.env.POLL_INTERVAL_SECONDS || 120),
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:sigap@localhost',
}
