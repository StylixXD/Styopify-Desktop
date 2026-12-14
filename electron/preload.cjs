const { contextBridge, ipcRenderer } = require('electron');

const apiToken = ipcRenderer.sendSync('styopify:get-token');

contextBridge.exposeInMainWorld('styopifyDesktop', {
  apiToken: typeof apiToken === 'string' ? apiToken : '',
  openFloatingLyricsWindow: () => ipcRenderer.invoke('floating-lyrics:toggle'),
  setFloatingLyricsVisible: (visible) =>
    ipcRenderer.invoke('floating-lyrics:set-visible', Boolean(visible)),
  syncFloatingLyrics: (payload) => ipcRenderer.send('floating-lyrics:sync', payload),
  syncLifecycle: (state) => ipcRenderer.send('floating-lyrics:lifecycle', state),
  setFloatingLyricsClickThrough: (enabled) =>
    ipcRenderer.invoke('floating-lyrics:click-through', Boolean(enabled)),
  pickLocalFiles: () => ipcRenderer.invoke('styopify:pick-local-files'),
  pickLocalFolder: () => ipcRenderer.invoke('styopify:pick-local-folder'),
  onFloatingLyricsUpdate: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('floating-lyrics:update', listener);
    return () => ipcRenderer.removeListener('floating-lyrics:update', listener);
  },
  onFloatingLyricsVisibilityChanged: (callback) => {
    const listener = (_event, visible) => callback(Boolean(visible));
    ipcRenderer.on('floating-lyrics:visibility-changed', listener);
    return () => ipcRenderer.removeListener('floating-lyrics:visibility-changed', listener);
  },
  onDockSideUpdate: (callback) => {
    const listener = (_event, side) => callback(side);
    ipcRenderer.on('floating-lyrics:dock-update', listener);
    return () => ipcRenderer.removeListener('floating-lyrics:dock-update', listener);
  },
  onFloatingLyricsAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('floating-lyrics:action', listener);
    return () => ipcRenderer.removeListener('floating-lyrics:action', listener);
  },
  sendFloatingLyricsControl: (action) => ipcRenderer.send('floating-lyrics:control', action),
  resizeFloatingLyricsWindow: (dims) => ipcRenderer.send('floating-lyrics:resize', dims),
  setFloatingLyricsDockSide: (side) => ipcRenderer.send('floating-lyrics:set-dock-side', side),
  closeFloatingLyricsWindow: () => ipcRenderer.send('floating-lyrics:close'),
  minimizeFloatingLyricsWindow: () => ipcRenderer.send('floating-lyrics:minimize'),
  restoreMainWindow: () => ipcRenderer.send('styopify:restore-main'),
  quitApp: () => ipcRenderer.send('styopify:quit'),
  getUpdaterState: () => ipcRenderer.invoke('styopify:updater:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('styopify:updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('styopify:updater:download'),
  installUpdate: () => ipcRenderer.invoke('styopify:updater:install'),
  openReleasesPage: (url) => ipcRenderer.invoke('styopify:updater:open-releases', url),
  setAutoCheckUpdates: (enabled) => ipcRenderer.send('styopify:updater:set-auto-check', Boolean(enabled)),
  onUpdaterStateChanged: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('styopify:updater:state-changed', listener);
    return () => ipcRenderer.removeListener('styopify:updater:state-changed', listener);
  },
});
