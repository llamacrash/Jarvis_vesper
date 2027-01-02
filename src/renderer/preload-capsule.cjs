const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('vesper', {
  ready: () => ipcRenderer.send('vesper:capsule-ready'),
  wake: opts => ipcRenderer.send('vesper:wake', opts || {}),
  sleep: () => ipcRenderer.send('vesper:sleep'),
  stop: () => ipcRenderer.send('vesper:stop'),
  openSettings: () => ipcRenderer.send('vesper:open-settings'),
  toggleMic: () => ipcRenderer.send('vesper:toggle-mic'),
  submitText: text => ipcRenderer.invoke('vesper:submit-text', text),
  sendAudioChunk: (base64, sampleRate) => ipcRenderer.send('vesper:audio-chunk', base64, sampleRate),
  respondApproval: (id, approved) => ipcRenderer.send('vesper:approval-response', id, approved),
  setPassthrough: ignore => ipcRenderer.send('vesper:set-passthrough', Boolean(ignore)),
  dragStart: () => ipcRenderer.send('vesper:drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('vesper:drag-move', dx, dy),
  dragEnd: () => ipcRenderer.send('vesper:drag-end'),

  // Dynamic Island Media + Weather + Memo + Shelf + Tools
  mediaControl: (cmd, val) => ipcRenderer.invoke('vesper:media-control', cmd, val),
  refreshWeather: city => ipcRenderer.invoke('vesper:weather-refresh', city || ''),
  addMemo: payload => ipcRenderer.invoke('vesper:memo-add', payload),
  toggleMemo: id => ipcRenderer.invoke('vesper:memo-toggle', id),
  pinMemo: id => ipcRenderer.invoke('vesper:memo-pin', id),
  removeMemo: id => ipcRenderer.invoke('vesper:memo-remove', id),
  volumeControl: action => ipcRenderer.invoke('vesper:volume-control', action),
  copyClip: id => ipcRenderer.invoke('vesper:clip-copy', id),
  clearClips: () => ipcRenderer.invoke('vesper:clip-clear'),
  addShelfFiles: paths => ipcRenderer.invoke('vesper:shelf-add', paths),
  pickShelfFiles: () => ipcRenderer.invoke('vesper:shelf-pick'),
  removeShelfFile: id => ipcRenderer.invoke('vesper:shelf-remove', id),
  clearShelf: () => ipcRenderer.invoke('vesper:shelf-clear'),
  revealShelfFile: filePath => ipcRenderer.send('vesper:shelf-reveal', filePath),
  startShelfDrag: filePath => ipcRenderer.send('vesper:shelf-drag', filePath),
  getPathForFile: file => {
    try {
      if (webUtils?.getPathForFile) return webUtils.getPathForFile(file)
    } catch {}
    return file?.path || ''
  },

  onState: cb => {
    const handler = (_ev, state) => cb(state)
    ipcRenderer.on('vesper:state', handler)
    return () => ipcRenderer.removeListener('vesper:state', handler)
  },
  onIslandData: cb => {
    const handler = (_ev, data) => cb(data)
    ipcRenderer.on('vesper:island-data', handler)
    return () => ipcRenderer.removeListener('vesper:island-data', handler)
  },
  onToast: cb => {
    const handler = (_ev, toast) => cb(toast)
    ipcRenderer.on('vesper:toast', handler)
    return () => ipcRenderer.removeListener('vesper:toast', handler)
  },
  onAudioMode: cb => {
    const handler = (_ev, mode) => cb(mode)
    ipcRenderer.on('vesper:audio-mode', handler)
    return () => ipcRenderer.removeListener('vesper:audio-mode', handler)
  },
  onApproval: cb => {
    const handler = (_ev, req) => cb(req)
    ipcRenderer.on('vesper:approval', handler)
    return () => ipcRenderer.removeListener('vesper:approval', handler)
  },
})
