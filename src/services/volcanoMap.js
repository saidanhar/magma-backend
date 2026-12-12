import { config } from '../config.js'
import { cache } from './cache.js'
import { fetchUpstream } from './upstream.js'

function parseTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))
  return m ? m[1].trim() : ''
}

function parsePolygons(xml) {
  const polys = []
  const re = /<polygon>([\s\S]*?)<\/polygon>/gi
  let m
  while ((m = re.exec(xml)) !== null) {
    const pts = m[1]
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const [lat, lng] = pair.split(',').map(Number)
        return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null
      })
      .filter(Boolean)
    if (pts.length >= 3) polys.push(pts)
  }
  return polys
}

function parseLevelFromHeadline(headline = '') {
  if (headline.includes('Level IV') || headline.includes('Awas')) return 4
  if (headline.includes('Level III') || headline.includes('Siaga')) return 3
  if (headline.includes('Level II') || headline.includes('Waspada')) return 2
  if (headline.includes('RED')) return 4
  if (headline.includes('ORANGE')) return 3
  if (headline.includes('YELLOW')) return 2
  return 1
}

function extractColorCode(xml, headline = '') {
  const m = xml.match(/<valueName>aviation_color_code<\/valueName>\s*<value>([^<]+)<\/value>/i)
  if (m) return m[1].trim()
  if (headline.includes('RED')) return 'RED'
  if (headline.includes('ORANGE')) return 'ORANGE'
  if (headline.includes('YELLOW')) return 'YELLOW'
  if (headline.includes('GREEN')) return 'GREEN'
  return null
}

function parseNoticeCode(noticeNumber = '') {
  const m = String(noticeNumber).match(/^\d{4}([A-Z]{3})\d+$/)
  return m ? m[1] : ''
}

export async function getCapFeedEntries() {
  const feedRes = await fetchUpstream('/api/public/cap/feed', {
    authRequired: false,
    ttl: 60,
    responseType: 'xml',
  })
  if (!feedRes.ok || typeof feedRes.data !== 'string') {
    return {
      available: false,
      lastUpdatedAt: feedRes.lastUpdatedAt || null,
      entries: [],
    }
  }

  const entries = []
  const re = /<entry>([\s\S]*?)<\/entry>/gi
  let m
  while ((m = re.exec(feedRes.data)) !== null) {
    const block = m[1]
    const id = parseTag(block, 'id')
    const title = parseTag(block, 'title')
    const updated = parseTag(block, 'updated')
    const summary = parseTag(block, 'summary')
    const hrefMatch = block.match(/href="([^"]+)"/i)
    const href = hrefMatch ? hrefMatch[1] : ''
    const parts = id.split(':')
    const kind = parts[2] || (href.includes('/ven/') ? 'ven' : 'vona')
    const refId = parts[3] || href.split('/').pop() || ''
    entries.push({ id, kind, refId, title, updated, summary, href })
  }

  return {
    available: true,
    fetchedAt: feedRes.fetchedAt,
    entries,
  }
}

