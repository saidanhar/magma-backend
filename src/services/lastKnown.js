import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.resolve(__dirname, '../../data')
const CACHE_FILE = path.join(DATA_DIR, 'last-known.json')

let snapshotMap = null

function loadMap() {
  if (snapshotMap) return snapshotMap
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  if (!fs.existsSync(CACHE_FILE)) {
    snapshotMap = {}
    return snapshotMap
  }
  try {
    snapshotMap = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {}
  } catch {
    snapshotMap = {}
  }
  return snapshotMap
}

function persistMap() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(CACHE_FILE, JSON.stringify(snapshotMap, null, 2), 'utf8')
}

export function saveLastKnown(key, data, contentType = 'application/json') {
  const map = loadMap()
  const entry = {
    data,
    contentType,
    fetchedAt: new Date().toISOString(),
  }
  map[key] = entry
  persistMap()
  return entry
}

export function getLastKnown(key) {
  const map = loadMap()
  return map[key] || null
}

export function getAllLastKnownMeta() {
  const map = loadMap()
  const out = {}
  for (const [k, v] of Object.entries(map)) {
    out[k] = v.fetchedAt
  }
  return out
}
