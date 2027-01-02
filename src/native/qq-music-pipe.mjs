/**
 * Vesper Island — Native QQ Music Named Pipe Transport
 * Adapted from MoFeng2223/BrimDeck (src/BrimDeck/Native/QqMediaConnection.cs, Apache-2.0).
 *
 * Connects directly to QQ Music's official Windows named pipe:
 *   \\.\pipe\y.qq.com\QQMusicTransportServer
 * Receives real-time push events (zero polling CPU):
 *   - song     (title, singer, album, picurl 500x500 cover, songmid/songid)
 *   - status   (3=Playing, 4=Paused, 2=Stopped)
 *   - lyric    (real-time current lyric line + word-level karaoke timestamps!)
 *   - progress (exact playtime & duration in ms)
 * Sends instant commands: playorpause, next, prev, seek(ms).
 */

import { createConnection } from 'node:net'
import { StringDecoder } from 'node:string_decoder'

const QQ_PIPE = '\\\\.\\pipe\\y.qq.com\\QQMusicTransportServer'
const MAX_LINE_BYTES = 65_536

function safeCoverUrl(raw) {
  const s = String(raw || '').trim()
  if (!s || s.length > 2048) return null
  try {
    const u = new URL(s)
    if ((u.protocol === 'https:' || u.protocol === 'http:') && /(?:^|\.)gtimg\.cn$/i.test(u.hostname)) {
      return u.href
    }
  } catch {}
  return null
}

function parseKaraokeText(data) {
  if (typeof data?.text === 'string' && data.text.trim()) return data.text.trim()
  if (Array.isArray(data?.karaoke) && data.karaoke.length > 0) {
    const joined = data.karaoke.map(w => String(w?.text || '')).join('').trim()
    if (joined) return joined
  }
  return ''
}

function parseKaraokeWords(data) {
  if (!Array.isArray(data?.karaoke) || data.karaoke.length === 0) return []
  return data.karaoke
    .filter(w => typeof w?.text === 'string' && Number.isFinite(Number(w?.start)))
    .map(w => ({
      text: w.text,
      startMs: Number(w.start),
      durationMs: Math.max(0, Number(w.duration) || 0),
    }))
}

export class QqMusicPipeClient {
  constructor({ onChange = () => {} } = {}) {
    this.onChange = onChange
    this.socket = null
    this.ready = false
    this.stopped = false
    this.retryTimer = null
    this.buf = ''
    this.decoder = new StringDecoder('utf8')
    this.state = null
  }

  start() {
    this.stopped = false
    this.#connect()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.#cleanup(true)
  }

  getSnapshot() {
    if (!this.state || !this.state.title) return null
    const now = Date.now()
    let posMs = this.state.positionMs || 0
    if (this.state.playing && this.state.positionAt > 0) {
      posMs += now - this.state.positionAt
    }
    if (this.state.durationMs > 0) {
      posMs = Math.max(0, Math.min(this.state.durationMs, posMs))
    }
    return {
      active: Boolean(this.state.title) && this.state.status !== 'stopped',
      playing: Boolean(this.state.playing),
      title: this.state.title,
      artist: this.state.artist,
      album: this.state.album,
      source: 'QQ 音乐',
      songId: this.state.songId || '',
      position: Math.round(posMs / 1000),
      positionMs: Math.round(posMs),
      duration: Math.round((this.state.durationMs || 0) / 1000),
      durationMs: this.state.durationMs || 0,
      thumb: this.state.coverDataUrl || this.state.coverUrl || null,
      liveLyric: this.state.liveLyric || '',
      karaoke: this.state.karaoke || [],
      canSeek: (this.state.durationMs || 0) > 0,
    }
  }

  sendCommand(cmd, value = null) {
    if (!this.ready || !this.socket || this.socket.destroyed) return false
    const map = { play_pause: 'playorpause', next: 'next', prev: 'prev', seek: 'seek' }
    const qqCmd = map[cmd]
    if (!qqCmd) return false
    const payload = value !== null
      ? { cmd: qqCmd, params: { value: Math.max(0, Math.round(Number(value) || 0)) } }
      : { cmd: qqCmd, params: {} }
    try {
      this.socket.write(`${JSON.stringify(payload)}\n`)
      return true
    } catch {
      return false
    }
  }

  #connect() {
    if (this.stopped || this.socket) return
    const sock = createConnection(QQ_PIPE)
    this.socket = sock
    this.buf = ''
    this.ready = false

    sock.on('connect', () => {
      if (this.socket !== sock) return
      try {
        sock.write(`${JSON.stringify({ cmd: 'login', params: { appName: 'Vesper', appKey: 'Vesper' } })}\n`)
      } catch {}
    })