export async function getLiveMapVolcanoes() {
  const cacheKey = 'sigap:map:volcanoes'
  const cached = cache.get(cacheKey)
  if (cached) return cached

  // 1. Try /api/v2/volcano/list (full active volcano list when credentials are configured)
  const v2Res = await fetchUpstream('/api/v2/volcano/list', {
    authRequired: true,
    ttl: config.cacheTtl.medium,
  })

  // 2. Always fetch public CAP feed (works without auth, 50 latest alerts with real coordinates & polygons)
  const feedInfo = await getCapFeedEntries()
  const byVolcanoName = new Map()

  if (feedInfo.available && feedInfo.entries.length > 0) {
    // Pick up to 20 latest unique volcano+kind entries so we get both VONA circle coords and VEN polygons
    const picked = []
    const seenTitleKind = new Set()
    for (const e of feedInfo.entries) {
      const volName = e.title.split('—')[0].trim()
      const k = `${volName}:${e.kind}`
      if (!seenTitleKind.has(k)) {
        seenTitleKind.add(k)
        picked.push(e)
      }
      if (picked.length >= 20) break
    }

    const details = await Promise.all(
      picked.map(async (e) => {
        const capPath =
          e.kind === 'ven'
            ? `/api/public/cap/ven/${encodeURIComponent(e.refId)}`
            : `/api/public/cap/vona/${encodeURIComponent(e.refId)}`
        const res = await fetchUpstream(capPath, {
          authRequired: false,
          ttl: 21600,
          responseType: 'xml',
        })
        if (!res.ok || typeof res.data !== 'string') return null
        const xml = res.data
        const headline = parseTag(xml, 'headline')
        const areaDesc = parseTag(xml, 'areaDesc')
        const circleStr = parseTag(xml, 'circle')
        const description = parseTag(xml, 'description')
        const instruction = parseTag(xml, 'instruction')
        const polygons = parsePolygons(xml)
        const smithMatch = xml.match(/<valueName>smithsonian<\/valueName>\s*<value>([^<]+)<\/value>/i)
        const smithsonianId = smithMatch ? smithMatch[1].trim() : null

        let lat = null
        let lng = null
        let radiusKm = null
        if (circleStr) {
          const [coordPart, radPart] = circleStr.trim().split(/\s+/)
          const [cLat, cLng] = (coordPart || '').split(',').map(Number)
          if (Number.isFinite(cLat) && Number.isFinite(cLng)) {
            lat = cLat
            lng = cLng
          }
          if (Number.isFinite(Number(radPart))) radiusKm = Number(radPart)
        } else if (polygons.length > 0) {
          const pts = polygons[0]
          lat = pts.reduce((acc, p) => acc + p[0], 0) / pts.length
          lng = pts.reduce((acc, p) => acc + p[1], 0) / pts.length
        }

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
        const name = (areaDesc.split('(')[0] || headline.split('—')[0] || '').trim()
        return {
          name,
          kind: e.kind,
          refId: e.refId,
          code: e.kind === 'vona' ? parseNoticeCode(e.refId) : '',
          smithsonianId,
          areaDesc,
          lat,
          lng,
          radiusKm,
          polygons,
          level: parseLevelFromHeadline(headline),
          colorCode: extractColorCode(xml, headline),
          headline,
          description,
          instruction,
          updated: e.updated,
        }
      }),
    )

    for (const d of details.filter(Boolean)) {
      const existing = byVolcanoName.get(d.name.toLowerCase()) || {
        name: d.name,
        code: d.code,
        smithsonianId: d.smithsonianId,
        areaDesc: d.areaDesc,
        lat: d.lat,
        lng: d.lng,
        radiusKm: d.radiusKm,
        polygons: [],
        level: d.level,
        colorCode: d.colorCode,
        latestHeadline: d.headline,
        description: d.description,
        instruction: d.instruction,
        updatedAt: d.updated,
        noticeNumber: d.kind === 'vona' ? d.refId : null,
        venUuid: d.kind === 'ven' ? d.refId : null,
        source: 'PVMBG CAP Feed (Publik)',
      }
      if (d.code && !existing.code) existing.code = d.code
      if (d.smithsonianId && !existing.smithsonianId) existing.smithsonianId = d.smithsonianId
      if (d.polygons?.length) existing.polygons = [...existing.polygons, ...d.polygons]
      if (d.instruction && !existing.instruction) existing.instruction = d.instruction
      if (d.colorCode && !existing.colorCode) existing.colorCode = d.colorCode
      existing.level = Math.max(existing.level, d.level)
      if (d.kind === 'vona') {
        existing.lat = d.lat
        existing.lng = d.lng
        existing.noticeNumber = d.refId
      }
      if (d.kind === 'ven') existing.venUuid = d.refId
      byVolcanoName.set(d.name.toLowerCase(), existing)
    }
  }

  // Merge /api/v2/volcano/list when available
  const merged = []
  const seenNames = new Set()
  if (v2Res.ok && Array.isArray(v2Res.data)) {
    for (const v of v2Res.data) {
      const capExtra = byVolcanoName.get((v.ga_nama_gapi || '').toLowerCase())
      seenNames.add((v.ga_nama_gapi || '').toLowerCase())
      merged.push({
        name: v.ga_nama_gapi,
        code: v.ga_code,
        smithsonianId: v.smithsonian_id,
        areaDesc: `${v.ga_nama_gapi} (${v.ga_kab_gapi}, ${v.ga_prov_gapi})`,
        province: v.ga_prov_gapi,
        regency: v.ga_kab_gapi,
        elevation: v.ga_elev_gapi,
        lat: v.ga_lat_gapi,
        lng: v.ga_lon_gapi,
        level: v.ga_status,
        hasVona: v.has_vona,
        sinceDate: v.since?.date || null,
        polygons: capExtra?.polygons || [],
        colorCode: capExtra?.colorCode || null,
        latestHeadline: capExtra?.latestHeadline || null,
        description: capExtra?.description || null,
        instruction: capExtra?.instruction || null,
        source: 'PVMBG /api/v2/volcano/list',
      })
    }
  }

  for (const [key, capVol] of byVolcanoName.entries()) {
    if (!seenNames.has(key)) merged.push(capVol)
  }

  const out = {
    available: merged.length > 0,
    v2Available: Boolean(v2Res.ok && Array.isArray(v2Res.data)),
    capAvailable: feedInfo.available,
    fetchedAt: v2Res.fetchedAt || feedInfo.fetchedAt || null,
    lastUpdatedAt: v2Res.lastUpdatedAt || feedInfo.lastUpdatedAt || null,
    volcanoes: merged,
  }

  if (out.available) cache.set(cacheKey, out, 120)
  return out
}
