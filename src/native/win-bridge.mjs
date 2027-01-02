/**
 * Vesper 2.0 Windows Native Execution Bridge
 * Talks to persistent src/native/win-desktop-worker.py over JSON-RPC stdin/stdout
 * for Win32 SendInput, DPI V2, UIA control trees, foreground window focus, and app/URL launch,
 * plus fast native OS utilities (Windows Battery + RAM + top processes, file search, Python sandbox).
 */

import { execFile, spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { cpus, freemem, homedir, totalmem } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const WORKER_SCRIPT = fileURLToPath(new URL('./win-desktop-worker.py', import.meta.url))

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

export class WinNativeBridge {
  constructor({ pythonBin = process.env.VESPER_PYTHON_BIN || 'python', onOverlayEvent = () => {} } = {}) {
    this.pythonBin = pythonBin
    this.onOverlayEvent = onOverlayEvent
    this.proc = null
    this.seq = 0
    this.pending = new Map()
    this.buffer = ''
    this.decoder = new StringDecoder('utf8')
  }

  ensureWorker() {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return this.proc
    const child = spawn(this.pythonBin, ['-X', 'utf8', '-u', WORKER_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.proc = child
    this.buffer = ''
    child.stdout.on('data', chunk => {
      this.buffer += this.decoder.write(chunk)
      let idx = this.buffer.indexOf('\n')
      while (idx >= 0) {
        const line = this.buffer.slice(0, idx).trim()
        this.buffer = this.buffer.slice(idx + 1)
        if (line) this.#handleLine(line)
        idx = this.buffer.indexOf('\n')
      }
    })
    child.on('exit', () => {
      for (const [, waiter] of this.pending) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error('Windows desktop worker exited'))
      }
      this.pending.clear()
      if (this.proc === child) this.proc = null
    })
    return child
  }

  #handleLine(line) {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.ready === true && msg.id === undefined) return
    const waiter = this.pending.get(msg.id)
    if (!waiter) return
    this.pending.delete(msg.id)
    clearTimeout(waiter.timer)
    if (msg.error) {
      waiter.reject(new Error(String(msg.error || 'Windows worker error')))
    } else {
      waiter.resolve(msg.value !== undefined ? msg.value : msg)
    }
  }

  callWorker(op, params = {}, timeoutMs = 10_000) {
    const child = this.ensureWorker()
    const id = ++this.seq
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Windows worker timeout on ${op}`))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolvePromise, reject, timer })
      try {
        child.stdin.write(`${JSON.stringify({ id, op, ...params })}\n`)
      } catch (err) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(err)
      }
    })
  }

  async activeWindow() {
    return this.callWorker('active_window').catch(() => null)
  }

  async listWindows() {
    const res = await this.callWorker('list_windows')
    return res?.windows || []
  }

  async focusWindow(query) {
    return this.callWorker('focus_window', { query: String(query || '').trim() })
  }

  async openApp(app) {
    return this.callWorker('open_app', { app: String(app || '').trim() })
  }

  async openUrl(url) {
    return this.callWorker('open_url', { url: String(url || '').trim() })
  }

  async uiaTree({ maxElements = 36, budgetMs = 110 } = {}) {
    return this.callWorker('uia_tree', { maxElements, budgetMs }).catch(() => null)
  }

  async uiaClick({ id, name } = {}) {
    const res = await this.callWorker('uia_click', {
      ...(id != null ? { targetId: id } : {}),
      ...(name ? { name } : {}),
    })
    if (res?.cx != null && res?.cy != null) {
      this.onOverlayEvent({ kind: 'click', physX: res.cx, physY: res.cy, label: res.name || name || '点击' })
    }
    return res
  }

  async uiaSetText({ id, name, text, submit = false } = {}) {
    const res = await this.callWorker('uia_set_text', {
      ...(id != null ? { targetId: id } : {}),
      ...(name ? { name } : {}),
      text: String(text ?? ''),
      submit: Boolean(submit),
    })
    if (res?.cx != null && res?.cy != null) {
      this.onOverlayEvent({ kind: 'type', physX: res.cx, physY: res.cy, label: `输入「${String(text).slice(0, 12)}」` })
    }
    return res
  }

  async click(physX, physY, { button = 'left', count = 1, label = '' } = {}) {
    const btn = button === 'right' ? 1 : button === 'middle' ? 2 : 0
    this.onOverlayEvent({ kind: 'click', physX, physY, label: label || '点击' })
    return this.callWorker('click', { x: Math.round(physX), y: Math.round(physY), button: btn, count })
  }

  async move(physX, physY, { label = '' } = {}) {
    this.onOverlayEvent({ kind: 'move', physX, physY, label })
    return this.callWorker('move', { x: Math.round(physX), y: Math.round(physY) })
  }

  async drag(physX, physY, toPhysX, toPhysY, { button = 'left', label = '' } = {}) {
    const btn = button === 'right' ? 1 : button === 'middle' ? 2 : 0
    this.onOverlayEvent({ kind: 'click', physX: toPhysX, physY: toPhysY, label: label || '拖动' })
    await this.callWorker('move', { x: Math.round(physX), y: Math.round(physY) })
    await this.callWorker('mouse_down', { x: Math.round(physX), y: Math.round(physY), button: btn })
    try {
      for (let i = 1; i <= 8; i += 1) {
        const ix = Math.round(physX + ((toPhysX - physX) * i) / 8)
        const iy = Math.round(physY + ((toPhysY - physY) * i) / 8)
        await this.callWorker('move', { x: ix, y: iy })
        await new Promise(r => setTimeout(r, 12))
      }
    } finally {
      await this.callWorker('mouse_up', { x: Math.round(toPhysX), y: Math.round(toPhysY), button: btn })
    }
    return { ok: true }
  }

  async releaseInputs() {
    return this.callWorker('release').catch(() => {})
  }

  async scroll(dx = 0, dy = -300, { x, y, label = '' } = {}) {
    if (typeof x === 'number' && typeof y === 'number') {
      await this.move(x, y, { label: label || '滚动' })
    }
    return this.callWorker('scroll', { dx: Math.round(dx), dy: Math.round(dy) })
  }

  async typeText(text, { submit = false, label = '' } = {}) {
    this.onOverlayEvent({ kind: 'type', label: label || `输入「${String(text).slice(0, 12)}」` })
    const res = await this.callWorker('text', { text: String(text ?? '') })
    if (submit) {
      await this.callWorker('press', { key: 'enter' })
    }
    return res
  }

  async pressKey(key) {
    return this.callWorker('press', { key: String(key || '').trim() })
  }

  async hotkey(keys) {
    const list = Array.isArray(keys) ? keys : String(keys || '').split('+').map(k => k.trim()).filter(Boolean)
    return this.callWorker('hotkey', { keys: list })
  }

  async clipboardRead() {
    return this.callWorker('clipboard_read')
  }

  async clipboardWrite(text) {
    return this.callWorker('clipboard_write', { text: String(text ?? '') })
  }

  async volumeControl(action = 'mute', steps = 4) {
    return this.callWorker('volume_control', { action, steps })
  }

  async islandStatus() {
    return this.callWorker('island_status', {}, 2500).catch(() => ({ battery: null, fullscreen: false }))
  }

  async mediaKey(action = 'play_pause') {
    return this.callWorker('media_key', { action }, 2500).catch(() => ({ ok: false }))
  }

  async systemInfo() {
    const total = totalmem()
    const free = freemem()
    const usedPct = Math.round(((total - free) / total) * 100)
    const cpuCount = cpus().length
    let topProcs = []
    let battery = null
    if (process.platform === 'win32') {
      try {
        const { stdout } = await execFileAsync('powershell.exe', [
          '-NoProfile', '-Command',
          '$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus; $p = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 ProcessName, @{N="MB";E={[math]::Round($_.WorkingSet64/1MB)}}; @{battery=$b; procs=@($p)} | ConvertTo-Json -Compress -Depth 3',
        ], { timeout: 4500, windowsHide: true })
        const parsed = JSON.parse(stdout.trim() || '{}')
        if (Array.isArray(parsed.procs)) topProcs = parsed.procs
        if (parsed.battery && parsed.battery.EstimatedChargeRemaining != null) {
          const pct = Number(parsed.battery.EstimatedChargeRemaining)
          const code = Number(parsed.battery.BatteryStatus)
          const charging = [2, 6, 7, 8, 9].includes(code)
          const statusLabel = code === 3 ? '已充满' : charging ? '正在充电' : '使用电池中'
          battery = { percent: pct, charging, statusLabel }
        }
      } catch {}
    }
    return {
      battery,
      cpuCount,
      totalMem: formatBytes(total),
      freeMem: formatBytes(free),
      usedPct,
      topProcs,
    }
  }

  searchFiles({ query = '', extension = '' } = {}) {
    const q = String(query || '').trim().toLowerCase()
    const extFilter = String(extension || '').trim().toLowerCase().replace(/^\./, '')
    const roots = [
      resolve(homedir(), 'Desktop'),
      resolve(homedir(), 'Documents'),
      resolve(homedir(), 'Downloads'),
    ].filter(dir => existsSync(dir))
    const matches = []
    const scan = (dir, depth = 0) => {
      if (depth > 3 || matches.length >= 25) return
      let entries
      try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (matches.length >= 25) break
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          scan(full, depth + 1)
        } else {
          const lower = entry.name.toLowerCase()
          const ext = extname(lower).replace(/^\./, '')
          if ((!q || lower.includes(q)) && (!extFilter || ext === extFilter)) {
            let size = 0
            let mtimeMs = 0
            try {
              const st = statSync(full)
              size = st.size
              mtimeMs = st.mtimeMs
            } catch {}
            matches.push({ name: entry.name, path: full, size: formatBytes(size), mtimeMs })
          }
        }
      }
    }
    for (const root of roots) scan(root, 0)
    matches.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return { count: matches.length, files: matches.slice(0, 8) }
  }

  async runPython(code, { timeoutMs = 12_000, signal } = {}) {
    const { stdout, stderr } = await execFileAsync(this.pythonBin, ['-X', 'utf8', '-c', String(code || '')], {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      signal,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        VESPER_DESKTOP_DIR: resolve(homedir(), 'Desktop'),
      },
    })
    return {
      ok: true,
      stdout: String(stdout || '').trim().slice(0, 4000),
      stderr: String(stderr || '').trim().slice(0, 1000),
    }
  }

  async webSearch(query) {
    const q = String(query || '').trim()
    if (!q) return { ok: false, results: [] }
    const url = `https://cn.bing.com/search?q=${encodeURIComponent(q)}&ensearch=0`
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    })
    const html = await res.text()
    const results = []
    const itemRe = /<li class="b_algo"[\s\S]*?<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>([\s\S]*?)<\/li>/gi
    let m
    while ((m = itemRe.exec(html)) && results.length < 6) {
      const strip = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
      const href = m[1]
      const title = strip(m[2])
      const snippet = strip(m[3]).slice(0, 220)
      if (href.startsWith('http') && title) results.push({ title, url: href, snippet })
    }
    return { ok: true, query: q, results }
  }

  close() {
    if (this.proc) {
      try { this.proc.kill() } catch {}
      this.proc = null
    }
  }
}
