/**
 * Vesper Island — Zero-Lag All-in-One Native Sensor & Utility Hub
 * Integrates proven MIT / Apache-2.0 Windows Dynamic Island capabilities:
 * 1. QQ Music Native Named Pipe (BrimDeck Apache-2.0) + Windows WinRT SMTC Media Bridge
 * 2. Multi-Source Time-Synced Lyrics Engine (Atoll MIT + BrimDeck Apache-2.0)
 * 3. Live Weather + Rain/Umbrella Proactive Care (BrimDeck Apache-2.0 + PixelPerch MIT)
 * 4. Persistent Sticky Memos & Timed Reminders (AI voice-writable!)
 * 5. Win32 Battery/Charging/Fullscreen Auto-Hide + Secret-Filtered Clipboard + AI File Shelf
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { basename, extname, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { QqMusicPipeClient } from './qq-music-pipe.mjs'
import { lyricIndexAt, LyricsService } from './lyrics-service.mjs'
import { WeatherAndMemoService } from './weather-memo.mjs'

const SMTC_SCRIPT = fileURLToPath(new URL('./win-smtc-worker.ps1', import.meta.url))
const SECRET_RE = /(?:^sk-[a-zA-Z0-9._-]{16,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{20,})/i

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'])
const CODE_EXTS = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'cpp', 'c', 'h', 'cs', 'json', 'yaml', 'yml', 'toml', 'html', 'css', 'sql', 'sh', 'ps1'])
const DOC_EXTS = new Set(['md', 'txt', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'rtf'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg'])

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

function classifyFile(filePath, isDir = false) {
  if (isDir) return 'folder'
  const ext = extname(filePath).replace(/^\./, '').toLowerCase()
  if (ext === 'pdf') return 'pdf'
  if (IMAGE_EXTS.has(ext)) return 'image'
  if (CODE_EXTS.has(ext)) return 'code'
  if (DOC_EXTS.has(ext)) return 'doc'
  if (AUDIO_EXTS.has(ext)) return 'audio'
  return 'file'
}

export class IslandSensorHub {
  constructor({
    bridge,
    clipboard = null,
    stateDir,
    getCity = () => '',
    onUpdate = () => {},
    onToast = () => {},
  } = {}) {
    this.bridge = bridge
    this.clipboard = clipboard
    this.stateDir = stateDir
    this.shelfPath = stateDir ? resolve(stateDir, 'shelf.json') : null
    this.onUpdate = onUpdate
    this.onToast = onToast

    this.smtcMedia = null
    this.qqMedia = null
    this.media = {
      active: false, playing: false, title: '', artist: '', album: '', source: '',
      position: 0, positionMs: 0, duration: 0, durationMs: 0, thumb: null,
      canSeek: false, currentLyric: '', prevLyric: '', nextLyric: '', karaoke: [],
    }
    this.currentLyricsTrackKey = ''
    this.currentLyricsDoc = null
    this.lastRenderedLyricKey = ''

    this.battery = null
    this.ramPct = 0
    this.fullscreen = false
    this.clipboardItems = []
    this.shelfItems = this.#loadShelf()

    this.qqClient = new QqMusicPipeClient({
      onChange: snap => {
        this.qqMedia = snap
        this.#reconcileMedia(true)
      },
    })
    this.lyricsService = new LyricsService({
      cacheDir: stateDir ? resolve(stateDir, 'lyrics-cache') : null,
    })
    this.weatherMemo = new WeatherAndMemoService({
      stateDir,
      getCity,
      onChange: () => this.onUpdate(this.snapshot()),
      onReminderDue: memo => {
        this.onToast({ kind: 'memo', text: `提醒：${memo.text}` })
        this.onUpdate(this.snapshot())
      },
    })

    this.lastClipText = ''
    this.lastCharging = null
    this.smtcProc = null
    this.smtcBuf = ''
    this.smtcDecoder = new StringDecoder('utf8')
    this.sysTimer = null
    this.clipTimer = null
    this.lyricTickTimer = null
    this.stopped = false
  }

  start() {
    this.stopped = false
    this.qqClient.start()
    this.#startSmtc()
    this.weatherMemo.start()
    this.#pollSystem()
    this.#pollClipboard(true)
    this.sysTimer = setInterval(() => void this.#pollSystem(), 2400)
    this.sysTimer.unref?.()
    this.clipTimer = setInterval(() => this.#pollClipboard(false), 900)
    this.clipTimer.unref?.()
    // Ultra-light 300ms lyric timeline tick ONLY active while music is playing
    this.lyricTickTimer = setInterval(() => this.#tickMediaLyrics(), 300)
    this.lyricTickTimer.unref?.()
  }

  stop() {
    this.stopped = true
    clearInterval(this.sysTimer)
    clearInterval(this.clipTimer)
    clearInterval(this.lyricTickTimer)
    this.sysTimer = null
    this.clipTimer = null
    this.lyricTickTimer = null
    this.qqClient.stop()
    this.weatherMemo.stop()
    if (this.smtcProc) {
      try { this.smtcProc.kill() } catch {}
      this.smtcProc = null
    }
  }

  snapshot() {
    const wm = this.weatherMemo.snapshot()
    return {
      media: this.media,
      weather: wm.weather,
      memos: wm.memos,
      battery: this.battery,
      ramPct: this.ramPct,
      fullscreen: this.fullscreen,
      clipboard: this.clipboardItems,
      shelf: this.shelfItems,
    }
  }

  // --- 1. Unified Media Reconciliation (QQ Music Pipe Priority + Windows SMTC + Synced LRC!) ---
  #pickBestMediaRaw() {
    const qq = this.qqClient.getSnapshot()
    const smtc = this.smtcMedia
    if (qq?.active && qq.playing) return { kind: 'qq', data: qq }
    if (smtc?.active && smtc.playing) return { kind: 'smtc', data: smtc }
    if (qq?.active) return { kind: 'qq', data: qq }
    if (smtc?.active) return { kind: 'smtc', data: smtc }
    return null
  }

  #reconcileMedia(forceEmit = false) {
    const picked = this.#pickBestMediaRaw()
    if (!picked) {
      const wasActive = this.media.active
      this.media = {
        active: false, playing: false, title: '', artist: '', album: '', source: '',
        position: 0, positionMs: 0, duration: 0, durationMs: 0, thumb: null,
        canSeek: false, currentLyric: '', prevLyric: '', nextLyric: '', karaoke: [],
      }
      this.currentLyricsTrackKey = ''
      this.currentLyricsDoc = null
      if (wasActive || forceEmit) this.onUpdate(this.snapshot())
      return
    }

    const d = picked.data
    const trackKey = `${d.source}|${d.title}|${d.artist}`
    if (trackKey !== this.currentLyricsTrackKey) {
      this.currentLyricsTrackKey = trackKey
      this.currentLyricsDoc = null
      void this.#loadLyricsForTrack(trackKey, d)
    }

    const posSec = (d.positionMs || (d.position || 0) * 1000) / 1000
    let currentLyric = d.liveLyric || ''
    let prevLyric = ''
    let nextLyric = ''

    if (this.currentLyricsDoc?.lines?.length) {
      const idx = lyricIndexAt(this.currentLyricsDoc.lines, posSec + 0.15)
      if (idx >= 0) {
        if (!currentLyric) currentLyric = this.currentLyricsDoc.lines[idx].text
        prevLyric = idx > 0 ? this.currentLyricsDoc.lines[idx - 1].text : ''
        nextLyric = idx + 1 < this.currentLyricsDoc.lines.length ? this.currentLyricsDoc.lines[idx + 1].text : ''
      } else if (this.currentLyricsDoc.lines.length > 0) {
        nextLyric = this.currentLyricsDoc.lines[0].text
      }
    }

    const nextMedia = {
      active: true,
      playing: Boolean(d.playing),
      title: d.title || '',
      artist: d.artist || '',
      album: d.album || '',
      source: d.source || '媒体',
      position: Math.round(posSec),
      positionMs: Math.round(posSec * 1000),
      duration: Math.round((d.durationMs || (d.duration || 0) * 1000) / 1000),
      durationMs: Math.round(d.durationMs || (d.duration || 0) * 1000),
      thumb: d.thumb || null,
      canSeek: Boolean(d.canSeek),
      currentLyric,
      prevLyric,
      nextLyric,
      karaoke: d.karaoke || [],
    }

    const renderKey = `${nextMedia.playing}|${nextMedia.title}|${nextMedia.position}|${nextMedia.currentLyric}|${nextMedia.nextLyric}|${Boolean(nextMedia.thumb)}`
    this.media = nextMedia
    if (forceEmit || renderKey !== this.lastRenderedLyricKey) {
      this.lastRenderedLyricKey = renderKey
      this.onUpdate(this.snapshot())
    }
  }

  async #loadLyricsForTrack(trackKey, track) {
    const doc = await this.lyricsService.getLyrics({
      title: track.title,
      artist: track.artist,
      durationSec: track.duration || Math.round((track.durationMs || 0) / 1000),
      album: track.album || '',
    }).catch(() => null)
    if (this.currentLyricsTrackKey === trackKey && doc) {
      this.currentLyricsDoc = doc
      this.#reconcileMedia(true)
    }
  }

  #tickMediaLyrics() {
    if (this.stopped || !this.media.active || !this.media.playing) return
    this.#reconcileMedia(false)
  }

  // --- Resident Windows WinRT SMTC Media Bridge ---
  #startSmtc() {
    if (process.platform !== 'win32' || this.smtcProc || this.stopped) return
    try {
      const child = spawn('powershell.exe', [
        '-NoProfile', '-NoLogo', '-NonInteractive',
        '-ExecutionPolicy', 'Bypass',
        '-File', SMTC_SCRIPT,
      ], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      })
      this.smtcProc = child
      this.smtcBuf = ''
      child.stdout.on('data', chunk => {
        this.smtcBuf += this.smtcDecoder.write(chunk)
        let idx = this.smtcBuf.indexOf('\n')
        while (idx >= 0) {
          const line = this.smtcBuf.slice(0, idx).trim()
          this.smtcBuf = this.smtcBuf.slice(idx + 1)
          if (line) this.#handleSmtcLine(line)
          idx = this.smtcBuf.indexOf('\n')
        }
      })
      child.on('exit', () => {
        if (this.smtcProc === child) this.smtcProc = null
        if (!this.stopped) setTimeout(() => this.#startSmtc(), 6000).unref?.()
      })
    } catch {}
  }

  #handleSmtcLine(line) {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.ready !== undefined) return
    this.smtcMedia = msg.active ? {
      active: true,
      playing: Boolean(msg.playing),
      title: String(msg.title || ''),
      artist: String(msg.artist || ''),
      album: String(msg.album || ''),
      source: String(msg.source || '媒体'),
      position: Number(msg.position) || 0,
      positionMs: (Number(msg.position) || 0) * 1000,
      duration: Number(msg.duration) || 0,
      durationMs: (Number(msg.duration) || 0) * 1000,
      thumb: typeof msg.thumb === 'string' && msg.thumb.startsWith('data:image/') ? msg.thumb : null,
      canSeek: false,
      liveLyric: '',
      karaoke: [],
    } : null
    this.#reconcileMedia(true)
  }

  async mediaCommand(cmd, value = null) {
    const clean = ['play_pause', 'next', 'prev', 'seek'].includes(cmd) ? cmd : 'play_pause'
    // Route to QQ Music named pipe first when QQ Music is active!
    if (this.qqClient.getSnapshot()?.active && this.qqClient.sendCommand(clean, value)) {
      return { ok: true, via: 'qq_pipe' }
    }
    if (clean !== 'seek' && this.smtcProc && !this.smtcProc.killed && this.smtcProc.stdin?.writable) {
      try {
        this.smtcProc.stdin.write(`${JSON.stringify({ cmd: clean })}\n`)
        return { ok: true, via: 'smtc' }
      } catch {}
    }
    if (clean !== 'seek') return this.bridge?.mediaKey?.(clean)
    return { ok: false }
  }

  // --- Weather & Memo Delegations ---
  refreshWeather(city = '') { return this.weatherMemo.refreshWeather(city) }
  addMemo(opts) {
    const item = this.weatherMemo.addMemo(opts)
    if (item) this.onToast({ kind: 'memo', text: item.remindAt ? `已设提醒 ${item.remindAt} · ${item.text}` : `已置顶备忘：${item.text}` })
    return item
  }
  toggleMemoDone(id) { return this.weatherMemo.toggleMemoDone(id) }
  pinMemo(id) { return this.weatherMemo.pinMemo(id) }
  removeMemo(id) { return this.weatherMemo.removeMemo(id) }

  // --- 2. Fast Native Win32 Battery + RAM + Fullscreen Detector ---
  async #pollSystem() {
    if (this.stopped) return
    const total = totalmem()
    const usedPct = total > 0 ? Math.round(((total - freemem()) / total) * 100) : 0
    const status = await this.bridge?.islandStatus?.().catch(() => null)
    const nextBattery = status?.battery || this.battery
    const nextFullscreen = Boolean(status?.fullscreen)

    if (nextBattery && this.lastCharging !== null && nextBattery.charging !== this.lastCharging) {
      this.onToast({
        kind: nextBattery.charging ? 'charge' : 'battery',
        text: nextBattery.charging ? `已接入电源 · ${nextBattery.percent}%` : `切换至电池 · ${nextBattery.percent}%`,
      })
    }
    if (nextBattery) this.lastCharging = nextBattery.charging

    const changed = usedPct !== this.ramPct
      || nextFullscreen !== this.fullscreen
      || JSON.stringify(nextBattery) !== JSON.stringify(this.battery)

    this.ramPct = usedPct
    this.battery = nextBattery
    this.fullscreen = nextFullscreen
    if (changed) this.onUpdate(this.snapshot())
  }

  // --- 3. Native Electron Clipboard History ---
  #pollClipboard(initial = false) {
    if (!this.clipboard || this.stopped) return
    let text = ''
    try { text = String(this.clipboard.readText() || '').trim() } catch { return }
    if (!text || text === this.lastClipText) return
    this.lastClipText = text
    if (text.length < 2 || SECRET_RE.test(text)) return
    const clipped = text.slice(0, 1200)
    const preview = clipped.replace(/\s+/g, ' ').slice(0, 88)
    const existingIdx = this.clipboardItems.findIndex(it => it.text === clipped)
    if (existingIdx >= 0) this.clipboardItems.splice(existingIdx, 1)
    this.clipboardItems.unshift({ id: randomUUID(), text: clipped, preview, ts: Date.now() })
    if (this.clipboardItems.length > 8) this.clipboardItems.length = 8
    if (!initial) this.onUpdate(this.snapshot())
  }

  copyClipItem(id) {
    const item = this.clipboardItems.find(it => it.id === id)
    if (!item || !this.clipboard) return false
    this.lastClipText = item.text
    this.clipboard.writeText(item.text)
    this.onToast({ kind: 'info', text: '已复制到剪贴板' })
    return true
  }

  clearClipboard() {
    this.clipboardItems = []
    this.onUpdate(this.snapshot())
  }

  // --- 4. Persistent AI-Linked File Drop Shelf ---
  #loadShelf() {
    try {
      if (this.shelfPath && existsSync(this.shelfPath)) {
        const parsed = JSON.parse(readFileSync(this.shelfPath, 'utf8'))
        if (Array.isArray(parsed)) return parsed.filter(it => it?.path && existsSync(it.path)).slice(0, 12)
      }
    } catch {}
    return []
  }

  #saveShelf() {
    if (!this.shelfPath) return
    try {
      mkdirSync(this.stateDir, { recursive: true })
      writeFileSync(this.shelfPath, JSON.stringify(this.shelfItems), 'utf8')
    } catch {}
  }

  addShelfFiles(paths = []) {
    let added = 0
    for (const raw of paths) {
      const p = String(raw || '').trim()
      if (!p || !existsSync(p)) continue
      const existingIdx = this.shelfItems.findIndex(it => it.path.toLowerCase() === p.toLowerCase())
      if (existingIdx >= 0) this.shelfItems.splice(existingIdx, 1)
      let size = 0
      let isDir = false
      try {
        const st = statSync(p)
        isDir = st.isDirectory()
        size = isDir ? 0 : st.size
      } catch {}
      const kind = classifyFile(p, isDir)
      this.shelfItems.unshift({
        id: randomUUID(),
        name: basename(p),
        path: p,
        kind,
        ext: extname(p).replace(/^\./, '').toUpperCase() || (isDir ? 'DIR' : 'FILE'),
        sizeLabel: isDir ? '文件夹' : formatBytes(size),
        addedAt: Date.now(),
      })
      added += 1
    }
    if (this.shelfItems.length > 12) this.shelfItems.length = 12
    if (added > 0) {
      this.#saveShelf()
      this.onUpdate(this.snapshot())
      this.onToast({ kind: 'shelf', text: `已暂存 ${added} 个文件到灵动岛` })
    }
    return this.shelfItems
  }

  removeShelfFile(id) {
    const before = this.shelfItems.length
    this.shelfItems = this.shelfItems.filter(it => it.id !== id)
    if (this.shelfItems.length !== before) {
      this.#saveShelf()
      this.onUpdate(this.snapshot())
    }
    return this.shelfItems
  }

  clearShelf() {
    this.shelfItems = []
    this.#saveShelf()
    this.onUpdate(this.snapshot())
  }

  getShelfSummaryForAI() {
    const sections = []
    const existing = this.shelfItems.filter(it => existsSync(it.path))
    if (existing.length) {
      const lines = existing.slice(0, 6).map((it, i) => `${i + 1}. ${it.name}（${it.ext} · ${it.sizeLabel}）路径: ${it.path}`)
      sections.push(`[灵动岛文件中转站当前暂存了以下文件，可直接用 run_python 读取分析或处理]\n${lines.join('\n')}`)
    }
    if (this.weatherMemo.weather) {
      const w = this.weatherMemo.weather
      sections.push(`[当前实时天气] ${w.city}：${w.condition} ${w.tempC}°C（${w.lowC}°~${w.highC}°），提示：${w.detail}`)
    }
    const activeMemos = this.weatherMemo.memos.filter(m => !m.done).slice(0, 5)
    if (activeMemos.length) {
      sections.push(`[灵动岛当前待办备忘]\n${activeMemos.map(m => `- ${m.remindAt ? `[${m.remindAt}] ` : ''}${m.text}${m.pinned ? '（已置顶）' : ''}`).join('\n')}`)
    }
    return sections.join('\n\n')
  }
}
