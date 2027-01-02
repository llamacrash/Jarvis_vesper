const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('vesperSettings', {
  load: () => ipcRenderer.invoke('vesper:settings-load'),
  save: patch => ipcRenderer.invoke('vesper:settings-save', patch),
  testConnection: patch => ipcRenderer.invoke('vesper:settings-test', patch),
  minimize: () => ipcRenderer.send('vesper:settings-minimize'),
  close: () => ipcRenderer.send('vesper:settings-close'),
})
