/**
 * Vesper 2.0 — Electron Main Process (Clean-Slate Skydive Single-Brain Edition)
 * Zero legacy gateway child processes, zero split-brain sync, zero multi-window hacks.
 */

import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultStateDir, loadConfig, publicConfigView, saveConfigPatch } from '../core/config.mjs'
import { LocalWakeWordEngine } from '../core/wake-word.mjs'
import { PureAsrClient } from '../core/asr-client.mjs'
import { SingleBrainAgent } from '../core/single-brain.mjs'
import { WinNativeBridge } from '../native/win-bridge.mjs'
import { IslandSensorHub } from '../native/island-sensors.mjs'

app.setName('Vesper')

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const RENDERER_DIR = resolve(ROOT, 'src/renderer')
const ICON_PATH = resolve(ROOT, 'assets/vesper-icon.png')
const STATE_DIR = defaultStateDir()
const LOG_PATH = resolve(STATE_DIR, 'vesper-v2.log')
const POS_PATH = resolve(STATE_DIR, 'capsule-pos.json')

function log(event, fields = {}) {
  try {
    mkdirSync(STATE_DIR, { recursive: true })
    appendFileSync(LOG_PATH, `${JSON.stringify({ time: new Date().toISOString(), event, ...fields })}\n`, 'utf8')
  } catch {}
}

let config = loadConfig()
let capsuleWindow = null
let overlayWindow = null
let settingsWindow = null
let tray = null
let capsuleReady = false

let currentView = 'standby' // 'standby' | 'active' | 'live'
let asrClient = null
let activeIdleTimer = null
let liveFeedTimer = null
let liveFeedBusy = false
let cursorSeq = 0
let dragOrigin = null
let savedAnchor = null // { centerX, bottomY }
let lastCapsuleState = {
  view: 'standby',
  phase: 'idle',
  status: '',
  assistantLine: '',
  running: false,
  asrActive: false,
  wakeReady: false,
  liveFrame: null,
  cursor: null,
}
const pendingApprovals = new Map()

const STAGE_WIDTH = 560
const STAGE_HEIGHT = 460
const STAGE_TOP_PAD = 14
const STAGE_BOTTOM_PAD = 56

// --- Anchor Persistence (Top Dynamic Island default; Bottom Dock optional — ZERO setBounds flicker!) ---
function defaultAnchorForDock(dock = config.islandDock) {
  const { workArea } = screen.getPrimaryDisplay()
  if (dock === 'bottom') {
    return {
      dock: 'bottom',
      centerX: Math.round(workArea.x + workArea.width / 2),
      edgeY: workArea.y + workArea.height - 18,
    }
  }
  return {
    dock: 'top',
    centerX: Math.round(workArea.x + workArea.width / 2),
    edgeY: workArea.y + 8,
  }
}

function loadAnchor() {
  const dock = config.islandDock || 'top'
  try {
    if (existsSync(POS_PATH)) {
      const parsed = JSON.parse(readFileSync(POS_PATH, 'utf8'))
      if (parsed?.dock === dock && Number.isFinite(parsed?.centerX) && Number.isFinite(parsed?.edgeY)) {
        return parsed
      }
    }
  } catch {}
  return defaultAnchorForDock(dock)
}

function saveAnchor(anchor) {
  savedAnchor = anchor
  try {
    mkdirSync(STATE_DIR, { recursive: true })
    writeFileSync(POS_PATH, JSON.stringify(anchor), 'utf8')
  } catch {}
}

function stageBoundsForAnchor(anchor) {
  const display = screen.getDisplayNearestPoint({ x: anchor.centerX, y: anchor.edgeY })
  const wa = display.workArea
  const x = Math.max(wa.x - 56, Math.min(wa.x + wa.width - STAGE_WIDTH + 56, Math.round(anchor.centerX - STAGE_WIDTH / 2)))
  let y
  if (anchor.dock === 'bottom') {
    y = Math.max(wa.y - 40, Math.min(wa.y + wa.height - STAGE_HEIGHT + STAGE_BOTTOM_PAD, Math.round(anchor.edgeY - STAGE_HEIGHT + STAGE_BOTTOM_PAD)))
  } else {
    y = Math.max(wa.y - STAGE_TOP_PAD, Math.min(wa.y + wa.height - 120, Math.round(anchor.edgeY - STAGE_TOP_PAD)))
  }
  return { x, y, width: STAGE_WIDTH, height: STAGE_HEIGHT }
}

