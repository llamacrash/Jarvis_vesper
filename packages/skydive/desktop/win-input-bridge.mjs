import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { markCounts, updateMarks } from './pixel-marks.mjs'

const workerScript = fileURLToPath(new URL('../native/win-desktop-worker.py', import.meta.url))
const preload = fileURLToPath(new URL('./pixel-pointer-preload.cjs', import.meta.url))
const page = fileURLToPath(new URL('./pixel-pointer.html', import.meta.url))
const inkOps = new Set(['draw_screen', 'annotate_screen', 'explain_screen'])

function resolvePythonBin() {
  const candidates = [
    process.env.VESPER_PYTHON_BIN,
    process.env.PYTHON,
    'python',
    'py',
  ].filter(Boolean)
  return candidates[0] || 'python'
}

export function winNativeAvailable() {
  return process.platform === 'win32' && existsSync(workerScript)
}

/**
 * Persistent warm JSON-RPC client to win-desktop-worker.py.
 * Provides sub-5ms Win32 SendInput + active window + Windows UIA tree.
 */
export function createWinDesktopClient({ pythonBin = resolvePythonBin(), onExit } = {}) {
  let proc = null
  let readyPromise = null
  let closed = false
  let seq = 0
  const pending = new Map()

  function failPending(error) {
    for (const item of pending.values()) {
      clearTimeout(item.timer)
      item.reject(error)
    }
    pending.clear()
  }

  function ensureStarted() {
    if (closed) return Promise.reject(new Error('Windows desktop worker closed'))
    if (readyPromise) return readyPromise
    readyPromise = new Promise((resolve, reject) => {
      const args = pythonBin === 'py' ? ['-3', '-u', workerScript] : ['-u', workerScript]
      const child = spawn(pythonBin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      })
      proc = child
      let settled = false
      const startupTimer = setTimeout(() => {
        if (!settled) {
          settled = true
          reject(new Error('Windows desktop worker startup timeout'))
          child.kill()
        }
      }, 6000)

      createInterface({ input: child.stdout }).on('line', line => {
        if (!line.trim()) return
        let msg
        try { msg = JSON.parse(line) } catch { return }
        if (msg.ready) {
          if (!settled) {
            settled = true
            clearTimeout(startupTimer)
            resolve()
          }
          return
        }
        const entry = pending.get(msg.id)
        if (!entry) return
        pending.delete(msg.id)
        clearTimeout(entry.timer)
        if (msg.error) entry.reject(new Error(msg.error))
        else entry.resolve(msg.value)
      })

      child.on('error', error => {
        clearTimeout(startupTimer)
        if (!settled) { settled = true; reject(error) }
        failPending(error)
        readyPromise = null
        proc = null
      })

      child.on('exit', code => {
        clearTimeout(startupTimer)
        const error = new Error(`Windows desktop worker exited (${code ?? 'signal'})`)
        if (!settled) { settled = true; reject(error) }
        failPending(error)
        readyPromise = null
        proc = null
        onExit?.(code)
      })
    })
    return readyPromise
  }

  async function call(op, params = {}, timeoutMs = 4000) {
    await ensureStarted()
    if (!proc || !proc.stdin.writable) throw new Error('Windows desktop worker unavailable')
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`Windows worker timeout on ${op}`))
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      proc.stdin.write(`${JSON.stringify({ id, op, ...params })}\n`)
    })
  }

  function close() {
    if (closed) return
    closed = true
    if (proc && proc.stdin.writable) {
      try { proc.stdin.write(`${JSON.stringify({ id: ++seq, op: 'release' })}\n`) } catch {}
    }
    failPending(new Error('Windows desktop worker closed'))
    try { proc?.kill() } catch {}
    proc = null
    readyPromise = null
  }

  return { call, ensureStarted, close }
}

function integer(value, low, high) {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new Error('Invalid coordinate or input value')
  }
  return value
}

