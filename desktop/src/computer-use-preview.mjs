import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { StringDecoder } from 'node:string_decoder'

const actions = {
  get_app_state: ['正在查看窗口', '已查看窗口'],
  click: ['正在点击', '已点击'],
  drag: ['正在拖动', '已拖动'],
  scroll: ['正在滚动', '已滚动'],
  type_text: ['正在输入', '已输入'],
  press_key: ['正在按键', '已按键'],
  set_value: ['正在填写', '已填写'],
  perform_secondary_action: ['正在操作控件', '已操作控件'],
}
const permissionLabels = {
  accessibility: '需要辅助功能权限',
  screenRecording: '需要屏幕录制权限',
}
const channels = {
  activity: 'vesper:computer-use-activity',
  load: 'vesper:computer-use-load',
  set: 'vesper:computer-use-set-preview',
  skinColor: 'vesper:computer-use-skin-color',
  frame: 'vesper:computer-use-preview-frame',
  ready: 'vesper:computer-use-preview-ready',
  close: 'vesper:computer-use-preview-close',
  capture: 'vesper:computer-use-preview-capture',
  captured: 'vesper:computer-use-preview-captured',
  missionAction: 'vesper:vesper-mission-action',
  toggleSubtitleOnly: 'vesper:toggle-subtitle-only',
  stopAll: 'vesper:stop-all-actions',
}

const COMPACT_DOCK_SIZE = Object.freeze({ width: 260, height: 78 })
const EXPANDED_DOCK_SIZE = Object.freeze({ width: 260, height: 212 })
const SUBTITLE_AUTO_HIDE_MS = 7_500

const isWindowId = id => Number.isInteger(id) && id > 0 && id <= 0xffffffff
const isFrameData = data => typeof data === 'string'
  && data.length <= 1_300_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(data)

export function previewWindowSource(sources, windowId) {
  if (!isWindowId(windowId)) return null
  const id = `window:${windowId}:0`
  return sources.some(source => source.id === id) ? id : null
}