function layoutCapsule({ resetToDock = false } = {}) {
  if (!capsuleWindow || capsuleWindow.isDestroyed()) return
  const dock = config.islandDock || 'top'
  const anchor = resetToDock ? defaultAnchorForDock(dock) : (savedAnchor?.dock === dock ? savedAnchor : loadAnchor())
  savedAnchor = anchor
  const next = stageBoundsForAnchor(anchor)
  const cur = capsuleWindow.getBounds()
  if (cur.x !== next.x || cur.y !== next.y || cur.width !== next.width || cur.height !== next.height) {
    capsuleWindow.setBounds(next, false)
  }
}

function pushState(patch = {}) {
  const fullscreenHidden = Boolean(
    config.autoHideFullscreen
    && sensors?.fullscreen
    && currentView === 'standby'
    && !agent.isRunning,
  )
  lastCapsuleState = {
    ...lastCapsuleState,
    ...patch,
    view: currentView,
    dock: config.islandDock || 'top',
    fullscreenHidden,
    model: config.brainModel,
    wakeShortcut: config.wakeShortcut,
    asrActive: Boolean(asrClient?.active || asrClient?.connectPromise),
    wakeReady: wakeEngine.ready && config.wakeWordEnabled,
  }
  if (fullscreenHidden && capsuleWindow && !capsuleWindow.isDestroyed()) {
    capsuleWindow.setIgnoreMouseEvents(true, { forward: true })
  }
  if (capsuleReady && capsuleWindow && !capsuleWindow.isDestroyed()) {
    capsuleWindow.webContents.send('vesper:state', lastCapsuleState)
  }
}

function pushIslandData() {
  if (capsuleReady && capsuleWindow && !capsuleWindow.isDestroyed()) {
    capsuleWindow.webContents.send('vesper:island-data', sensors.snapshot())
  }
}

function pushToast(toast) {
  if (capsuleReady && capsuleWindow && !capsuleWindow.isDestroyed()) {
    capsuleWindow.webContents.send('vesper:toast', toast)
  }
}

function pushAudioMode() {
  if (!capsuleReady || !capsuleWindow || capsuleWindow.isDestroyed()) return
  let mode = 'off'
  if (currentView !== 'standby' && asrClient) mode = 'asr'
  else if (currentView === 'standby' && config.wakeWordEnabled && wakeEngine.ready) mode = 'wake'
  capsuleWindow.webContents.send('vesper:audio-mode', mode)
}

// --- Local Zero-Cost Wake Word Engine ---
const wakeModelRoot = resolve(app.getPath('userData'), 'Cache', 'models', 'wake-word')
const wakeEngine = new LocalWakeWordEngine({
  modelRoot: wakeModelRoot,
  onDetected: keyword => {
    log('wake.detected', { keyword })
    wakeCapsule({ source: 'wake_word', enableAsr: true })
  },
  onError: error => log('wake.error', { error: error?.message || String(error) }),
})

// --- Windows Native Bridge + Overlay Cursor ---
function physToDip(physX, physY) {
  const primary = screen.getPrimaryDisplay()
  const sf = primary.scaleFactor || 1
  return {
    dipX: Math.round(physX / sf) - (primary.bounds?.x || 0),
    dipY: Math.round(physY / sf) - (primary.bounds?.y || 0),
    nx: primary.size?.width ? Math.max(0, Math.min(1, ((physX / sf) - (primary.bounds?.x || 0)) / primary.size.width)) : null,
    ny: primary.size?.height ? Math.max(0, Math.min(1, ((physY / sf) - (primary.bounds?.y || 0)) / primary.size.height)) : null,
  }
}

const bridge = new WinNativeBridge({
  onOverlayEvent: ev => {
    if (typeof ev.physX === 'number' && typeof ev.physY === 'number') {
      const { dipX, dipY, nx, ny } = physToDip(ev.physX, ev.physY)
      if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.webContents.executeJavaScript(
          `window.__vesperOverlay?.showAction(${JSON.stringify({ x: dipX, y: dipY, kind: ev.kind || 'click', label: ev.label || '' })})`,
        ).catch(() => {})
      }
      if (nx !== null && ny !== null) {
        pushState({
          cursor: { nx, ny, kind: ev.kind || 'click', label: ev.label || '', seq: ++cursorSeq },
        })
      }
    }
  },
})

