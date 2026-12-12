import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.resolve(__dirname, '../../data')
const STORE_FILE = path.join(DATA_DIR, 'store.json')

const DEFAULT_STORE = {
  auth: {
    token: '',
    type: 'Bearer',
    days_remaining: null,
    expired_at: null,
    obtained_at: null,
    app_id_hint: '',
  },
  watchlist: {
    volcanoes: [],
    locations: [],
  },
  locationHistory: [],
  vapidKeys: null,
  pushSubscriptions: [],
  notificationState: {
    volcanoLevels: {},
    seenEventKeys: [],
    lastCheckedAt: null,
    history: [],
  },
}

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  if (!fs.existsSync(STORE_FILE)) {
    fs.writeFileSync(STORE_FILE, JSON.stringify(DEFAULT_STORE, null, 2), 'utf8')
  }
}

export function readStore() {
  ensureStore()
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return {
      ...DEFAULT_STORE,
      ...parsed,
      auth: { ...DEFAULT_STORE.auth, ...(parsed.auth || {}) },
      watchlist: { ...DEFAULT_STORE.watchlist, ...(parsed.watchlist || {}) },
      locationHistory: Array.isArray(parsed.locationHistory) ? parsed.locationHistory : [],
      pushSubscriptions: Array.isArray(parsed.pushSubscriptions) ? parsed.pushSubscriptions : [],
      notificationState: {
        ...DEFAULT_STORE.notificationState,
        ...(parsed.notificationState || {}),
        seenEventKeys: Array.isArray(parsed.notificationState?.seenEventKeys)
          ? parsed.notificationState.seenEventKeys
          : [],
        history: Array.isArray(parsed.notificationState?.history) ? parsed.notificationState.history : [],
      },
    }
  } catch {
    return structuredClone(DEFAULT_STORE)
  }
}

export function writeStore(next) {
  ensureStore()
  fs.writeFileSync(STORE_FILE, JSON.stringify(next, null, 2), 'utf8')
  return next
}

export function updateStore(mutator) {
  const current = readStore()
  const updated = mutator(structuredClone(current)) || current
  return writeStore(updated)
}
