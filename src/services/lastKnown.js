import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// Di Vercel hanya /tmp yang bisa ditulis (sementara, hilang saat instance berganti)
const DATA_DIR = process.env.VERCEL
  ? '/tmp/sigap-data'
  : path.resolve(__dirname, '../../data')
const CACHE_FILE = path.join(DATA_DIR, 'last-known.json')

let snapshotMap = null

function ensureDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
    return true
  } catch (err) {
    console.warn('lastKnown: folder data tidak bisa dibuat:', err.message)
    return false
  }
}

function loadMap() {
  if (snapshotMap) return snapshotMap
  snapshotMap = {}
  try {
    if (ensureDir() && fs.existsSync(CACHE_FILE)) {
      snapshotMap = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {}
    }
  } catch {
    snapshotMap = {}
  }
  return snapshotMap
}

function persistMap() {
  // Penyimpanan ke file bersifat opsional; data tetap tersimpan di memori
  try {
    if (!ensureDir()) return
    fs.writeFileSync(CACHE_FILE, JSON.stringify(snapshotMap, null, 2), 'utf8')
  } catch (err) {
    console.warn('lastKnown: gagal menulis file:', err.message)
  }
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