// --- Screen Capture (Full Observation + 2.2 FPS Live Mini-Stream) ---
async function setOverlayMasked(masked) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  await overlayWindow.webContents.executeJavaScript(`window.__vesperOverlay?.setMasked(${Boolean(masked)})`).catch(() => {})
  if (masked) await new Promise(r => setTimeout(r, 25))
}

async function captureObservation() {
  const windowInfo = await bridge.activeWindow()
  if (windowInfo?.isSensitive) {
    return { sensitiveBlocked: true, windowInfo }
  }
  const primary = screen.getPrimaryDisplay()
  const { size, bounds, scaleFactor = 1, id } = primary
  const scale = Math.min(scaleFactor, 1280 / Math.max(1, size.width), 800 / Math.max(1, size.height))
  const width = Math.max(1, Math.round(size.width * scale))
  const height = Math.max(1, Math.round(size.height * scale))

  await setOverlayMasked(true)
  let sources = []
  let uiaRes = null
  try {
    ;[sources, uiaRes] = await Promise.all([
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height }, fetchWindowIcons: false }),
      bridge.uiaTree({ maxElements: 32, budgetMs: 95 }),
    ])
  } finally {
    await setOverlayMasked(false)
  }

  const match = sources.find(s => String(s.display_id) === String(id)) ?? sources[0]
  if (!match || match.thumbnail.isEmpty()) return { windowInfo, uia: [] }

  const modelImage = match.thumbnail.toJPEG(82).toString('base64')
  const previewThumb = match.thumbnail.resize({ width: 480, height: Math.round(480 * (height / width)) })
  const previewImage = `data:image/jpeg;base64,${previewThumb.toJPEG(66).toString('base64')}`

  const uia = (uiaRes?.elements || []).slice(0, 30).map(el => {
    const dipX = (el.cx / scaleFactor) - (bounds?.x || 0)
    const dipY = (el.cy / scaleFactor) - (bounds?.y || 0)
    return {
      id: el.id,
      type: el.type,
      name: el.name,
      nx: Math.max(0, Math.min(1000, Math.round((dipX * 1000) / Math.max(1, size.width)))),
      ny: Math.max(0, Math.min(1000, Math.round((dipY * 1000) / Math.max(1, size.height)))),
    }
  })

  return {
    sensitiveBlocked: false,
    windowInfo,
    modelImage,
    previewImage,
    uia,
    screenMetrics: { size, bounds, scaleFactor },
  }
}

function startLiveFeed() {
  stopLiveFeed()
  liveFeedTimer = setInterval(() => {
    if (!agent.isRunning || liveFeedBusy) return
    liveFeedBusy = true
    void (async () => {
      try {
        const primary = screen.getPrimaryDisplay()
        const { size, id } = primary
        const scale = Math.min(1, 480 / Math.max(1, size.width), 300 / Math.max(1, size.height))
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) },
          fetchWindowIcons: false,
        })
        const match = sources.find(s => String(s.display_id) === String(id)) ?? sources[0]
        if (!match || !agent.isRunning) return
        const liveFrame = `data:image/jpeg;base64,${match.thumbnail.toJPEG(64).toString('base64')}`
        currentView = 'live'
        pushState({ liveFrame })
      } catch {} finally {
        liveFeedBusy = false
      }
    })()
  }, 450)
  liveFeedTimer.unref?.()
}

function stopLiveFeed() {
  if (liveFeedTimer) {
    clearInterval(liveFeedTimer)
    liveFeedTimer = null
  }
  liveFeedBusy = false
}

const sensors = new IslandSensorHub({
  bridge,
  clipboard,
  stateDir: STATE_DIR,
  getCity: () => config.weatherCity || '',
  onUpdate: () => {
    pushIslandData()
    pushState({})
  },
  onToast: toast => pushToast(toast),
})

