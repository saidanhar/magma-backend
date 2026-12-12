import { createRequire } from 'node:module'
import { config } from '../config.js'

const require = createRequire(import.meta.url)

// web-push dimuat saat dibutuhkan saja. Jika gagal dimuat (mis. di Vercel),
// backend tetap berjalan dan fitur push dilewati.
let webpushModule = null
function getWebPush() {
  if (webpushModule) return webpushModule
  try {
    webpushModule = require('web-push')
  } catch (err) {
    console.warn('web-push tidak dapat dimuat, fitur push dinonaktifkan:', err.message)
    webpushModule = null
  }
  return webpushModule
}
import { getBmkgEarthquakes } from './bmkg.js'
import { readStore, updateStore } from './store.js'
import { fetchUpstream } from './upstream.js'

let pollerTimer = null
let lastManualCheckMs = 0

export function ensureVapidKeys() {
  const webpush = getWebPush()
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    if (webpush) webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey)
    return { publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey }
  }
  const store = readStore()
  if (store.vapidKeys?.publicKey && store.vapidKeys?.privateKey) {
    if (webpush) webpush.setVapidDetails(config.vapidSubject, store.vapidKeys.publicKey, store.vapidKeys.privateKey)
    return store.vapidKeys
  }
  if (!webpush) return { publicKey: '', privateKey: '' }
  const generated = webpush.generateVAPIDKeys()
  updateStore((s) => {
    s.vapidKeys = generated
    return s
  })
  webpush.setVapidDetails(config.vapidSubject, generated.publicKey, generated.privateKey)
  return generated
}

function parseLatestCapVenFromXml(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return null
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g
  let match
  while ((match = entryRegex.exec(xmlText)) !== null) {
    const block = match[1]
    const idMatch = block.match(/<id>([^<]+)<\/id>/)
    const titleMatch = block.match(/<title>([^<]+)<\/title>/)
    const updatedMatch = block.match(/<updated>([^<]+)<\/updated>/)
    const summaryMatch = block.match(/<summary>([^<]+)<\/summary>/)
    const id = idMatch?.[1]?.trim() || ''
    if (id.startsWith('urn:magma:ven:')) {
      return {
        id,
        title: titleMatch?.[1]?.trim() || 'Kejadian Letusan Baru',
        updated: updatedMatch?.[1]?.trim() || '',
        summary: summaryMatch?.[1]?.trim() || '',
      }
    }
  }
  return null
}

async function sendWebPushAll(payload) {
  const webpush = getWebPush()
  if (!webpush) return
  ensureVapidKeys()
  const store = readStore()
  const subs = store.pushSubscriptions || []
  if (subs.length === 0) return

  const expiredEndpoints = []
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload))
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          expiredEndpoints.push(sub.endpoint)
        }
      }
    }),
  )

  if (expiredEndpoints.length > 0) {
    updateStore((s) => {
      s.pushSubscriptions = s.pushSubscriptions.filter((sub) => !expiredEndpoints.includes(sub.endpoint))
      return s
    })
  }
}

