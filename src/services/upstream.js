import crypto from 'node:crypto'
import { config } from '../config.js'
import { cache } from './cache.js'
import { getLastKnown, saveLastKnown } from './lastKnown.js'
import { readStore, updateStore } from './store.js'

const ONE_HOUR_MS = 60 * 60 * 1000

export function getStoredToken() {
  const store = readStore()
  if (store.auth?.token) return store.auth
  if (config.bearerToken) {
    return {
      token: config.bearerToken,
      type: 'Bearer',
      days_remaining: null,
      expired_at: null,
      obtained_at: null,
      app_id_hint: 'env',
    }
  }
  return null
}

function makeCredFingerprint(id, key) {
  return crypto.createHash('sha256').update(`${id}:${key}`).digest('hex').slice(0, 16)
}

export async function loginStakeholder(appId, secretKey) {
  const id = appId || config.appId
  const key = secretKey || config.secretKey
  if (!id || !key) {
    return {
      ok: false,
      status: 400,
      data: { message: 'app_id dan secret_key belum diisi di .env' },
    }
  }

  const credFingerprint = makeCredFingerprint(id, key)

  // Enforce panitia rule: max 1 login request per hour per credential (persisted in store.json)
  const store = readStore()
  const lastAttemptMs = store.auth?.last_login_attempt_at ? Date.parse(store.auth.last_login_attempt_at) : 0
  const sameCred = store.auth?.cred_fingerprint === credFingerprint
  if (sameCred && lastAttemptMs && Date.now() - lastAttemptMs < ONE_HOUR_MS) {
    if (store.auth?.token) {
      return {
        ok: true,
        status: 200,
        data: store.auth,
      }
    }
    return {
      ok: false,
      status: 429,
      data: {
        message:
          store.auth?.last_login_error ||
          'Batas login 1 kali per jam per kredensial masih berlangsung; gunakan token tersimpan atau tunggu.',
      },
    }
  }

  updateStore((s) => {
    s.auth.last_login_attempt_at = new Date().toISOString()
    s.auth.app_id_hint = id.slice(0, 8) + '***'
    s.auth.cred_fingerprint = credFingerprint
    s.auth.last_login_error = null
    return s
  })

  const url = `${config.upstreamBase}/api/login/stakeholder?app_id=${encodeURIComponent(id)}&secret_key=${encodeURIComponent(key)}`
  let res
  let text = ''
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'User-Agent': 'SIGAP-MAGMA-HACK-2026' },
      signal: AbortSignal.timeout(20000),
    })
    text = await res.text()
  } catch (err) {
    updateStore((s) => {
      s.auth.last_login_attempt_at = null
      s.auth.last_login_error = `Gagal terhubung ke server login PVMBG: ${err.message}`
      return s
    })
    return {
      ok: false,
      status: 504,
      data: { message: `Gagal terhubung ke server login PVMBG: ${err.message}` },
    }
  }

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = { message: text }
  }

  if (res.ok && parsed?.token) {
    updateStore((s) => {
      s.auth = {
        token: parsed.token,
        type: parsed.type || 'Bearer',
        days_remaining: parsed.days_remaining ?? null,
        expired_at: parsed.expired_at ?? null,
        obtained_at: new Date().toISOString(),
        last_login_attempt_at: new Date().toISOString(),
        app_id_hint: id.slice(0, 8) + '***',
        cred_fingerprint: credFingerprint,
        last_login_error: null,
      }
      return s
    })
  } else {
    updateStore((s) => {
      s.auth.token = ''
      s.auth.last_login_error = parsed?.message || `HTTP ${res.status} dari MAGMA login`
      return s
    })
  }

  return { ok: res.ok, status: res.status, data: parsed }
}