// --- Single-Brain Skydive Agent ---
const agent = new SingleBrainAgent({
  getConfig: () => config,
  bridge,
  captureObservation,
  getContextAppendix: () => sensors.getShelfSummaryForAI(),
  onMediaControl: (cmd, val) => sensors.mediaCommand(cmd, val),
  onMemoAction: async ({ action, text, remindAt, pinned }) => {
    if (action === 'list') {
      return { memos: sensors.weatherMemo.memos.filter(m => !m.done).slice(0, 8) }
    }
    const added = sensors.addMemo({ text, remindAt, pinned })
    return { added }
  },
  onApprovalRequest: ({ verdict }) => new Promise(resolveApproval => {
    const id = randomUUID()
    const timer = setTimeout(() => {
      if (!pendingApprovals.has(id)) return
      pendingApprovals.delete(id)
      capsuleWindow?.webContents.send('vesper:approval', null)
      layoutCapsule()
      resolveApproval(false)
    }, 60_000)
    pendingApprovals.set(id, {
      resolve: approved => {
        clearTimeout(timer)
        pendingApprovals.delete(id)
        capsuleWindow?.webContents.send('vesper:approval', null)
        layoutCapsule()
        resolveApproval(Boolean(approved))
      },
    })
    if (currentView === 'standby') currentView = 'active'
    layoutCapsule()
    capsuleWindow?.webContents.send('vesper:approval', { id, reason: verdict.reason })
  }),
  onState: state => {
    log('brain.state', { phase: state.phase, status: state.status, running: state.running })
    if (state.running) {
      clearTimeout(activeIdleTimer)
      if (state.expanded) {
        currentView = 'live'
        if (!liveFeedTimer) startLiveFeed()
      } else if (currentView === 'standby') {
        currentView = 'active'
      }
    } else {
      stopLiveFeed()
      if (currentView === 'live') currentView = 'active'
      scheduleStandby()
    }
    pushState({
      phase: state.phase,
      status: state.status,
      ...(state.assistantLine !== undefined ? { assistantLine: state.assistantLine } : {}),
      ...(state.liveFrame ? { liveFrame: state.liveFrame } : {}),
      ...(state.cursor ? { cursor: { ...state.cursor, seq: ++cursorSeq } } : {}),
      running: Boolean(state.running),
      liveTranscript: '',
      clearInput: Boolean(state.running),
      focusInput: false,
    })
  },
})

// --- Siri-Style Gated Wake / Sleep Lifecycle ---
function scheduleStandby(delayMs = config.activeWindowSeconds * 1000) {
  clearTimeout(activeIdleTimer)
  activeIdleTimer = setTimeout(() => {
    if (agent.isRunning || pendingApprovals.size > 0) return
    sleepCapsule()
  }, Math.max(5000, delayMs))
  activeIdleTimer.unref?.()
}

function stopAsr() {
  if (asrClient) {
    asrClient.close()
    asrClient = null
  }
  pushAudioMode()
}

function startAsr() {
  if (asrClient) return
  if (!config.asrApiKey || !config.asrUrl) {
    pushState({ status: '未配置 ASR，可直接打字输入' })
    return
  }
  asrClient = new PureAsrClient({
    url: config.asrUrl,
    apiKey: config.asrApiKey,
    model: config.asrModel,
    onReady: () => {
      log('asr.ready', { model: config.asrModel })
      pushState({ phase: 'listening', status: '正在聆听…' })
    },
    onSpeechStart: () => {
      clearTimeout(activeIdleTimer)
      pushState({ phase: 'listening', status: '正在聆听…' })
    },
    onPartial: text => {
      clearTimeout(activeIdleTimer)
      pushState({ phase: 'listening', liveTranscript: text })
    },
    onFinal: text => {
      log('asr.final', { text })
      scheduleStandby()
      void agent.submit(text)
    },
    onError: err => {
      log('asr.error', { error: err?.message || String(err) })
      stopAsr()
      pushState({ status: `语音识别暂不可用，可直接打字` })
    },
    onClose: () => {
      if (asrClient && !asrClient.active) {
        asrClient = null
        pushAudioMode()
        pushState({})
      }
    },
  })
  pushAudioMode()
  void asrClient.connect().catch(err => {
    log('asr.connect_failed', { error: err?.message || String(err) })
    stopAsr()
  })
}

function wakeCapsule({ source = 'shortcut', enableAsr = true, focusInput = false, tab = 'ai' } = {}) {
  log('capsule.wake', { source, enableAsr, tab })
  currentView = agent.isRunning && lastCapsuleState.liveFrame ? 'live' : 'active'
  if (capsuleWindow && !capsuleWindow.isDestroyed()) {
    if (focusInput || tab !== 'ai') {
      capsuleWindow.setIgnoreMouseEvents(false)
      capsuleWindow.show()
      if (focusInput) capsuleWindow.focus()
    } else {
      capsuleWindow.showInactive()
    }
  }
  if (enableAsr && tab === 'ai' && config.asrApiKey) startAsr()
  pushState({
    phase: enableAsr && tab === 'ai' ? 'listening' : 'idle',
    status: enableAsr && tab === 'ai' ? '正在聆听…' : 'Vesper',
    activeTab: tab,
    focusInput: focusInput && tab === 'ai',
  })
  if (tab === 'ai') scheduleStandby()
  else clearTimeout(activeIdleTimer)
}

