/**
 * Vesper Island — Multi-Source Time-Synced Lyrics Engine
 * Adapted from:
 * - Fuwni/dynamic-island-windows (Atoll, Services/LyricsService.cs, MIT) — LRCLIB & LRC parser
 * - MoFeng2223/BrimDeck (src/BrimDeck.Core/QqLyrics.cs, Apache-2.0) — QQ Music lyric lookup
 *
 * Fetches full time-synced LRC lyrics with local disk caching so any song played in
 * QQ Music, NetEase Cloud Music, Spotify, Apple Music, or browser tabs displays live
 * line-by-line synced lyrics right inside the Dynamic Island!
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const TIME_TAG_RE = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g
const OFFSET_RE = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i
const JUNK_RE = /\s*[([][^)\]]*(?:official|video|audio|lyric|clip|visualizer|remaster|\bmv\b|\bhd\b|4k)[^)\]]*[)\]]/gi
const FEAT_RE = /\s*[([](?:feat\.?|ft\.?|featuring)\s[^)\]]*[)\]]/gi

export function cleanTrackMeta(artist = '', title = '') {
  let t = String(title || '').replace(JUNK_RE, '').replace(FEAT_RE, '').trim()
  let a = String(artist || '').replace(/\s*-\s*Topic$/i, '').trim()
  const pipeIdx = t.indexOf(' | ')
  if (pipeIdx > 0) t = t.slice(0, pipeIdx).trim()
  // Handle "Artist - Song" titles from browser tabs when artist is blank
  if (!a) {
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t)
    if (m) { a = m[1].trim(); t = m[2].trim() }
  }
  return {
    artist: a.replace(/\s{2,}/g, ' ').trim(),
    title: t.replace(/\s{2,}/g, ' ').trim(),
  }
}

/**
 * Parse standard LRC format (`[mm:ss.xx]lyric`) with optional `[offset:ms]` support.
 * Returns sorted `[{ timeSec, text }]`.
 */
export function parseLrc(raw = '') {
  const lines = []
  let offsetMs = 0
  for (const row of String(raw || '').split(/\r?\n/)) {
    const off = OFFSET_RE.exec(row)
    if (off) { offsetMs = Number(off[1]) || 0; continue }
    const tags = [...row.matchAll(TIME_TAG_RE)]
    if (!tags.length) continue
    const text = row.replace(TIME_TAG_RE, '').trim()
    if (!text) continue
    for (const m of tags) {
      const mins = Number(m[1]) || 0
      const secs = Number(String(m[2]).replace(':', '.')) || 0
      lines.push({ timeSec: Math.max(0, mins * 60 + secs), text })
    }
  }
  if (offsetMs !== 0) {
    for (const item of lines) item.timeSec = Math.max(0, item.timeSec - offsetMs / 1000)
  }
  lines.sort((a, b) => a.timeSec - b.timeSec)
  return lines
}

/** Binary search for the active lyric line at `seconds` (returns -1 before first line). */
export function lyricIndexAt(lines, seconds) {
  if (!Array.isArray(lines) || !lines.length) return -1
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].timeSec <= seconds) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