export async function fetchUpstream(
  apiPath,
  { query = {}, authRequired = true, ttl = 60, responseType = 'json' } = {},
) {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  }
  const queryString = qs.toString()
  const fullPath = `${apiPath}${queryString ? `?${queryString}` : ''}`
  const cacheKey = `upstream:${responseType}:${fullPath}`

  if (ttl > 0) {
    const cached = cache.get(cacheKey)
    if (cached) return { ...cached, fromCache: true }
  }

  const headers = {
    Accept: responseType === 'xml' ? 'application/xml, application/atom+xml, text/xml' : 'application/json',
    'User-Agent': 'SIGAP-MAGMA-HACK-2026',
  }

  if (authRequired) {
    let auth = getStoredToken()
    let loginErrorMsg = null
    if (!auth?.token && config.appId && config.secretKey) {
      const loginRes = await loginStakeholder(config.appId, config.secretKey)
      if (loginRes.ok) auth = getStoredToken()
      else loginErrorMsg = loginRes.data?.message || `HTTP ${loginRes.status} saat login MAGMA`
    }
    if (!auth?.token) {
      const prev = getLastKnown(cacheKey)
      return {
        ok: false,
        status: 401,
        contentType: 'application/json',
        lastUpdatedAt: prev?.fetchedAt || null,
        data: {
          available: false,
          message: 'Data tidak tersedia',
          reason:
            loginErrorMsg ||
            'Kredensial PVMBG (MAGMA_APP_ID / MAGMA_SECRET_KEY / MAGMA_BEARER_TOKEN) belum dikonfigurasi di backend .env.',
          lastUpdatedAt: prev?.fetchedAt || null,
        },
      }
    }
    headers.Authorization = `${auth.type || 'Bearer'} ${auth.token}`
  }

  const targetUrl = `${config.upstreamBase}${fullPath}`
  try {
    let res = await fetch(targetUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    })

    // If stored Bearer token expired or got 401, refresh once via loginStakeholder (1x/hour rule still enforced)
    if (res.status === 401 && authRequired && config.appId && config.secretKey) {
      updateStore((s) => {
        s.auth.token = ''
        return s
      })
      const relogin = await loginStakeholder(config.appId, config.secretKey)
      if (relogin.ok) {
        const refreshed = getStoredToken()
        if (refreshed?.token) {
          headers.Authorization = `${refreshed.type || 'Bearer'} ${refreshed.token}`
          res = await fetch(targetUrl, {
            method: 'GET',
            headers,
            signal: AbortSignal.timeout(15000),
          })
        }
      }
    }

    const contentType =
      res.headers.get('content-type') || (responseType === 'xml' ? 'application/xml' : 'application/json')

    if (responseType === 'buffer') {
      const buf = Buffer.from(await res.arrayBuffer())
      if (res.ok) {
        const out = { ok: true, status: res.status, contentType, data: buf, fetchedAt: new Date().toISOString() }
        if (ttl > 0) cache.set(cacheKey, out, ttl)
        return out
      }
      return { ok: false, status: res.status, contentType, data: buf, lastUpdatedAt: null }
    }

    const rawText = await res.text()
    let data = rawText
    if (responseType === 'json') {
      try {
        data = JSON.parse(rawText)
      } catch {
        data = { message: rawText }
      }
    }

    if (res.ok) {
      const saved = saveLastKnown(cacheKey, data, contentType)
      const out = { ok: true, status: res.status, contentType, data, fetchedAt: saved.fetchedAt }
      if (ttl > 0) cache.set(cacheKey, out, ttl)
      return out
    }

    const prev = getLastKnown(cacheKey)
    return {
      ok: false,
      status: res.status,
      contentType,
      lastUpdatedAt: prev?.fetchedAt || null,
      data:
        responseType === 'json'
          ? {
              available: false,
              message: 'Data tidak tersedia',
              reason: data?.message || `Upstream HTTP ${res.status}`,
              lastUpdatedAt: prev?.fetchedAt || null,
            }
          : rawText,
    }
  } catch (err) {
    const prev = getLastKnown(cacheKey)
    return {
      ok: false,
      status: 503,
      contentType: 'application/json',
      lastUpdatedAt: prev?.fetchedAt || null,
      data: {
        available: false,
        message: 'Data tidak tersedia',
        reason: err.message || 'Gagal terhubung ke server PVMBG',
        lastUpdatedAt: prev?.fetchedAt || null,
      },
    }
  }
}
