/**
 * Vesper Island — Zero-Lag Native Sensor & Utility Hub
 * Combines:
 * 1. Resident Windows WinRT SMTC Media Bridge (title/artist/album art/play-pause/next/prev)
 * 2. Native Win32 Battery + Charging + Fullscreen Auto-Hide sensor (<0.1ms via persistent worker)
 * 3. In-memory Clipboard History (native Electron clipboard API, 0 subprocesses, secret-filtered)
 * 4. Persistent AI-Linked File Drop Shelf (drag-in, drag-out, open folder, one-click AI analysis)
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { basename, extname, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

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
    onUpdate = () => {},
    onToast = () => {},
  } = {}) {
    this.bridge = bridge
    this.clipboard = clipboard
    this.stateDir = stateDir
    this.shelfPath = stateDir ? resolve(stateDir, 'shelf.json') : null
    this.onUpdate = onUpdate
    this.onToast = onToast

    this.media = { active: false, playing: false, title: '', artist: '', source: '', position: 0, duration: 0, thumb: null }
    this.battery = null
    this.ramPct = 0
    this.fullscreen = false
    this.clipboardItems = []
    this.shelfItems = this.#loadShelf()

    this.lastClipText = ''
    this.lastCharging = null
    this.smtcProc = null
    this.smtcBuf = ''
    this.smtcDecoder = new StringDecoder('utf8')
    this.sysTimer = null
    this.clipTimer = null
    this.stopped = false
  }

  start() {
    this.stopped = false
    this.#startSmtc()
    this.#pollSystem()
    this.#pollClipboard(true)
    this.sysTimer = setInterval(() => void this.#pollSystem(), 2400)
    this.sysTimer.unref?.()
    this.clipTimer = setInterval(() => this.#pollClipboard(false), 900)
    this.clipTimer.unref?.()
  }

  stop() {
    this.stopped = true
    clearInterval(this.sysTimer)
    clearInterval(this.clipTimer)
    this.sysTimer = null
    this.clipTimer = null
    if (this.smtcProc) {
      try { this.smtcProc.kill() } catch {}
      this.smtcProc = null
    }
  }

  snapshot() {
    return {
      media: this.media,
      battery: this.battery,
      ramPct: this.ramPct,
      fullscreen: this.fullscreen,
      clipboard: this.clipboardItems,
      shelf: this.shelfItems,
    }
  }

  // --- 1. Resident Windows WinRT SMTC Media Bridge ---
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
        if (!this.stopped) {
          setTimeout(() => this.#startSmtc(), 6000).unref?.()
        }
      })
    } catch {}
  }

  #handleSmtcLine(line) {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.ready !== undefined) return
    this.media = {
      active: Boolean(msg.active),
      playing: Boolean(msg.playing),
      title: String(msg.title || ''),
      artist: String(msg.artist || ''),
      album: String(msg.album || ''),
      source: String(msg.source || ''),
      position: Number(msg.position) || 0,
      duration: Number(msg.duration) || 0,
      thumb: typeof msg.thumb === 'string' && msg.thumb.startsWith('data:image/') ? msg.thumb : null,
    }
    this.onUpdate(this.snapshot())
  }

  async mediaCommand(cmd) {
    const clean = ['play_pause', 'next', 'prev'].includes(cmd) ? cmd : 'play_pause'
    if (this.smtcProc && !this.smtcProc.killed && this.smtcProc.stdin?.writable) {
      try {
        this.smtcProc.stdin.write(`${JSON.stringify({ cmd: clean })}\n`)
        return { ok: true }
      } catch {}
    }
    return this.bridge?.mediaKey?.(clean)
  }

  // --- 2. Fast Native Win32 Battery + RAM + Fullscreen Detector ---
  async #pollSystem() {
    if (this.stopped) return
    const total = totalmem()
    const usedPct = total > 0 ? Math.round(((total - freemem()) / total) * 100) : 0
    const status = await this.bridge?.islandStatus?.().catch(() => null)
    const nextBattery = status?.battery || this.battery
    const nextFullscreen = Boolean(status?.fullscreen)

    // Detect charging state transition for live Dynamic Island charging toast!
    if (nextBattery && this.lastCharging !== null && nextBattery.charging !== this.lastCharging) {
      this.onToast({
        kind: nextBattery.charging ? 'charge' : 'battery',
        text: nextBattery.charging
          ? `已接入电源 · ${nextBattery.percent}%`
          : `切换至电池 · ${nextBattery.percent}%`,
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

  // --- 3. Native Electron Clipboard History (Zero Subprocess, Secret-Filtered) ---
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
    this.clipboardItems.unshift({
      id: randomUUID(),
      text: clipped,
      preview,
      ts: Date.now(),
    })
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
        if (Array.isArray(parsed)) {
          return parsed.filter(it => it?.path && existsSync(it.path)).slice(0, 12)
        }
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
    const existing = this.shelfItems.filter(it => existsSync(it.path))
    if (!existing.length) return ''
    const lines = existing.slice(0, 6).map((it, i) => `${i + 1}. ${it.name}（${it.ext} · ${it.sizeLabel}）路径: ${it.path}`)
    return `[灵动岛文件中转站当前暂存了以下文件，可直接用 run_python 读取分析或处理]\n${lines.join('\n')}`
  }
}
