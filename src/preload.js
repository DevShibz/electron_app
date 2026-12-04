const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('api', {
  qr: (u) => ipcRenderer.invoke('qr', u),
  state: () => ipcRenderer.invoke('state'),
  addFiles: () => ipcRenderer.invoke('add-files'),
  addDropped: (files) => ipcRenderer.invoke('add-dropped', [...files].map((f) => webUtils.getPathForFile(f))),
  remove: (id) => ipcRenderer.invoke('remove', id),
  showItem: (f) => ipcRenderer.invoke('show-item', f),
  pickLibrary: () => ipcRenderer.invoke('pick-library'),
  saveThumb: (id, d) => ipcRenderer.invoke('save-thumb', id, d),
  refresh: () => ipcRenderer.invoke('refresh'),
  openLibrary: () => ipcRenderer.invoke('open-library'),
  openReceived: () => ipcRenderer.invoke('open-received'),
  onTransfer: (cb) => ipcRenderer.on('transfer', (_e, d) => cb(d))
});
