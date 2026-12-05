'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('d4', {
  state: () => ipcRenderer.invoke('state'),
  importBuild: (input) => ipcRenderer.invoke('import', input),
  refresh: (id) => ipcRenderer.invoke('refresh', id),
  select: (id) => ipcRenderer.invoke('select', id),
  remove: (id) => ipcRenderer.invoke('delete', id),
  settings: (patch) => ipcRenderer.invoke('settings', patch),
  hide: () => ipcRenderer.send('hide'),
  toggleCollapsed: () => ipcRenderer.send('toggleCollapsed'),
  dragStart: () => ipcRenderer.send('dragStart'),
  dragEnd: () => ipcRenderer.send('dragEnd'),
  setClickThrough: (on) => ipcRenderer.send('clickThrough', on),
  hoverLock: (over) => ipcRenderer.send('hoverLock', over),
  open: (url) => ipcRenderer.send('open', url),
  appInfo: () => ipcRenderer.invoke('appInfo'),
  copy: (text) => ipcRenderer.invoke('copy', text),
  installUpdate: () => ipcRenderer.send('installUpdate'),
  on: (channel, fn) => {
    if (!['hotkey', 'clickThrough', 'status', 'update', 'collapsed'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
});
