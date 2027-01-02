const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('computerUsePreview', {
  onFrame: callback => ipcRenderer.on('vesper:computer-use-preview-frame', (_event, frame) => callback(frame)),
  onCapture: callback => ipcRenderer.on('vesper:computer-use-preview-capture', (_event, capture) => callback(capture)),
  captured: (id, sourceId, data) => ipcRenderer.send('vesper:computer-use-preview-captured', id, sourceId, data),
  missionAction: (action, missionId) => ipcRenderer.send('vesper:vesper-mission-action', { action, missionId }),
  toggleSubtitleOnly: () => ipcRenderer.send('vesper:toggle-subtitle-only'),
  stopAll: () => ipcRenderer.send('vesper:stop-all-actions'),
  ready: () => ipcRenderer.send('vesper:computer-use-preview-ready'),
  close: () => ipcRenderer.send('vesper:computer-use-preview-close'),
})