export class ComputerUsePreview {
  constructor({ BrowserWindow, desktopCapturer, ipcMain, systemPreferences,
    getOrb, getSkin, onAppearanceChange, onMissionAction, onToggleSubtitleOnly, onStopAll,
    subtitleDockEnabled = false, subtitleOnly = false,
    canDock, reserveDock, translate, logger }) {
    Object.assign(this, { BrowserWindow, desktopCapturer, systemPreferences,
      getOrb, getSkin, onAppearanceChange, onMissionAction, onToggleSubtitleOnly, onStopAll,
      canDock, reserveDock, translate, logger })
    this.subtitleDockEnabled = Boolean(subtitleDockEnabled)
    this.subtitleOnly = Boolean(subtitleOnly)
    this.connections = new Set()
    this.captures = new Map()
    this.captureSequence = 0
    this.previewRequested = true
    this.missions = []
    this.lastReservedSize = null
    this.subtitle = {
      userLine: '',
      assistantLine: '',
      assistantDraft: '',
      turnId: '',
      voiceState: 'idle',
      connectionState: '',
      error: '',
      visible: false,
    }
    this.pixel = {
      streaming: false,
      image: null,
      cursor: null,
      cursorSeq: 0,
      label: '',
      phase: 'idle',
      telemetry: '',
      windowTitle: '',
      startedAt: 0,
    }
    ipcMain.handle(channels.load, event => (
      event.sender === this.getOrb()?.webContents ? this.activity() : null
    ))
    ipcMain.on(channels.set, (event, visible) => {
      if (event.sender !== this.getOrb()?.webContents || !this.current) return
      this.previewRequested = visible === true
      this.refresh()
    })
    ipcMain.on(channels.skinColor, (event, skin, color) => {
      if (event.sender !== this.getOrb()?.webContents || skin !== this.getSkin()) return
      if (color !== null && (typeof color !== 'string' || !/^#[a-f\d]{6}$/i.test(color))) return
      this.skinColor = { skin, color }
      this.onAppearanceChange?.(this.appearance())
      this.renderFrame()
    })
    ipcMain.on(channels.ready, event => {
      const capture = this.captureFor(event.sender)
      if (capture) this.sendCapture(capture)
      if (event.sender !== this.window?.webContents) return
      this.previewReady = true
      this.renderFrame()
    })
    ipcMain.on(channels.captured, (event, id, sourceId, data) => {
      const capture = this.captureFor(event.sender)
      if (!capture || id !== capture.id || sourceId !== capture.sourceId) return
      capture.finish(isFrameData(data) ? data : null)
    })
    ipcMain.on(channels.close, event => {
      if (event.sender !== this.window?.webContents) return
      this.previewRequested = false
      this.refresh()
    })
    ipcMain.on(channels.missionAction, (event, payload) => {
      if (event.sender !== this.window?.webContents || !payload) return
      this.onMissionAction?.(payload)
    })
    ipcMain.on(channels.toggleSubtitleOnly, event => {
      if (event.sender !== this.window?.webContents) return
      this.onToggleSubtitleOnly?.()
    })
    ipcMain.on(channels.stopAll, event => {
      if (event.sender !== this.window?.webContents) return
      this.onStopAll?.()
    })
  }

  setSubtitleOnly(enabled) {
    this.subtitleOnly = Boolean(enabled)
    this.renderFrame()
  }

  showDock() {
    this.previewRequested = true
    this.subtitle.visible = true
    this.scheduleSubtitleHide(SUBTITLE_AUTO_HIDE_MS)
    this.refresh()
  }

  scheduleSubtitleHide(delayMs = SUBTITLE_AUTO_HIDE_MS) {
    clearTimeout(this.subtitleIdleTimer)
    this.subtitleIdleTimer = setTimeout(() => {
      if (this.isExpanded()) return
      if (['listening', 'processing', 'speaking'].includes(this.subtitle.voiceState)) return
      this.subtitle.visible = false
      this.refresh()
    }, delayMs)
    this.subtitleIdleTimer.unref?.()
  }

  updateSubtitle(event) {
    if (!event || typeof event !== 'object') return
    if (event.kind === 'subtitle_only') {
      this.subtitleOnly = Boolean(event.enabled)
      this.renderFrame()
      return
    }
    if (event.kind === 'transcript_delta') {
      const text = String(event.content || '')
      if (!text) return
      this.subtitle.error = ''
      if (event.role === 'user') {
        this.subtitle.userLine = event.replace
          ? text.trim()
          : `${this.subtitle.userLine}${text}`.slice(-240)
      } else {
        const turnId = String(event.turnId || '')
        if (turnId && turnId !== this.subtitle.turnId) {
          this.subtitle.turnId = turnId
          this.subtitle.assistantDraft = ''
        }
        this.subtitle.assistantDraft = `${this.subtitle.assistantDraft}${text}`.slice(-600)
        this.subtitle.assistantLine = this.subtitle.assistantDraft
      }
      if (this.subtitleDockEnabled) {
        this.previewRequested = true
        this.subtitle.visible = true
        this.scheduleSubtitleHide(SUBTITLE_AUTO_HIDE_MS)
      }
      this.refresh()
      return
    }
    if (event.kind === 'transcript_final') {
      const text = String(event.content || '').trim()
      if (!text) return
      this.subtitle.error = ''
      if (event.role === 'user') {
        this.subtitle.userLine = text.slice(-240)
      } else {
        this.subtitle.assistantLine = text.slice(-600)
        this.subtitle.assistantDraft = ''
      }
      if (this.subtitleDockEnabled) {
        this.previewRequested = true
        this.subtitle.visible = true
        this.scheduleSubtitleHide(SUBTITLE_AUTO_HIDE_MS)
      }
      this.refresh()
      return
    }
    if (event.kind === 'voice_state') {
      this.subtitle.voiceState = String(event.state || 'idle')
      if (this.subtitle.voiceState === 'listening' || this.subtitle.voiceState === 'processing') {
        this.subtitle.error = ''
        if (this.subtitleDockEnabled) {
          this.previewRequested = true
          this.subtitle.visible = true
          clearTimeout(this.subtitleIdleTimer)
        }
      } else if (this.subtitle.voiceState === 'idle' && this.subtitle.visible) {
        this.scheduleSubtitleHide(SUBTITLE_AUTO_HIDE_MS)
      }
      this.refresh()
      return
    }
    if (event.kind === 'connection') {
      this.subtitle.connectionState = String(event.state || '')
      if (event.state === 'unavailable' && event.message) {
        this.subtitle.error = String(event.message)
        this.subtitle.visible = true
      } else if (event.state === 'ready' || event.state === 'connected') {
        this.subtitle.error = ''
      }
      this.refresh()
      return
    }
    if (event.kind === 'error' && event.message) {
      this.subtitle.error = String(event.message)
      if (this.subtitleDockEnabled) {
        this.previewRequested = true
        this.subtitle.visible = true
        this.scheduleSubtitleHide(SUBTITLE_AUTO_HIDE_MS)
      }
      this.refresh()
    }
  }

  receivePixelPreview(event) {
    if (!event || typeof event !== 'object') return
    if (event.type === 'start') {
      clearTimeout(this.pixelIdleTimer)
      this.pixel.streaming = true
      this.pixel.phase = 'observing'
      this.pixel.label = String(event.label || '正在查看屏幕')
      this.pixel.startedAt = Date.now()
      this.pixel.telemetry = 'LIVE'
      this.previewRequested = true
      this.refresh()
      return
    }
    if (event.type === 'live_frame') {
      clearTimeout(this.pixelIdleTimer)
      if (typeof event.image === 'string' && event.image.startsWith('data:image/')) {
        this.pixel.image = event.image
      }
      if (typeof event.windowTitle === 'string' && event.windowTitle) {
        this.pixel.windowTitle = event.windowTitle.slice(0, 120)
      }
      if (typeof event.nx === 'number' && typeof event.ny === 'number') {
        const recentAction = this.pixel.cursor && (Date.now() - (this.pixel.cursor.at || 0)) < 700
        if (!recentAction) {
          this.pixel.cursor = {
            nx: event.nx,
            ny: event.ny,
            kind: 'move',
            label: this.pixel.cursor?.label || '',
            seq: this.pixel.cursorSeq,
            at: 0,
          }
        }
      }
      if (this.pixel.streaming && this.pixel.startedAt) {
        this.pixel.telemetry = `${((Date.now() - this.pixel.startedAt) / 1000).toFixed(1)}s`
      } else {
        this.schedulePixelCollapse(8_000)
      }
      this.previewRequested = true
      this.refresh()
      return
    }
    if (event.type === 'action') {
      clearTimeout(this.pixelIdleTimer)
      this.pixel.phase = String(event.phase || 'acting')
      this.pixel.label = String(event.label || event.op || '正在操作')
      if (typeof event.nx === 'number' && typeof event.ny === 'number') {
        this.pixel.cursor = {
          nx: event.nx,
          ny: event.ny,
          kind: event.phase || 'click',
          label: String(event.label || '').slice(0, 18),
          seq: ++this.pixel.cursorSeq,
          at: Date.now(),
        }
      }
      if (!this.pixel.streaming) {
        this.schedulePixelCollapse(8_000)
      }
      this.previewRequested = true
      this.refresh()
      return
    }
    if (event.type === 'stop') {
      this.pixel.streaming = false
      this.pixel.phase = 'completed'
      this.pixel.label = '操作已完成'
      if (this.pixel.startedAt) {
        this.pixel.telemetry = `${((Date.now() - this.pixel.startedAt) / 1000).toFixed(1)}s`
        this.pixel.startedAt = 0
      }
      this.schedulePixelCollapse(4_500)
      this.refresh()
    }
  }

  schedulePixelCollapse(delayMs = 4_500) {
    clearTimeout(this.pixelIdleTimer)
    this.pixelIdleTimer = setTimeout(() => {
      if (this.pixel.streaming) return
      this.pixel.image = null
      this.pixel.cursor = null
      this.pixel.label = ''
      this.pixel.phase = 'idle'
      this.pixel.telemetry = ''
      if (this.subtitle.visible) this.scheduleSubtitleHide(SUBTITLE_AUTO_HIDE_MS)
      this.refresh()
    }, delayMs)
    this.pixelIdleTimer.unref?.()
  }

  isExpanded() {
    return Boolean(this.current || this.missions?.length || this.pixel.streaming || this.pixel.image)
  }

  desiredDockSize() {
    if (!this.subtitleDockEnabled) return null
    return this.isExpanded() ? EXPANDED_DOCK_SIZE : COMPACT_DOCK_SIZE
  }

  updateMissions(missions = []) {
    this.missions = Array.isArray(missions) ? missions : []
    const activeCount = this.missions.filter(m => m.status === 'running' || m.status === 'preview').length
    if (activeCount > 0) this.previewRequested = true
    clearTimeout(this.missionIdleTimer)
    if (!activeCount && this.missions.length) {
      this.missionIdleTimer = setTimeout(() => {
        this.missions = []
        this.refresh()
      }, 25_000)
    }
    this.refresh()
  }

  appearance() {
    const skin = this.getSkin()
    return { skin, skinColor: this.skinColor?.skin === skin ? this.skinColor.color : null }
  }

  async start() {
    if (this.socketPath) return this.socketPath
    this.starting ||= this.startSocket().finally(() => { this.starting = null })
    return this.starting
  }

  async startSocket() {
    // A short path fits sockaddr_un even when Darwin's per-user TMPDIR is long.
    const directory = process.platform === 'win32' ? null : await mkdtemp('/tmp/qwa-cua-')
    const path = directory ? join(directory, 'events.sock') : `\\\\.\\pipe\\qwa-cua-${randomUUID()}`
    const server = createServer(socket => this.connect(socket))
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(path, resolve)
      })
      this.directory = directory
      this.server = server
      this.socketPath = path
      server.on('error', error => this.logger.warn('computer_use.preview_socket_failed', { error }))
      return path
    } catch (error) {
      if (directory) await rm(directory, { recursive: true, force: true })
      throw error
    }
  }

  connect(socket) {
    this.connections.add(socket)
    const decoder = new StringDecoder()
    let buffer = ''
    socket.on('data', chunk => {
      buffer += decoder.write(chunk)
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line.length <= 1_350_000) {
          try { this.receive(socket, JSON.parse(line)) } catch { /* malformed event */ }
        }
        newline = buffer.indexOf('\n')
      }
      if (buffer.length > 1_350_000) socket.destroy()
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      this.connections.delete(socket)
      if (this.current?.socket === socket) this.clearActivity()
    })
  }

  receive(socket, event) {
    if (event && Object.hasOwn(event, 'captureWindowId')) {
      void this.captureFrame(event.captureWindowId).then(data => {
        if (socket.writable) socket.end(`${JSON.stringify({ data })}\n`)
      })
      return
    }
    if (!event || !Object.hasOwn(actions, event.action) || typeof event.app !== 'string'
      || !Number.isSafeInteger(event.id) || !['running', 'completed', 'failed'].includes(event.phase)) return
    if (event.phase === 'running') {
      const reuse = this.current?.socket === socket && this.current.app === event.app
      this.current = {
        socket, id: event.id, action: event.action, app: event.app.slice(0, 150), phase: event.phase,
        image: reuse ? this.current.image : null,
        windowId: reuse ? this.current.windowId : null,
        windowTitle: reuse ? this.current.windowTitle : '',
        appName: reuse ? this.current.appName : '',
      }
    } else {
      if (this.current?.socket !== socket || this.current.id !== event.id) return
      this.current.phase = event.phase
      this.current.missingPermission = Object.hasOwn(permissionLabels, event.missingPermission)
        ? event.missingPermission : null
      if (event.phase === 'completed') {
        const frame = event.image
        this.current.image = frame && ['image/png', 'image/jpeg'].includes(frame.mimeType)
          && isFrameData(frame.data)
          ? `data:${frame.mimeType};base64,${frame.data}`
          : null
        this.current.windowTitle = typeof event.windowTitle === 'string' ? event.windowTitle.slice(0, 250) : ''
        this.current.appName = typeof event.appName === 'string' ? event.appName.slice(0, 150) : ''
        this.current.windowId = isWindowId(event.windowId) ? event.windowId : null
      }
    }
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.clearActivity(), event.phase === 'running' ? 120_000 : 30_000)
    this.refresh()
  }

  activity() {
    if (this.current) {
      const { app, appName, windowTitle, action, phase, missingPermission } = this.current
      const status = phase === 'failed'
        ? permissionLabels[missingPermission] || '桌面操作失败'
        : actions[action][phase === 'completed' ? 1 : 0]
      return {
        app: appName || app, windowTitle, phase, label: this.translate(status),
        previewOpen: Boolean(this.window),
      }
    }
    if (this.pixel.streaming || this.pixel.image) {
      return {
        app: 'Skydive',
        windowTitle: this.pixel.windowTitle || '',
        phase: this.pixel.phase || 'observing',
        label: this.pixel.label || 'Skydive 桌面操控中',
        previewOpen: Boolean(this.window),
      }
    }
    if (this.missions?.length) {
      const active = this.missions.filter(m => m.status === 'running' || m.status === 'preview')
      const latest = active.at(-1) || this.missions.at(-1)
      return {
        app: 'Vesper',
        windowTitle: latest?.title || '',
        phase: active.length ? 'running' : (latest?.status === 'failed' ? 'failed' : 'completed'),
        label: active.length ? `Vesper 并行中 (${active.length})` : (latest?.step || 'Vesper 任务完成'),
        previewOpen: Boolean(this.window),
      }
    }
    return null
  }

  dockStatus() {
    const act = this.activity()
    if (act) return { label: act.label, phase: act.phase }
    if (this.subtitle.error) return { label: '服务提示', phase: 'failed' }
    if (this.subtitle.voiceState === 'listening') return { label: '正在聆听…', phase: 'listening' }
    if (this.subtitle.voiceState === 'processing') return { label: '正在思考…', phase: 'processing' }
    if (this.subtitle.voiceState === 'speaking') {
      return { label: this.subtitleOnly ? '实时字幕' : '正在回复…', phase: 'completed' }
    }
    return {
      label: 'Vesper 就绪',
      phase: 'idle',
    }
  }

  hasSubtitleContent() {
    return Boolean(this.subtitleDockEnabled && this.subtitle.visible)
  }

  refresh() {
    const hasContent = Boolean(
      this.hasSubtitleContent() || this.current || this.missions?.length || this.pixel.streaming || this.pixel.image,
    )
    if (this.previewRequested && hasContent && this.canDock()) {
      const desiredSize = this.desiredDockSize()
      if (!this.window) {
        const bounds = desiredSize ? this.reserveDock(true, desiredSize) : this.reserveDock(true)
        if (bounds) {
          this.lastReservedSize = desiredSize
          this.openWindow(bounds)
        }
      } else if (
        desiredSize
        && (this.lastReservedSize?.width !== desiredSize.width || this.lastReservedSize?.height !== desiredSize.height)
      ) {
        this.lastReservedSize = desiredSize
        const bounds = this.reserveDock(true, desiredSize)
        if (bounds) this.reposition(bounds)
      }
      this.renderFrame()
    } else {
      this.lastReservedSize = null
      this.closeWindow()
    }
    const orb = this.getOrb()
    if (orb && !orb.isDestroyed()) orb.webContents.send(channels.activity, this.activity())
  }

  openWindow(bounds) {
    const window = this.createWindow({
      ...bounds,
      parent: this.getOrb(), alwaysOnTop: true,
      transparent: true, backgroundColor: '#00000000', title: this.translate('桌面操作预览'),
      skipTaskbar: true, resizable: false, fullscreenable: false, maximizable: false, minimizable: false,
    })
    this.window = window
    this.previewReady = false
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    window.once('ready-to-show', () => {
      if (this.window === window) window.showInactive()
    })
    window.once('closed', () => {
      if (this.window !== window) return
      this.previewRequested = false
      this.refresh()
    })
    void this.loadWindow(window)
      .catch(error => {
        if (this.window !== window) return
        this.logger.warn('computer_use.preview_window_failed', { error })
        this.previewRequested = false
        this.refresh()
      })
  }

  createWindow(options) {
    const window = new this.BrowserWindow({
      ...options,
      show: false, frame: false,
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, partition: 'qwa-computer-use-preview',
        preload: fileURLToPath(new URL('./computer-use-preview-preload.cjs', import.meta.url)),
      },
    })
    const { session } = window.webContents
    const canCapture = sender => (
      Boolean(this.captureFor(sender)?.sourceId)
      || (sender === this.window?.webContents && Boolean(this.source?.id))
    )
    // Older Electron reports display requests as media with no camera or microphone type.
    session.setPermissionCheckHandler((sender, permission, _origin, details) => canCapture(sender) && (
      permission === 'display-capture' || (permission === 'media' && details?.mediaType === 'unknown')
    ))
    session.setPermissionRequestHandler((sender, permission, callback, details) => callback(
      canCapture(sender) && (
        (permission === 'display-capture' && !details?.mediaTypes?.includes('audio'))
        || (permission === 'media' && details?.mediaTypes?.length === 0)
      ),
    ))
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    return window
  }

  loadWindow(window) {
    return window.loadFile(fileURLToPath(new URL('./computer-use-preview.html', import.meta.url)))
  }

  async findSource(windowId) {
    if (!isWindowId(windowId)) return null
    if (process.platform === 'darwin' && this.systemPreferences.getMediaAccessStatus('screen') !== 'granted') return null
    const sources = await this.desktopCapturer.getSources({
      types: ['window'], thumbnailSize: { width: 0, height: 0 },
    })
    return previewWindowSource(sources, windowId)
  }

  captureFrame(windowId) {
    if (!isWindowId(windowId)) return Promise.resolve(null)
    const pending = this.captures.get(windowId)
    if (pending) return pending.result
    if (this.captures.size >= 4) return Promise.resolve(null)
    const capture = { id: ++this.captureSequence }
    capture.result = new Promise(resolve => {
      capture.finish = data => {
        if (this.captures.get(windowId) !== capture) return
        clearTimeout(timer)
        this.captures.delete(windowId)
        if (data && capture.window === this.window) {
          this.source = { key: windowId, id: capture.sourceId }
        }
        capture.window?.removeListener('closed', capture.cancel)
        if (capture.hidden && capture.window && !capture.window.isDestroyed()) capture.window.destroy()
        resolve(data)
      }
      const timer = setTimeout(() => capture.finish(null), 4_000)
    })
    this.captures.set(windowId, capture)
    void this.findSource(windowId).then(sourceId => {
      if (this.captures.get(windowId) !== capture) return
      if (!sourceId) return capture.finish(null)
      capture.sourceId = sourceId
      const docked = this.window && !this.captureFor(this.window.webContents)
      capture.hidden = !docked
      capture.window = docked ? this.window : this.createWindow({ width: 320, height: 240, skipTaskbar: true })
      capture.cancel = () => capture.finish(null)
      capture.window.once('closed', capture.cancel)
      if (capture.hidden) void this.loadWindow(capture.window).catch(() => capture.finish(null))
      else if (this.previewReady) this.sendCapture(capture)
    }).catch(() => capture.finish(null))
    return capture.result
  }

  captureFor(sender) {
    if (!sender) return null
    for (const capture of this.captures.values()) {
      if (capture.window?.webContents === sender) return capture
    }
    return null
  }

  sendCapture(capture) {
    capture.window.webContents.send(channels.capture, { id: capture.id, sourceId: capture.sourceId })
  }

  renderFrame() {
    const window = this.window
    const current = this.current
    const missions = this.missions || []
    const expanded = this.isExpanded()
    if (!this.previewReady || !window || (!this.hasSubtitleContent() && !expanded)) return
    const key = current?.windowId ?? null
    if (key && this.source?.key !== key) {
      const source = { key, id: null }
      this.source = source
      void this.findSource(key).then(id => {
        if (!id || this.source !== source || this.window !== window) return
        source.id = id
        this.renderFrame()
      }).catch(() => { /* the latest captured frame is still available */ })
    }
    const { label, phase } = this.dockStatus()
    const missionPreview = [...missions].reverse().find(m => m.previewImage)?.previewImage || null
    const effectiveImage = current?.image || this.pixel.image || missionPreview
    const snapshotLabel = effectiveImage ? '最近画面'
      : current?.windowId && process.platform === 'darwin' && this.systemPreferences.getMediaAccessStatus('screen') !== 'granted'
        ? '需要屏幕录制权限' : '等待窗口画面'
    const running = Boolean(
      this.pixel.streaming
      || current?.phase === 'running'
      || missions.some(m => m.status === 'running' || m.status === 'preview'),
    )
    window.webContents.send(channels.frame, {
      label, phase, ...this.appearance(),
      expanded,
      streaming: this.pixel.streaming,
      running,
      telemetry: this.pixel.telemetry || '',
      cursor: this.pixel.cursor,
      subtitleOnly: this.subtitleOnly,
      userLine: this.subtitle.userLine,
      assistantLine: this.subtitle.error || this.subtitle.assistantLine,
      image: effectiveImage,
      missions,
      sourceId: this.captureFor(window.webContents)?.sourceId ?? this.source?.id ?? null,
      closeLabel: this.translate('关闭桌面预览'),
      liveLabel: this.translate('实时窗口'),
      snapshotLabel: this.translate(snapshotLabel),
    })
  }

  closeWindow() {
    const window = this.window
    this.window = null
    this.previewReady = false
    this.source = null
    if (window && !window.isDestroyed()) {
      const capture = this.captureFor(window.webContents)
      if (capture) {
        capture.hidden = true
        window.hide()
      } else {
        window.destroy()
      }
    }
    if (window) this.reserveDock(false)
  }

  reposition(bounds) {
    if (!this.window || !bounds) return
    const current = this.window.getBounds()
    if (['x', 'y', 'width', 'height'].some(key => current[key] !== bounds[key])) {
      this.window.setBounds(bounds, false)
    }
  }

  clearActivity() {
    clearTimeout(this.idleTimer)
    this.current = null
    this.previewRequested = true
    this.refresh()
  }

  finishActivity() {
    if (this.current) {
      const { socket } = this.current
      if (socket.writable) socket.write('turn-ended\n')
    }
    this.clearActivity()
  }

  reset() {
    clearTimeout(this.missionIdleTimer)
    clearTimeout(this.pixelIdleTimer)
    clearTimeout(this.subtitleIdleTimer)
    this.missions = []
    this.subtitle.visible = false
    this.pixel.streaming = false
    this.pixel.image = null
    this.pixel.cursor = null
    this.pixel.label = ''
    this.pixel.phase = 'idle'
    this.pixel.telemetry = ''
    this.clearActivity()
    for (const capture of this.captures.values()) capture.finish(null)
    for (const socket of this.connections) socket.destroy()
  }

  async close() {
    await this.starting?.catch(() => {})
    this.reset()
    await new Promise(resolve => this.server ? this.server.close(resolve) : resolve())
    if (this.directory) await rm(this.directory, { recursive: true, force: true })
  }
}