function decodeHtmlEntities(s = '') {
  return String(s)
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

export class LyricsService {
  constructor({ cacheDir = null, fetchImpl = fetch } = {}) {
    this.cacheDir = cacheDir
    this.fetchImpl = fetchImpl
    this.memCache = new Map()
    this.inflight = new Map()
  }

  async getLyrics({ title = '', artist = '', durationSec = 0, album = '' } = {}) {
    const cleaned = cleanTrackMeta(artist, title)
    if (!cleaned.title) return null
    const key = `${cleaned.artist}|${cleaned.title}|${Math.round((Number(durationSec) || 0) / 3)}`.toLowerCase()
    if (this.memCache.has(key)) return this.memCache.get(key)
    const fromDisk = this.#readDisk(key)
    if (fromDisk !== undefined) {
      this.memCache.set(key, fromDisk)
      return fromDisk
    }
    if (this.inflight.has(key)) return this.inflight.get(key)

    const task = (async () => {
      let result = null
      // 1. Try QQ Music catalog first for fast Chinese/global coverage (per BrimDeck QqLyrics.cs)
      result = await this.#fetchFromQq(cleaned.title, cleaned.artist, durationSec).catch(() => null)
      // 2. Fallback to LRCLIB (free, no key, per Atoll LyricsService.cs)
      if (!result) {
        result = await this.#fetchFromLrclib(cleaned.title, cleaned.artist, durationSec, album).catch(() => null)
      }
      this.memCache.set(key, result)
      this.#writeDisk(key, result)
      return result
    })().finally(() => {
      this.inflight.delete(key)
    })

    this.inflight.set(key, task)
    return task
  }

  async #fetchFromQq(title, artist, durationSec) {
    const q = encodeURIComponent(`${title} ${artist.split(/[\/,&]/)[0] || ''}`.trim())
    const hosts = ['shc.y.qq.com', 'c.y.qq.com']
    let mid = ''
    for (const host of hosts) {
      try {
        const res = await this.fetchImpl(`https://${host}/soso/fcgi-bin/search_for_qq_cp?format=json&p=1&n=8&w=${q}`, {
          headers: { Referer: 'https://y.qq.com/', 'User-Agent': 'Vesper/2.0' },
          signal: AbortSignal.timeout(4500),
        })
        if (!res.ok) continue
        const body = await res.json()
        const list = body?.data?.song?.list
        if (!Array.isArray(list) || !list.length) continue
        const best = list.find(s => !durationSec || !s.interval || Math.abs(s.interval - durationSec) <= 4) || list[0]
        if (best?.songmid) { mid = best.songmid; break }
      } catch {}
    }
    if (!mid) return null

    const lrcRes = await this.fetchImpl(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1`, {
      headers: { Referer: 'https://y.qq.com/', 'User-Agent': 'Vesper/2.0' },
      signal: AbortSignal.timeout(4500),
    })
    if (!lrcRes.ok) return null
    const lrcJson = await lrcRes.json()
    if (lrcJson?.code !== 0 || !lrcJson?.lyric) return null
    const lines = parseLrc(decodeHtmlEntities(lrcJson.lyric))
    if (!lines.length) return null
    return { synced: true, source: 'QQ 音乐', lines }
  }

  async #fetchFromLrclib(title, artist, durationSec, album) {
    const mainArtist = artist.split(/[\/,&]|feat\.?|ft\.?/i)[0].trim()
    const urls = []
    if (mainArtist && durationSec > 0) {
      urls.push(`https://lrclib.net/api/get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(mainArtist)}&duration=${Math.round(durationSec)}${album ? `&album_name=${encodeURIComponent(album)}` : ''}`)
    }
    urls.push(`https://lrclib.net/api/search?q=${encodeURIComponent(`${mainArtist} ${title}`.trim())}`)

    for (const url of urls) {
      try {
        const res = await this.fetchImpl(url, {
          headers: { 'User-Agent': 'Vesper/2.0 (+https://github.com/llamacrash/Jarvis_vesper)' },
          signal: AbortSignal.timeout(5000),
        })
        if (!res.ok) continue
        const data = await res.json()
        const rec = Array.isArray(data)
          ? (data.find(x => x?.syncedLyrics && (!durationSec || !x.duration || Math.abs(x.duration - durationSec) <= 3))
            || data.find(x => x?.syncedLyrics))
          : data
        if (rec?.syncedLyrics) {
          const lines = parseLrc(rec.syncedLyrics)
          if (lines.length) return { synced: true, source: 'LRCLIB', lines }
        }
      } catch {}
    }
    return null
  }

  #cacheFile(key) {
    if (!this.cacheDir) return null
    const hash = createHash('sha1').update(key).digest('hex').slice(0, 20)
    return resolve(this.cacheDir, `${hash}.json`)
  }

  #readDisk(key) {
    const file = this.#cacheFile(key)
    if (!file || !existsSync(file)) return undefined
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (!parsed.found) {
        return (Date.now() - (parsed.at || 0)) < 2 * 86400_000 ? null : undefined
      }
      return { synced: Boolean(parsed.synced), source: parsed.source || '', lines: parsed.lines || [] }
    } catch {
      return undefined
    }
  }

  #writeDisk(key, result) {
    const file = this.#cacheFile(key)
    if (!file) return
    try {
      mkdirSync(this.cacheDir, { recursive: true })
      writeFileSync(file, JSON.stringify({
        found: Boolean(result),
        synced: Boolean(result?.synced),
        source: result?.source || '',
        lines: result?.lines || [],
        at: Date.now(),
      }), 'utf8')
    } catch {}
  }
}
