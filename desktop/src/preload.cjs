const { contextBridge, ipcRenderer } = require('electron')

function sendPoint(channel, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  ipcRenderer.send(channel, { x, y })
}

contextBridge.exposeInMainWorld('vesperAgentDesktop', {
  dragStart: (x, y) => sendPoint('vesper:drag-start', x, y),
  dragMove: (x, y) => sendPoint('vesper:drag-move', x, y),
  dragEnd: () => ipcRenderer.send('vesper:drag-end'),
  setTaskCardCount: count => ipcRenderer.send(
    'vesper:task-card-count',
    count,
  ),
  onTaskCardPlacement: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, layout) => {
      callback({
        placement: layout?.placement === 'above' ? 'above' : 'below',
        orbOffsetX: Number.isFinite(layout?.orbOffsetX)
          ? layout.orbOffsetX
          : 0,
        previewInset: Number.isFinite(layout?.previewInset) ? layout.previewInset : 0,
      })
    }
    ipcRenderer.on('vesper:task-card-placement', listener)
    return () => ipcRenderer.removeListener(
      'vesper:task-card-placement',
      listener,
    )
  },
  openSettings: () => ipcRenderer.send('vesper:open-settings'),
  loadSurface: () => ipcRenderer.invoke('vesper:surface-load'),
  loadComputerUseActivity: () => ipcRenderer.invoke('vesper:computer-use-load'),
  setComputerUsePreview: visible => ipcRenderer.send('vesper:computer-use-set-preview', visible === true),
  setComputerUseSkinColor: (skin, color) => ipcRenderer.send('vesper:computer-use-skin-color', skin, color),
  onComputerUseActivity: callback => {
    if (typeof callback !== 'function') return () => {}
    const channel = 'vesper:computer-use-activity'
    const listener = (_event, activity) => callback(activity)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  setSurface: mode => ipcRenderer.invoke(
    'vesper:surface-set',
    mode,
  ),
  setConversationSession: sessionId => ipcRenderer.invoke(
    'vesper:conversation-session-set',
    sessionId,
  ),
  enterHide: options => ipcRenderer.invoke(
    'vesper:enter-hide',
    options,
  ),
  wake: () => ipcRenderer.send('vesper:wake'),
  acceptWakeWordAudio: (audio, sampleRate) => ipcRenderer.send(
    'vesper:wake-word-audio',
    { audio, sampleRate },
  ),
  lifecycleReady: () => ipcRenderer.send('vesper:lifecycle-ready'),
  loadLifecycle: () => ipcRenderer.invoke('vesper:lifecycle-load'),
  pauseWakeShortcut: () => ipcRenderer.invoke(
    'vesper:wake-shortcut-pause',
  ),
  resumeWakeShortcut: () => ipcRenderer.invoke(
    'vesper:wake-shortcut-resume',
  ),
  pauseMicToggleShortcut: () => ipcRenderer.invoke(
    'vesper:mic-toggle-shortcut-pause',
  ),
  resumeMicToggleShortcut: () => ipcRenderer.invoke(
    'vesper:mic-toggle-shortcut-resume',
  ),
  onMicToggle: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = () => callback()
    ipcRenderer.on('vesper:mic-toggle', listener)
    return () => ipcRenderer.removeListener(
      'vesper:mic-toggle',
      listener,
    )
  },
  onLifecycle: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, lifecycle) => callback(lifecycle)
    ipcRenderer.on('vesper:lifecycle', listener)
    return () => ipcRenderer.removeListener(
      'vesper:lifecycle',
      listener,
    )
  },
  onClientSettings: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, settings) => callback(settings || {})
    ipcRenderer.on('vesper:client-settings', listener)
    return () => ipcRenderer.removeListener(
      'vesper:client-settings',
      listener,
    )
  },
  loadSettings: () => ipcRenderer.invoke('vesper:settings-load'),
  computerSilent: value => ipcRenderer.invoke('vesper:orb-computer-silent', value),
  loadComputerMode: () => ipcRenderer.invoke('vesper:orb-computer-mode-read'),
  setComputerMode: enabled => ipcRenderer.invoke('vesper:orb-computer-mode', enabled),
  onComputerActivity: callback => {
    const channel = 'vesper:computer-activity'
    const listener = (_event, working) => callback(working === true)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  onComputerModeChanged: callback => {
    const channel = 'vesper:computer-mode-changed'
    const listener = (_event, enabled, silent) => callback(enabled, silent)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  onSettingsOrbAppearance: callback => {
    if (typeof callback !== 'function') return () => {}
    const channel = 'vesper:settings-orb-appearance'
    const listener = (_event, appearance) => callback(appearance)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  loadRuntimeStatus: () => ipcRenderer.invoke(
    'vesper:settings-runtime-status',
  ),
  loadDesktopPermissions: () => ipcRenderer.invoke('vesper:settings-permissions'),
  requestDesktopPermission: kind => ipcRenderer.invoke('vesper:settings-permission-request', kind),
  retryScreenPermission: () => ipcRenderer.invoke('vesper:settings-screen-permission-retry'),
  revealAccessibilityHelper: () => ipcRenderer.invoke('vesper:settings-reveal-accessibility-helper'),
  openSetupAssistant: () => ipcRenderer.invoke('vesper:settings-open-assistant'),
  detectBackends: options => ipcRenderer.invoke(
    'vesper:settings-detect-backends',
    { force: options?.force === true },
  ),
  installBackend: backend => ipcRenderer.invoke(
    'vesper:backend-install',
    { backend },
  ),
  configureBackend: (backend, options) => ipcRenderer.invoke(
    'vesper:backend-configure',
    { backend, native: options?.native === true },
  ),
  onBackendInstallProgress: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, progress) => callback(progress)
    ipcRenderer.on('vesper:backend-install-progress', listener)
    return () => ipcRenderer.removeListener(
      'vesper:backend-install-progress',
      listener,
    )
  },
  loadUpdaterStatus: () => ipcRenderer.invoke(
    'vesper:updater-status',
  ),
  checkUpdates: () => ipcRenderer.invoke('vesper:updater-check'),
  installUpdate: () => ipcRenderer.invoke('vesper:updater-install'),
  openLogs: () => ipcRenderer.invoke('vesper:open-logs'),
  onUpdaterStatus: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, status) => callback(status)
    ipcRenderer.on('vesper:updater-status', listener)
    return () => ipcRenderer.removeListener(
      'vesper:updater-status',
      listener,
    )
  },
  saveSettings: settings => ipcRenderer.invoke(
    'vesper:settings-save',
    settings,
  ),
  importSkin: () => ipcRenderer.invoke('vesper:skin-import'),
  removeSkin: id => ipcRenderer.invoke('vesper:skin-remove', id),
  setNodePath: nodePath => ipcRenderer.invoke(
    'vesper:set-node-path',
    nodePath,
  ),
  openExternal: url => {
    if (typeof url !== 'string') return
    ipcRenderer.send('vesper:open-external', url)
  },
  quit: () => ipcRenderer.send('vesper:quit'),
})