/**
 * Windows drop-in equivalent of createHostInput (macOS), plus:
 * - Skydive HUD visual effects (ambient border glow, AI cursor ripples, pre-action preview, handoff)
 * - Human physical mouse takeover detection
 * - Windows UIA tree & active window privacy/UAC awareness
 */
export function createWinHostInput({
  BrowserWindow,
  screen,
  ipcMain,
  onOverlayChange,
  onUserTakeover,
  owner = 'Vesper',
  client = createWinDesktopClient(),
}) {
  let closed = false
  let epoch = 0
  let seq = 0
  let work = Promise.resolve()
  let overlay = null
  let loading = null
  let rendering = null
  let expiry = null
  let marks = []
  let hudState = { mode: 'idle' }
  let lastAiPhysicalPoint = null

  function toPhysicalPoint(x, y, view) {
    const dipX = Math.floor(integer(x, 0, view.width - 1) * view.w / view.width)
    const dipY = Math.floor(integer(y, 0, view.height - 1) * view.h / view.height)
    const primary = screen.getPrimaryDisplay()
    const absDip = { x: primary.bounds.x + dipX, y: primary.bounds.y + dipY }
    const physical = typeof screen.dipToScreenPoint === 'function'
      ? screen.dipToScreenPoint(absDip)
      : {
          x: Math.round(absDip.x * (primary.scaleFactor || 1)),
          y: Math.round(absDip.y * (primary.scaleFactor || 1)),
        }
    return { dipX, dipY, physX: physical.x, physY: physical.y }
  }

  function replaceMarks(next, reason, requestId, source = 'system', durationSeconds = 0) {
    const before = markCounts(marks)
    const removed = marks.filter(mark => !next.includes(mark)).length
    marks = next
    const change = { reason, before, after: markCounts(marks), removed, durationSeconds, requestId, source }
    if (requestId || removed) onOverlayChange?.(change)
    return change
  }

  function hideIfIdle() {
    if (!marks.length && hudState.mode === 'idle') overlay?.hide()
  }

  function scheduleExpiry() {
    clearTimeout(expiry)
    const deadline = Math.min(...marks.map(mark => mark.expiresAt || Infinity))
    if (!Number.isFinite(deadline)) return
    expiry = setTimeout(() => {
      replaceMarks(marks.filter(mark => !mark.expiresAt || mark.expiresAt > Date.now()), 'expiry')
      overlay?.webContents.send('ink', { marks })
      hideIfIdle()
      scheduleExpiry()
    }, Math.max(0, deadline - Date.now()))
  }

  function clearMarks(reason, id, source) {
    clearTimeout(expiry)
    const overlayChange = replaceMarks([], reason, id, source)
    overlay?.webContents.send('ink', { marks })
    hideIfIdle()
    return { rendered: true, ...overlayChange.after, overlayChange }
  }

  function displayChanged() {
    release()
    clearMarks('display_changed')
    overlay?.setBounds(screen.getPrimaryDisplay().bounds)
  }

  function rendered(event, id, count, boxes, callouts) {
    if (event.sender !== overlay?.webContents || !rendering || id !== rendering.id) return
    rendering.resolve({ rendered: true, count, boxes, callouts, strokes: count - boxes })
  }

  function disposeOverlay(reason) {
    const window = overlay
    if (!window) return
    overlay = null
    screen.off('display-metrics-changed', displayChanged)
    ipcMain.off('ink-rendered', rendered)
    clearTimeout(expiry)
    rendering?.reject(new Error('Overlay closed'))
    loading?.reject(new Error('Overlay closed'))
    replaceMarks([], reason)
    if (!window.isDestroyed()) window.destroy()
  }

  async function ensureOverlay() {
    if (overlay) return
    const window = overlay = new BrowserWindow({
      ...screen.getPrimaryDisplay().bounds,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      hasShadow: false,
      skipTaskbar: true,
      resizable: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        preload,
      },
    })
    const pending = loading = Promise.withResolvers()
    const timer = setTimeout(() => pending.reject(new Error('Overlay load timeout')), 3000)
    const lost = () => {
      if (window !== overlay) return
      disposeOverlay('overlay_closed')
      release()
    }
    try {
      window.once('closed', lost)
      window.webContents.once('render-process-gone', lost)
      window.setIgnoreMouseEvents(true, { forward: false })
      window.setAlwaysOnTop(true, 'screen-saver')
      window.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
      window.loadFile(page).then(pending.resolve, pending.reject)
      await pending.promise
      if (window !== overlay) throw new Error('Overlay closed')
      screen.on('display-metrics-changed', displayChanged)
      ipcMain.on('ink-rendered', rendered)
    } catch (error) {
      loading = null
      disposeOverlay('load_failed')
      throw error
    } finally {
      clearTimeout(timer)
      loading = null
    }
  }

  async function setHud(nextHud = {}) {
    if (closed) return
    hudState = { ...hudState, ...nextHud }
    if (hudState.mode !== 'idle') {
      await ensureOverlay().catch(() => {})
      if (overlay && !overlay.isDestroyed()) {
        if (!overlay.isVisible()) overlay.showInactive()
        overlay.webContents.send('hud', hudState)
      }
    } else if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('hud', hudState)
      hideIfIdle()
    }
  }

  async function draw(action, view, source, id) {
    await ensureOverlay()
    const next = updateMarks(marks, action, view)
    const expiresAt = next.seconds ? Date.now() + next.seconds * 1000 : 0
    for (const mark of next.marks) {
      if (!marks.includes(mark)) mark.expiresAt = expiresAt
    }
    const reason = action.action === 'show' ? 'replace' : action.action === 'clear' ? 'explicit_clear' : 'add'
    const overlayChange = replaceMarks(next.marks, reason, id, source, next.seconds)
    scheduleExpiry()
    if (!overlay.isVisible()) overlay.showInactive()
    const pending = rendering = { ...Promise.withResolvers(), id }
    const timer = setTimeout(() => pending.reject(new Error('Overlay render timeout')), 2000)
    try {
      overlay.webContents.send('ink', { id, marks })
      hideIfIdle()
      return { ...await pending.promise, overlayChange }
    } finally {
      clearTimeout(timer)
      rendering = null
    }
  }

  async function checkHumanTakeover() {
    if (!lastAiPhysicalPoint) return
    const cur = await client.call('cursor').catch(() => null)
    if (!cur) return
    const dist = Math.hypot(cur.x - lastAiPhysicalPoint.x, cur.y - lastAiPhysicalPoint.y)
    if (dist > 140) {
      lastAiPhysicalPoint = null
      onUserTakeover?.({ distance: Math.round(dist), cursor: cur })
      const err = new Error('检测到你正在移动鼠标，Vesper 已自动暂停并交还控制权。')
      err.code = 'user_takeover'
      throw err
    }
  }

  async function executeSingleAction(action, view, valid) {
    if (!valid()) throw new Error('Computer mode ended')
    if (action.op === 'release') {
      lastAiPhysicalPoint = null
      await client.call('release')
      return
    }
    if (action.op === 'hud') {
      await setHud(action.hud || { mode: 'idle' })
      return { ok: true }
    }
    if (action.op === 'preview_handoff') {
      await setHud({
        mode: 'preview',
        title: action.title || '后台处理中',
        detail: action.detail || '',
        rect: action.rect || null,
      })
      const ms = Math.max(0, Math.min(1800, Number(action.durationMs ?? 850)))
      if (ms > 0) await delay(ms)
      await setHud({ mode: 'handoff', title: action.title || '' })
      await delay(220)
      await setHud({ mode: 'idle' })
      return { ok: true, handedOff: true }
    }
    if (action.op === 'uia_tree') {
      return client.call('uia_tree', {
        maxElements: action.maxElements ?? 50,
        budgetMs: action.budgetMs ?? 120,
      })
    }
    if (action.op === 'active_window') {
      return client.call('active_window')
    }
    if (action.op === 'list_windows') {
      return client.call('list_windows', { limit: action.limit ?? 24 })
    }
    if (action.op === 'focus_window') {
      return client.call('focus_window', { query: action.query || '', hwnd: action.hwnd || 0 })
    }
    if (action.op === 'clipboard_read') {
      return client.call('clipboard_read')
    }
    if (action.op === 'clipboard_write') {
      return client.call('clipboard_write', { text: String(action.text || '') })
    }
    if (action.op === 'volume_control') {
      return client.call('volume_control', { action: action.action || 'mute', steps: action.steps ?? 4 })
    }
    if (action.op === 'open_app') {
      return client.call('open_app', { app: action.app }, 5000)
    }
    if (action.op === 'open_url') {
      return client.call('open_url', { url: action.url }, 5000)
    }
    if (action.op === 'batch' && Array.isArray(action.actions)) {
      const results = []
      for (const sub of action.actions.slice(0, 8)) {
        if (!valid()) throw new Error('Computer mode ended')
        results.push(await executeSingleAction(sub, view, valid))
        await delay(18)
      }
      return { ok: true, count: results.length }
    }

    // Check active window UAC & privacy before sending physical input
    const winInfo = await client.call('active_window').catch(() => null)
    if (winInfo?.isSensitive) {
      const err = new Error(`当前窗口「${winInfo.title || winInfo.processName}」属于隐私/支付受保护窗口，已禁止自动操作，请由你亲自处理。`)
      err.code = 'sensitive_window_blocked'
      throw err
    }
    if (winInfo?.isElevated) {
      const err = new Error(`当前窗口「${winInfo.title || winInfo.processName}」以管理员权限运行，普通权限无法注入键鼠，请你手动处理或切换窗口。`)
      err.code = 'uac_elevated_blocked'
      throw err
    }

    await checkHumanTakeover()

    const button = integer(['left', 'right', 'middle'].indexOf(action.button ?? 'left'), 0, 2)
    switch (action.op) {
      case 'uia_click': {
        const res = await client.call('uia_click', { id: action.id, name: action.name }, 4000)
        if (Number.isFinite(res?.cx) && Number.isFinite(res?.cy)) {
          const sf = screen.getPrimaryDisplay().scaleFactor || 1
          await setHud({ mode: 'acting', cursor: { x: Math.round(res.cx / sf), y: Math.round(res.cy / sf), kind: 'click' } })
          lastAiPhysicalPoint = { x: res.cx, y: res.cy }
          setTimeout(() => { if (hudState.mode === 'acting') void setHud({ mode: 'idle' }) }, 340)
        }
        return res
      }
      case 'uia_set_text': {
        const res = await client.call('uia_set_text', {
          id: action.id,
          name: action.name,
          text: String(action.text || ''),
          submit: action.submit === true,
        }, 4500)
        if (Number.isFinite(res?.cx) && Number.isFinite(res?.cy)) {
          lastAiPhysicalPoint = { x: res.cx, y: res.cy }
        }
        return res
      }
      case 'move': {
        const pt = toPhysicalPoint(action.x, action.y, view)
        await client.call('move', { x: pt.physX, y: pt.physY })
        lastAiPhysicalPoint = { x: pt.physX, y: pt.physY }
        return
      }
      case 'click': {
        const pt = toPhysicalPoint(action.x, action.y, view)
        const count = integer(action.count ?? 1, 1, 3)
        await setHud({
          mode: 'acting',
          cursor: { x: pt.dipX, y: pt.dipY, kind: 'click' },
        })
        await client.call('click', { x: pt.physX, y: pt.physY, button, count })
        lastAiPhysicalPoint = { x: pt.physX, y: pt.physY }
        setTimeout(() => {
          if (hudState.mode === 'acting') void setHud({ mode: 'idle' })
        }, 340)
        return
      }
      case 'drag': {
        const start = toPhysicalPoint(action.x, action.y, view)
        const end = toPhysicalPoint(action.to_x, action.to_y, view)
        await client.call('mouse_down', { x: start.physX, y: start.physY, button })
        try {
          for (let i = 1; i <= 10; i++) {
            await delay(10)
            if (!valid()) throw new Error('Computer mode ended')
            const mx = Math.round(start.physX + (end.physX - start.physX) * i / 10)
            const my = Math.round(start.physY + (end.physY - start.physY) * i / 10)
            await client.call('move', { x: mx, y: my })
            lastAiPhysicalPoint = { x: mx, y: my }
          }
        } finally {
          await client.call('mouse_up', { x: end.physX, y: end.physY, button }).catch(() => {})
        }
        return
      }
      case 'scroll': {
        const params = {
          dx: integer(action.dx ?? 0, -5000, 5000),
          dy: integer(action.dy ?? 0, -5000, 5000),
        }
        if (action.x != null && action.y != null) {
          const pt = toPhysicalPoint(action.x, action.y, view)
          params.x = pt.physX
          params.y = pt.physY
          lastAiPhysicalPoint = { x: pt.physX, y: pt.physY }
        }
        await client.call('scroll', params)
        return
      }
      case 'text': {
        if (typeof action.text !== 'string' || action.text.length > 4000) {
          throw new Error('Expected up to 4000 characters')
        }
        await client.call('text', { text: action.text })
        return
      }
      case 'hold':
        await client.call('key_down', { key: action.key })
        return
      case 'press':
        await client.call('press', { key: action.key })
        return
      case 'hotkey': {
        const keys = typeof action.keys === 'string' ? action.keys.split('+') : action.keys
        if (!Array.isArray(keys) || !keys.length || keys.length > 6) {
          throw new Error('Expected 1–6 keys')
        }
        await client.call('hotkey', { keys })
        return
      }
      default:
        throw new Error(`Unknown desktop action: ${action.op}`)
    }
  }

  function execute(action, view, source = 'model', id = ++seq) {
    const generation = epoch
    const valid = () => !closed && epoch === generation
    const result = work.then(async () => {
      if (!valid()) throw new Error('Session changed')
      if (action.op === 'clear_annotations') return clearMarks('explicit_clear', id, source)
      if (['hud', 'preview_handoff', 'uia_tree', 'active_window', 'open_app', 'open_url',
        'list_windows', 'focus_window', 'clipboard_read', 'clipboard_write', 'volume_control'].includes(action.op)) {
        return executeSingleAction(action, view, valid)
      }
      if (inkOps.has(action.op)) {
        const display = screen.getPrimaryDisplay()
        if (!view || display.id !== view.display || display.size.width !== view.w || display.size.height !== view.h) {
          throw new Error('Display changed')
        }
        return draw(action, view, source, id)
      }
      const display = screen.getPrimaryDisplay()
      if (!view || display.id !== view.display || display.size.width !== view.w || display.size.height !== view.h) {
        throw new Error('Display changed')
      }
      return executeSingleAction(action, view, valid)
    })
    work = result.catch(() => {})
    return result
  }

  function release() {
    epoch++
    lastAiPhysicalPoint = null
    rendering?.reject(new Error('Session changed'))
    void client.call('release').catch(() => {})
    void setHud({ mode: 'idle' }).catch(() => {})
  }

  return {
    owner,
    execute,
    release,
    setHud,
    activeWindow: () => client.call('active_window'),
    uiaTree: options => client.call('uia_tree', options),
    async permission() {
      // Windows desktop session has direct input & capture capability without macOS TCC prompts.
      await client.ensureStarted()
      return 'granted'
    },
    close(reason = 'host_closed') {
      if (closed) return
      closed = true
      try {
        release()
      } finally {
        disposeOverlay(reason)
        client.close()
      }
    },
  }
}
