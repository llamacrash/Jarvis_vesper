const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('vesper', {
  onState: cb => ipcRenderer.on('vesper:state', (_e, state) => cb(state)),
  onAudioMode: cb => ipcRenderer.on('vesper:audio-mode', (_e, mode) => cb(mode)),
  onApproval: cb => ipcRenderer.on('vesper:approval', (_e, req) => cb(req)),
  sendAudioChunk: (base64, sampleRate) => ipcRenderer.send('vesper:audio-chunk', base64, sampleRate),
  submitText: text => ipcRenderer.invoke('vesper:submit-text', text),
  wake: () => ipcRenderer.send('vesper:wake'),
  sleep: () => ipcRenderer.send('vesper:sleep'),
  toggleMic: () => ipcRenderer.send('vesper:toggle-mic'),
  stop: () => ipcRenderer.send('vesper:stop'),
  openSettings: () => ipcRenderer.send('vesper:open-settings'),
  respondApproval: (id, approved) => ipcRenderer.send('vesper:approval-response', id, approved),
  resizeCapsule: (width, height) => ipcRenderer.send('vesper:resize-capsule', width, height),
  dragStart: () => ipcRenderer.send('vesper:drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('vesper:drag-move', dx, dy),
  dragEnd: () => ipcRenderer.send('vesper:drag-end'),
  ready: () => ipcRenderer.send('vesper:capsule-ready'),
})