function sleepCapsule() {
  if (agent.isRunning) return
  clearTimeout(activeIdleTimer)
  stopAsr()
  stopLiveFeed()
  currentView = 'standby'
  lastCapsuleState.liveFrame = null
  lastCapsuleState.cursor = null
  lastCapsuleState.status = ''
  lastCapsuleState.assistantLine = ''
  overlayWindow?.webContents.executeJavaScript('window.__vesperOverlay?.hide()').catch(() => {})
  pushState({ phase: 'idle', running: false, clearInput: true })
  pushAudioMode()
}

// --- Windows & Tray ---
function createCapsuleWindow() {
  const anchor = loadAnchor()
  savedAnchor = anchor
  const bounds = stageBoundsForAnchor(anchor)
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    show: false,
    webPreferences: {
      preload: resolve(RENDERER_DIR, 'preload-capsule.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setIgnoreMouseEvents(true, { forward: true })
  win.webContents.session.setPermissionCheckHandler((_wc, perm) => perm === 'media')
  win.webContents.session.setPermissionRequestHandler((_wc, perm, cb, details) => {
    const types = details?.mediaTypes || []
    cb(perm === 'media' && (!types.length || types.every(t => t === 'audio')))
  })
  win.once('ready-to-show', () => win.showInactive())
  void win.loadFile(resolve(RENDERER_DIR, 'capsule.html'))
  return win
}

function createOverlayWindow() {
  const { bounds } = screen.getPrimaryDisplay()
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  win.setIgnoreMouseEvents(true, { forward: true })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.once('ready-to-show', () => win.showInactive())
  void win.loadFile(resolve(RENDERER_DIR, 'overlay.html'))
  return win
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show()
    settingsWindow.focus()
    return
  }
  settingsWindow = new BrowserWindow({
    width: 800,
    height: 648,
    minWidth: 700,
    minHeight: 560,
    title: 'Vesper',
    icon: ICON_PATH,
    titleBarStyle: 'hidden',
    backgroundColor: '#090b10',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: resolve(RENDERER_DIR, 'preload-settings.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  settingsWindow.setMenuBarVisibility(false)
  settingsWindow.once('ready-to-show', () => settingsWindow.show())
  settingsWindow.on('closed', () => { settingsWindow = null })
  void settingsWindow.loadFile(resolve(RENDERER_DIR, 'settings.html'))
}

function createTray() {
  if (!tray) {
    let icon = nativeImage.createFromPath(ICON_PATH)
    if (!icon.isEmpty()) icon = icon.resize({ width: 18, height: 18 })
    tray = new Tray(icon)
    tray.setToolTip('Vesper 2.0 · Skydive')
    tray.on('click', () => wakeCapsule({ source: 'tray', enableAsr: true, focusInput: true }))
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `唤醒 Vesper (${config.wakeShortcut})`, click: () => wakeCapsule({ source: 'tray', enableAsr: true, focusInput: true }) },
    { label: `急停当前操作 (${config.stopShortcut})`, click: () => emergencyStop() },
    { type: 'separator' },
    { label: `本地唤醒词「${config.wakeWord}」`, type: 'checkbox', checked: config.wakeWordEnabled, click: item => {
      config = saveConfigPatch({ wakeWordEnabled: item.checked })
      wakeEngine.setEnabled(config.wakeWordEnabled)
      pushAudioMode()
      pushState({})
      createTray()
    } },
    { label: '清空对话记忆', click: () => { agent.clearHistory(); pushState({ status: '已清空对话记忆', assistantLine: '' }) } },
    { label: '设置…', click: () => openSettingsWindow() },
    { type: 'separator' },
    { label: '退出 Vesper', click: () => app.quit() },
  ]))
}

function emergencyStop() {
  log('emergency.stop')
  agent.stop('emergency_stop')
  stopLiveFeed()
  overlayWindow?.webContents.executeJavaScript('window.__vesperOverlay?.hide()').catch(() => {})
  for (const [, waiter] of pendingApprovals) waiter.resolve(false)
  pushState({ phase: 'idle', status: '已急停', running: false })
  scheduleStandby(5000)
}

function registerShortcuts() {
  globalShortcut.unregisterAll()
  try {
    globalShortcut.register(config.wakeShortcut, () => {
      if (currentView === 'standby') {
        wakeCapsule({ source: 'shortcut', enableAsr: true, focusInput: true })
      } else if (!agent.isRunning) {
        sleepCapsule()
      } else {
        capsuleWindow?.focus()
        pushState({ focusInput: true })
      }
    })
  } catch (err) {
    log('shortcut.wake_failed', { shortcut: config.wakeShortcut, error: err?.message })
  }
  try {
    globalShortcut.register(config.stopShortcut, () => emergencyStop())
  } catch (err) {
    log('shortcut.stop_failed', { shortcut: config.stopShortcut, error: err?.message })
  }
}

// --- IPC Wiring ---
ipcMain.on('vesper:capsule-ready', () => {
  capsuleReady = true
  pushIslandData()
  pushState({})
  pushAudioMode()
})
ipcMain.on('vesper:wake', (_ev, opts) => wakeCapsule({
  source: 'click',
  enableAsr: opts?.enableAsr !== undefined ? Boolean(opts.enableAsr) : (opts?.tab || 'ai') === 'ai',
  focusInput: opts?.focusInput !== undefined ? Boolean(opts.focusInput) : (opts?.tab || 'ai') === 'ai',
  tab: opts?.tab || 'ai',
}))
ipcMain.on('vesper:sleep', () => sleepCapsule())
ipcMain.on('vesper:stop', () => emergencyStop())
ipcMain.on('vesper:open-settings', () => openSettingsWindow())
ipcMain.on('vesper:toggle-mic', () => {
  if (asrClient) {
    stopAsr()
    pushState({ phase: 'idle', status: '已关闭语音，可直接打字' })
  } else {
    startAsr()
    scheduleStandby()
  }
})
ipcMain.on('vesper:audio-chunk', (_ev, base64, sampleRate) => {
  if (typeof base64 !== 'string' || !base64.length) return
  if (currentView === 'standby') {
    wakeEngine.acceptPcm16Base64(base64, sampleRate || 16000)
  } else if (asrClient) {
    asrClient.appendAudio(base64)
  }
})
ipcMain.handle('vesper:submit-text', async (_ev, text) => {
  clearTimeout(activeIdleTimer)
  if (currentView === 'standby') currentView = 'active'
  pushState({ activeTab: 'ai' })
  return agent.submit(text)
})
ipcMain.handle('vesper:media-control', (_ev, cmd, val) => sensors.mediaCommand(cmd, val ?? null))
ipcMain.handle('vesper:weather-refresh', (_ev, city) => {
  if (typeof city === 'string' && city.trim()) {
    config = saveConfigPatch({ weatherCity: city.trim() })
  }
  return sensors.refreshWeather(city || '')
})
ipcMain.handle('vesper:memo-add', (_ev, payload) => sensors.addMemo(payload || {}))
ipcMain.handle('vesper:memo-toggle', (_ev, id) => sensors.toggleMemoDone(id))
ipcMain.handle('vesper:memo-pin', (_ev, id) => sensors.pinMemo(id))
ipcMain.handle('vesper:memo-remove', (_ev, id) => { sensors.removeMemo(id); return true })
ipcMain.handle('vesper:volume-control', (_ev, action) => bridge.volumeControl(action || 'mute', 4))
ipcMain.handle('vesper:clip-copy', (_ev, id) => sensors.copyClipItem(id))
ipcMain.handle('vesper:clip-clear', () => { sensors.clearClipboard(); return true })
ipcMain.handle('vesper:shelf-add', (_ev, paths) => sensors.addShelfFiles(paths))
ipcMain.handle('vesper:shelf-pick', async () => {
  const res = await dialog.showOpenDialog({
    title: '选择要暂存到 Vesper 灵动岛的文件',
    properties: ['openFile', 'multiSelections'],
  })
  if (res.canceled || !res.filePaths?.length) return sensors.shelfItems
  return sensors.addShelfFiles(res.filePaths)
})
ipcMain.handle('vesper:shelf-remove', (_ev, id) => sensors.removeShelfFile(id))
ipcMain.handle('vesper:shelf-clear', () => { sensors.clearShelf(); return true })
ipcMain.on('vesper:shelf-reveal', (_ev, filePath) => {
  if (typeof filePath === 'string' && existsSync(filePath)) shell.showItemInFolder(filePath)
})
ipcMain.on('vesper:shelf-drag', (ev, filePath) => {
  if (typeof filePath !== 'string' || !existsSync(filePath)) return
  let icon = nativeImage.createFromPath(ICON_PATH)
  if (!icon.isEmpty()) icon = icon.resize({ width: 32, height: 32 })
  try {
    ev.sender.startDrag({ file: filePath, icon })
  } catch {}
})
ipcMain.on('vesper:approval-response', (_ev, id, approved) => {
  pendingApprovals.get(id)?.resolve(Boolean(approved))
})
ipcMain.on('vesper:set-passthrough', (_ev, ignore) => {
  if (!capsuleWindow || capsuleWindow.isDestroyed()) return
  if (ignore) capsuleWindow.setIgnoreMouseEvents(true, { forward: true })
  else capsuleWindow.setIgnoreMouseEvents(false)
})
ipcMain.on('vesper:drag-start', () => {
  if (!capsuleWindow || capsuleWindow.isDestroyed()) return
  const b = capsuleWindow.getBounds()
  dragOrigin = { x: b.x, y: b.y, width: b.width, height: b.height }
})
ipcMain.on('vesper:drag-move', (_ev, dx, dy) => {
  if (!dragOrigin || !capsuleWindow || capsuleWindow.isDestroyed()) return
  const x = Math.round(dragOrigin.x + dx)
  const y = Math.round(dragOrigin.y + dy)
  capsuleWindow.setBounds({ x, y, width: dragOrigin.width, height: dragOrigin.height }, false)
})
ipcMain.on('vesper:drag-end', () => {
  if (!capsuleWindow || capsuleWindow.isDestroyed()) return
  const b = capsuleWindow.getBounds()
  const dock = config.islandDock || 'top'
  saveAnchor({
    dock,
    centerX: Math.round(b.x + b.width / 2),
    edgeY: dock === 'bottom' ? (b.y + b.height - STAGE_BOTTOM_PAD) : (b.y + STAGE_TOP_PAD),
  })
  dragOrigin = null
})

ipcMain.handle('vesper:settings-load', () => publicConfigView(config))
ipcMain.handle('vesper:settings-save', (_ev, patch) => {
  const prevDock = config.islandDock
  config = saveConfigPatch(patch)
  wakeEngine.setEnabled(config.wakeWordEnabled)
  registerShortcuts()
  createTray()
  if (config.islandDock !== prevDock) {
    saveAnchor(defaultAnchorForDock(config.islandDock))
    layoutCapsule({ resetToDock: true })
  }
  pushAudioMode()
  pushState({})
  return publicConfigView(config)
})
ipcMain.handle('vesper:settings-test', async (_ev, patch) => {
  const base = (patch?.brainBaseUrl || config.brainBaseUrl || '').replace(/\/+$/, '')
  const key = patch?.brainApiKey || config.brainApiKey || ''
  const model = patch?.brainModel || config.brainModel || 'qwen3.8-max'
  if (!base || !key) return { ok: false, error: '请先填写接口地址与 API Key' }
  const t0 = performance.now()
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'hi' }],
        ...(/(?:dashscope|maas)\.aliyuncs\.com/i.test(base) ? { enable_thinking: false } : {}),
      }),
      signal: AbortSignal.timeout(12_000),
    })
    const ms = Math.round(performance.now() - t0)
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    return { ok: true, model, ms }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.on('vesper:settings-minimize', () => settingsWindow?.minimize())
ipcMain.on('vesper:settings-close', () => settingsWindow?.close())

// --- App Boot ---
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => wakeCapsule({ source: 'second-instance', enableAsr: true, focusInput: true }))

  app.whenReady().then(() => {
    log('app.starting', { version: app.getVersion(), model: config.brainModel, wakeWordEnabled: config.wakeWordEnabled, dock: config.islandDock })
    wakeEngine.setEnabled(config.wakeWordEnabled)
    sensors.start()
    overlayWindow = createOverlayWindow()
    capsuleWindow = createCapsuleWindow()
    createTray()
    registerShortcuts()
    screen.on('display-metrics-changed', () => layoutCapsule())
    if (!config.configured) openSettingsWindow()
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    stopAsr()
    stopLiveFeed()
    sensors.stop()
    bridge.close()
    tray?.destroy()
  })
}