    sock.on('data', chunk => {
      if (this.socket !== sock) return
      this.buf += this.decoder.write(chunk)
      if (this.buf.length > MAX_LINE_BYTES * 2) this.buf = this.buf.slice(-MAX_LINE_BYTES)
      let idx = this.buf.indexOf('\n')
      while (idx >= 0) {
        const line = this.buf.slice(0, idx).trim()
        this.buf = this.buf.slice(idx + 1)
        if (line) this.#handleLine(line)
        idx = this.buf.indexOf('\n')
      }
    })

    sock.on('error', () => {
      this.#cleanup(false)
      this.#scheduleRetry()
    })

    sock.on('close', () => {
      this.#cleanup(false)
      this.#scheduleRetry()
    })
  }

  #cleanup(clearState) {
    this.ready = false
    if (this.socket) {
      try { this.socket.destroy() } catch {}
      this.socket = null
    }
    if (clearState || this.state) {
      const had = Boolean(this.state?.title)
      this.state = null
      if (had) this.onChange(null)
    }
  }

  #scheduleRetry() {
    if (this.stopped || this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.#connect()
    }, 4000)
    this.retryTimer.unref?.()
  }

  #handleLine(line) {
    let msg
    try { msg = JSON.parse(line) } catch { return }

    if (msg.reply === 'login') {
      if (msg.code === 0) this.ready = true
      return
    }
    if (!this.ready || !msg.data || typeof msg.data !== 'object') return

    const prev = this.state || {
      title: '',
      artist: '',
      album: '',
      songId: '',
      coverUrl: null,
      coverDataUrl: null,
      playing: false,
      status: 'unknown',
      positionMs: 0,
      durationMs: 0,
      positionAt: 0,
      liveLyric: '',
      karaoke: [],
    }
    const next = { ...prev }
    const data = msg.data

    switch (msg.notify) {
      case 'song': {
        const title = String(data.title || '').trim()
        const artist = String(data.singer || '').trim()
        const album = String(data.album || '').trim()
        const mid = String(data.songmid || data.mid || '').trim()
        const id = String(data.songid || data.id || '').trim()
        const songId = mid ? `qq:${mid}` : (id ? `qqid:${id}` : '')
        const coverUrl = safeCoverUrl(data.picurl)
        const changed = title !== prev.title || artist !== prev.artist || album !== prev.album
        next.title = title
        next.artist = artist
        next.album = album
        next.songId = songId || prev.songId
        if (changed) {
          next.positionMs = 0
          next.durationMs = 0
          next.positionAt = Date.now()
          next.liveLyric = ''
          next.karaoke = []
          next.coverUrl = coverUrl
          next.coverDataUrl = null
          if (coverUrl) void this.#fetchCoverDataUrl(coverUrl, title, artist)
        } else if (coverUrl && !prev.coverUrl) {
          next.coverUrl = coverUrl
          void this.#fetchCoverDataUrl(coverUrl, title, artist)
        }
        break
      }
      case 'status': {
        const val = Number(data.value)
        // QQ Music pipe status values (per BrimDeck QqMediaConnection.cs): 2=Stopped, 3=Playing, 4=Paused
        const now = Date.now()
        if (prev.playing && prev.positionAt > 0) {
          next.positionMs = Math.max(0, prev.positionMs + (now - prev.positionAt))
        }
        next.positionAt = now
        if (val === 3) { next.playing = true; next.status = 'playing' }
        else if (val === 4) { next.playing = false; next.status = 'paused' }
        else if (val === 2) { next.playing = false; next.status = 'stopped'; next.liveLyric = '' }
        break
      }
      case 'progress': {
        const dur = Number(data.duration)
        const played = Number(data.playtime)
        if (!Number.isFinite(dur) || !Number.isFinite(played) || dur < 0 || played < 0) return
        next.durationMs = dur
        next.positionMs = played
        next.positionAt = Date.now()
        break
      }
      case 'lyric': {
        const text = parseKaraokeText(data)
        const karaoke = parseKaraokeWords(data)
        if (!text && !karaoke.length) return
        next.liveLyric = text
        next.karaoke = karaoke
        break
      }
      default:
        return
    }

    if (!next.title) return
    this.state = next
    this.onChange(this.getSnapshot())
  }

  async #fetchCoverDataUrl(url, title, artist) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) return
      const mime = res.headers.get('content-type') || 'image/jpeg'
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > 600_000) return
      if (this.state && this.state.title === title && this.state.artist === artist) {
        this.state = { ...this.state, coverDataUrl: `data:${mime};base64,${buf.toString('base64')}` }
        this.onChange(this.getSnapshot())
      }
    } catch {}
  }
}