export async function runNotificationCheck() {
  const nowMs = Date.now()
  if (nowMs - lastManualCheckMs < 5000) {
    const store = readStore()
    return {
      checkedAt: store.notificationState.lastCheckedAt || new Date().toISOString(),
      newEvents: [],
      totalHistory: store.notificationState.history.length,
    }
  }
  lastManualCheckMs = nowMs

  const newEvents = []
  const store = readStore()
  const seen = new Set(store.notificationState.seenEventKeys || [])
  const prevLevels = { ...(store.notificationState.volcanoLevels || {}) }
  const nextLevels = { ...prevLevels }

  // 1. Check Volcano Level Changes (requires /api/v2/volcano/list when configured)
  const volRes = await fetchUpstream('/api/v2/volcano/list', { authRequired: true, ttl: 60 })
  if (volRes.ok && Array.isArray(volRes.data)) {
    const hadBaseline = Object.keys(prevLevels).length > 0
    for (const v of volRes.data) {
      const prevStatus = prevLevels[v.ga_code]
      nextLevels[v.ga_code] = v.ga_status
      if (hadBaseline && prevStatus !== undefined && prevStatus !== v.ga_status) {
        const key = `lvl:${v.ga_code}:${prevStatus}->${v.ga_status}:${v.since?.date || ''}`
        if (!seen.has(key)) {
          seen.add(key)
          newEvents.push({
            id: key,
            kind: 'level',
            title: `Perubahan Level G. ${v.ga_nama_gapi}`,
            body: `Status berubah dari Level ${prevStatus} menjadi Level ${v.ga_status}. Aplikasi ini bukan kanal peringatan resmi.`,
            source: 'PVMBG (MAGMA Indonesia)',
            eventTime: v.since?.date || new Date().toISOString(),
            url: `/#/gunung/${v.ga_code}`,
            createdAt: new Date().toISOString(),
          })
        }
      }
    }
  }

  // 2. Check New Eruption (VEN) from public CAP feed (works without auth) or /v2/volcano/ven/latest
  const capRes = await fetchUpstream('/api/public/cap/feed', {
    authRequired: false,
    ttl: 30,
    responseType: 'xml',
  })
  if (capRes.ok) {
    const ven = parseLatestCapVenFromXml(capRes.data)
    if (ven) {
      const key = `ven:${ven.id}`
      if (!seen.has(key)) {
        seen.add(key)
        newEvents.push({
          id: key,
          kind: 'eruption',
          title: `Erupsi Terbaru: ${ven.title}`,
          body: `${ven.summary} Sumber: PVMBG (${ven.updated}). Aplikasi ini bukan kanal peringatan resmi.`,
          source: 'PVMBG (CAP Feed)',
          eventTime: ven.updated,
          url: '/#/gunung',
          createdAt: new Date().toISOString(),
        })
      }
    }
  }

  // 3. Check New Earthquake + Tsunami Potensi from BMKG open data
  const bmkg = await getBmkgEarthquakes()
  if (bmkg.available && bmkg.latest) {
    const g = bmkg.latest
    const key = `bmkg:${g.DateTime || `${g.Tanggal}_${g.Jam}`}`
    if (!seen.has(key)) {
      seen.add(key)
      newEvents.push({
        id: key,
        kind: 'earthquake',
        title: `Gempa BMKG M ${g.Magnitude} — ${g.Wilayah}`,
        body: `Potensi: ${g.Potensi || '-'}. Waktu: ${g.Tanggal} ${g.Jam}. Sumber: BMKG. Aplikasi ini bukan kanal peringatan resmi.`,
        source: 'BMKG (data.bmkg.go.id)',
        eventTime: `${g.Tanggal} ${g.Jam}`,
        potensi: g.Potensi || '-',
        url: '/#/gempa',
        createdAt: new Date().toISOString(),
      })
    }
  }

  // Persist deduplicated state
  const seenList = [...seen].slice(-200)
  updateStore((s) => {
    s.notificationState.volcanoLevels = nextLevels
    s.notificationState.seenEventKeys = seenList
    s.notificationState.lastCheckedAt = new Date().toISOString()
    if (newEvents.length > 0) {
      s.notificationState.history = [...newEvents, ...(s.notificationState.history || [])].slice(0, 30)
    }
    return s
  })

  // Send Web Push for newly detected unique events
  for (const ev of newEvents) {
    await sendWebPushAll(ev)
  }

  return {
    checkedAt: new Date().toISOString(),
    newEvents,
    totalHistory: readStore().notificationState.history.length,
  }
}

export function startNotificationPoller() {
  // Poller latar belakang tidak berjalan di serverless (Vercel)
  if (process.env.VERCEL) return
  ensureVapidKeys()
  if (pollerTimer) clearInterval(pollerTimer)
  const intervalMs = Math.max(30, config.pollIntervalSeconds) * 1000
  pollerTimer = setInterval(() => {
    runNotificationCheck().catch((err) => console.error('Poller error:', err.message))
  }, intervalMs)
}
