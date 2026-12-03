import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');

// Chromium's sandbox is enabled by default. On distributions that block unprivileged
// user namespaces (for example Ubuntu 24.04 with the default AppArmor policy), users can
// opt out explicitly with STYOPIFY_DISABLE_SANDBOX=1 after understanding the trade-off.
if (process.platform === 'linux' && process.env.STYOPIFY_DISABLE_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function logStartup(message) {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'startup.log'),
      `[${new Date().toISOString()}] ${message}\n`
    );
  } catch {
    // ignore log write errors
  }
}

let mainWindow = null;
let lyricsWindow = null;
let creatingLyricsWindow = false;
let ipcRegistered = false;
let tray = null;
let serverHandle = null;
let isQuitting = false;
let latestLyricsPayload = null;
let lifecycleState = {
  floatingLyricsEnabled: false,
  floatingLyricsAutoShow: true,
  keepPlayingWhenClosed: true,
  hasActiveTrack: false,
  isPlaying: false,
};
const sessionApiToken = crypto.randomBytes(32).toString('hex');

const DEFAULT_BUBBLE_W = 430;
const DEFAULT_BUBBLE_H = 132;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    restoreMainWindow();
  });
}

function getPillPosFile() {
  return path.join(app.getPath('userData'), 'floating-pill-pos.json');
}

function clampToWorkArea(x, y, width, height) {
  const displays = screen.getAllDisplays();
  const targetDisplay =
    displays.find((d) => {
      const wa = d.workArea;
      return x >= wa.x - width / 2 && x <= wa.x + wa.width && y >= wa.y - height / 2 && y <= wa.y + wa.height;
    }) || screen.getPrimaryDisplay();

  const wa = targetDisplay.workArea;
  const margin = 12;
  const maxX = Math.max(wa.x + margin, wa.x + wa.width - width - margin);
  const maxY = Math.max(wa.y + margin, wa.y + wa.height - height - margin);
  return {
    x: Math.round(Math.max(wa.x + margin, Math.min(maxX, x))),
    y: Math.round(Math.max(wa.y + margin, Math.min(maxY, y))),
    dockSide: x + width / 2 < wa.x + wa.width / 2 ? 'left' : 'right',
  };
}

function loadSavedPillPosition(width = DEFAULT_BUBBLE_W, height = DEFAULT_BUBBLE_H) {
  try {
    const raw = fs.readFileSync(getPillPosFile(), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      return clampToWorkArea(parsed.x, parsed.y, width, height);
    }
  } catch {
    // First launch or missing file
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return clampToWorkArea(wa.x + wa.width - width - 24, wa.y + wa.height - height - 28, width, height);
}

function savePillPosition(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getBounds();
    const clamped = clampToWorkArea(bounds.x, bounds.y, bounds.width, bounds.height);
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getPillPosFile(), JSON.stringify(clamped));
  } catch {
    // ignore write failures
  }
}

async function bootEmbeddedServer() {
  const userDataDir = app.getPath('userData');
  process.env.NODE_ENV = 'production';
  process.env.STYOPIFY_DESKTOP_LOCAL = '1';
  process.env.STYOPIFY_EMBEDDED_SERVER = '1';
  process.env.STYOPIFY_DATA_DIR = userDataDir;
  process.env.STYOPIFY_LIBRARY_DIR = path.join(userDataDir, 'library');
  process.env.STYOPIFY_DIST_DIR = path.join(APP_ROOT, 'dist');
  process.env.STYOPIFY_LOCAL_TOKEN = sessionApiToken;

  const serverEntry = pathToFileURL(path.join(APP_ROOT, 'dist-server', 'server.mjs')).href;
  const mod = await import(serverEntry);
  serverHandle = await mod.startServer({
    port: 0,
    host: '127.0.0.1',
    distDir: path.join(APP_ROOT, 'dist'),
  });
  return `http://127.0.0.1:${serverHandle.port}`;
}

function getAppIconPath() {
  return path.join(APP_ROOT, 'build', 'icon.png');
}

function getAppIconImage() {
  const img = nativeImage.createFromPath(getAppIconPath());
  return img.isEmpty() ? undefined : img;
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function restoreMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function notifyFloatingLyricsVisibility(visible) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('floating-lyrics:visibility-changed', Boolean(visible));
  }
}

async function quitAppCleanly() {
  if (isQuitting) return;
  isQuitting = true;
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.destroy();
    lyricsWindow = null;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.destroy();
    mainWindow = null;
  }
  if (serverHandle) {
    try {
      await serverHandle.close();
    } catch {
      // ignore close errors
    }
    serverHandle = null;
  }
  app.quit();
}

function showNativeFloatingLyrics({ focus = false } = {}) {
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    const b = lyricsWindow.getBounds();
    const clamped = clampToWorkArea(b.x, b.y, b.width, b.height);
    lyricsWindow.setPosition(clamped.x, clamped.y);
    if (focus) lyricsWindow.show();
    else lyricsWindow.showInactive();
    if (latestLyricsPayload) {
      lyricsWindow.webContents.send('floating-lyrics:update', {
        ...latestLyricsPayload,
        dockSide: clamped.dockSide,
      });
    }
    notifyFloatingLyricsVisibility(true);
    return true;
  }

  // Strict singleton mutex: never spawn a second floating bubble window
  if (creatingLyricsWindow) {
    return true;
  }
  creatingLyricsWindow = true;

  const pos = loadSavedPillPosition(DEFAULT_BUBBLE_W, DEFAULT_BUBBLE_H);
  try {
    lyricsWindow = new BrowserWindow({
      title: 'Styopify Floating Lyrics',
      x: pos.x,
      y: pos.y,
      width: DEFAULT_BUBBLE_W,
      height: DEFAULT_BUBBLE_H,
      minWidth: 74,
      minHeight: 74,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      focusable: true,
      show: false,
      hasShadow: false,
      icon: getAppIconImage(),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
  } catch (err) {
    creatingLyricsWindow = false;
    logStartup(`Floating lyrics window error: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }

  // Highest reliable floating level across X11 / Windows / macOS
  lyricsWindow.setAlwaysOnTop(true, 'screen-saver');
  lyricsWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  void lyricsWindow.loadFile(path.join(__dirname, 'floating-lyrics.html'));

  lyricsWindow.once('ready-to-show', () => {
    creatingLyricsWindow = false;
    if (!lyricsWindow || lyricsWindow.isDestroyed()) return;
    if (focus) lyricsWindow.show();
    else lyricsWindow.showInactive();
    notifyFloatingLyricsVisibility(true);
  });

  lyricsWindow.webContents.on('did-finish-load', () => {
    creatingLyricsWindow = false;
    if (latestLyricsPayload && lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.webContents.send('floating-lyrics:update', {
        ...latestLyricsPayload,
        dockSide: pos.dockSide,
      });
    }
  });

  lyricsWindow.on('moved', () => {
    savePillPosition(lyricsWindow);
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      const b = lyricsWindow.getBounds();
      const clamped = clampToWorkArea(b.x, b.y, b.width, b.height);
      lyricsWindow.webContents.send('floating-lyrics:dock-update', clamped.dockSide);
    }
  });

  lyricsWindow.on('closed', () => {
    creatingLyricsWindow = false;
    lyricsWindow = null;
    notifyFloatingLyricsVisibility(false);
    // If main window is hidden and bubble was closed (not quitting), restore main window so app isn't stranded
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      restoreMainWindow();
    }
  });
  return true;
}

function hideNativeFloatingLyrics() {
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    savePillPosition(lyricsWindow);
    lyricsWindow.hide();
    notifyFloatingLyricsVisibility(false);
    // Never leave the app unreachable without a tray: if main window is hidden, restore it
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      restoreMainWindow();
    }
  }
}

function toggleNativeFloatingLyrics() {
  if (lyricsWindow && !lyricsWindow.isDestroyed() && lyricsWindow.isVisible()) {
    hideNativeFloatingLyrics();
    return false;
  }
  return showNativeFloatingLyrics({ focus: false });
}

function showBubbleContextMenu() {
  if (!lyricsWindow || lyricsWindow.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Open Styopify', click: () => restoreMainWindow() },
    { type: 'separator' },
    {
      label: lifecycleState.isPlaying ? 'Pause' : 'Play',
      click: () => mainWindow?.webContents.send('floating-lyrics:action', { type: 'play-pause' }),
    },
    {
      label: 'Previous Track',
      click: () => mainWindow?.webContents.send('floating-lyrics:action', { type: 'prev' }),
    },
    {
      label: 'Next Track',
      click: () => mainWindow?.webContents.send('floating-lyrics:action', { type: 'next' }),
    },
    { type: 'separator' },
    {
      label: 'Hide Floating Bubble',
      click: () => hideNativeFloatingLyrics(),
    },
    {
      label: 'Quit Styopify',
      click: () => quitAppCleanly(),
    },
  ]);
  menu.popup({ window: lyricsWindow });
}

function registerIpcHandlers() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.on('styopify:get-token', (event) => {
    const senderUrl = event.senderFrame?.url || '';
    if (senderUrl.startsWith('http://127.0.0.1:') || senderUrl.startsWith('file://')) {
      event.returnValue = sessionApiToken;
    } else {
      event.returnValue = '';
    }
  });

  ipcMain.handle('floating-lyrics:toggle', () => toggleNativeFloatingLyrics());
  ipcMain.handle('floating-lyrics:set-visible', (_e, visible) => {
    if (visible) {
      return showNativeFloatingLyrics({ focus: false });
    }
    hideNativeFloatingLyrics();
    return false;
  });
  ipcMain.handle('floating-lyrics:click-through', (_e, enabled) => {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.setIgnoreMouseEvents(Boolean(enabled), { forward: true });
    }
    return Boolean(enabled);
  });

  ipcMain.handle('styopify:pick-local-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Import Local Music Files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Audio Files',
          extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'aiff', 'aif', 'alac'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('styopify:pick-local-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Select Music Folder',
      properties: ['openDirectory', 'multiSelections'],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.on('floating-lyrics:lifecycle', (_e, nextState) => {
    if (nextState && typeof nextState === 'object') {
      lifecycleState = { ...lifecycleState, ...nextState };
    }
  });

  ipcMain.on('floating-lyrics:sync', (_e, payload) => {
    if (payload && typeof payload === 'object') {
      latestLyricsPayload = latestLyricsPayload
        ? { ...latestLyricsPayload, ...payload }
        : payload;
      if (lyricsWindow && !lyricsWindow.isDestroyed() && lyricsWindow.isVisible()) {
        lyricsWindow.webContents.send('floating-lyrics:update', payload);
      }
    }
  });

  ipcMain.on('floating-lyrics:control', (_e, action) => {
    if (!action || typeof action !== 'object') return;
    if (action.type === 'restore-main') {
      restoreMainWindow();
      return;
    }
    if (action.type === 'hide-bubble') {
      hideNativeFloatingLyrics();
      return;
    }
    if (action.type === 'quit-app') {
      void quitAppCleanly();
      return;
    }
    if (action.type === 'context-menu') {
      showBubbleContextMenu();
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('floating-lyrics:action', action);
    }
  });

  ipcMain.on('floating-lyrics:resize', (_e, dims) => {
    if (!lyricsWindow || lyricsWindow.isDestroyed() || !dims) return;
    const width = Math.max(74, Math.min(540, Number(dims.width) || DEFAULT_BUBBLE_W));
    const height = Math.max(74, Math.min(220, Number(dims.height) || DEFAULT_BUBBLE_H));
    const b = lyricsWindow.getBounds();
    const clamped = clampToWorkArea(b.x, b.y, width, height);
    lyricsWindow.setBounds({ x: clamped.x, y: clamped.y, width, height }, true);
  });

  ipcMain.on('floating-lyrics:close', () => {
    hideNativeFloatingLyrics();
  });

  ipcMain.on('floating-lyrics:minimize', () => {
    hideNativeFloatingLyrics();
  });

  ipcMain.on('styopify:restore-main', () => restoreMainWindow());
  ipcMain.on('styopify:quit', () => {
    void quitAppCleanly();
  });
}

// Optional tray bonus — Floating Lyrics lifecycle NEVER depends on tray availability!
function createOptionalTray() {
  try {
    const icon = nativeImage.createFromPath(getAppIconPath()).resize({ width: 22, height: 22 });
    if (icon.isEmpty()) return;
    tray = new Tray(icon);
    tray.setToolTip('Styopify');
    const contextMenu = Menu.buildFromTemplate([
      { label: 'Show Styopify', click: () => restoreMainWindow() },
      { type: 'separator' },
      {
        label: 'Play / Pause',
        click: () => mainWindow?.webContents.send('floating-lyrics:action', { type: 'play-pause' }),
      },
      {
        label: 'Toggle Floating Lyrics Bubble',
        click: () => toggleNativeFloatingLyrics(),
      },
      { type: 'separator' },
      { label: 'Quit Styopify', click: () => quitAppCleanly() },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on('double-click', () => restoreMainWindow());
  } catch {
    // System tray is strictly optional; floating bubble handles background control directly
  }
}

async function createWindow() {
  logStartup(
    `Launching Styopify from ${APP_ROOT} (Node ${process.versions.node}, Electron ${process.versions.electron})`
  );
  const url = await bootEmbeddedServer();
  logStartup(`Embedded server ready at ${url}`);

  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const initialWidth = Math.max(960, Math.min(1366, workArea.width - 24));
  const initialHeight = Math.max(600, Math.min(840, workArea.height - 24));

  mainWindow = new BrowserWindow({
    title: 'Styopify',
    width: initialWidth,
    height: initialHeight,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#070709',
    autoHideMenuBar: true,
    icon: getAppIconImage(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://127.0.0.1:') || targetUrl.startsWith('http://localhost:')) {
      return { action: 'allow' };
    }
    if (isSafeExternalUrl(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  // Keep the renderer on the bundled local app; open everything else in the user's browser.
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl.startsWith(url)) return;
    event.preventDefault();
    if (isSafeExternalUrl(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
  });

  // Automatic Floating Bubble lifecycle on minimize (zero tray dependency)
  mainWindow.on('minimize', () => {
    if (
      lifecycleState.floatingLyricsEnabled &&
      lifecycleState.floatingLyricsAutoShow &&
      lifecycleState.hasActiveTrack
    ) {
      showNativeFloatingLyrics({ focus: false });
    }
  });

  // Automatic Floating Bubble lifecycle on close: keep music playing & surface single bubble
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    const shouldKeepAliveWithBubble =
      lifecycleState.hasActiveTrack &&
      ((lifecycleState.floatingLyricsEnabled && lifecycleState.floatingLyricsAutoShow) ||
        (lifecycleState.keepPlayingWhenClosed && lifecycleState.isPlaying));

    if (shouldKeepAliveWithBubble) {
      event.preventDefault();
      mainWindow.hide();
      showNativeFloatingLyrics({ focus: false });
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.destroy();
      lyricsWindow = null;
    }
  });

  screen.on('display-metrics-changed', () => {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      const b = lyricsWindow.getBounds();
      const clamped = clampToWorkArea(b.x, b.y, b.width, b.height);
      lyricsWindow.setPosition(clamped.x, clamped.y);
    }
  });

  await mainWindow.loadURL(url);
  createOptionalTray();

  try {
    globalShortcut.register('CommandOrControl+Shift+L', () => {
      toggleNativeFloatingLyrics();
    });
  } catch {
    // ignore shortcut conflicts
  }
}

app.whenReady().then(() => {
  try {
    session.defaultSession.webRequest.onBeforeSendHeaders(
      {
        urls: [
          'https://www.youtube.com/*',
          'https://www.youtube-nocookie.com/*',
          'https://*.googlevideo.com/*',
        ],
      },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        const ref = headers.Referer || headers.referer || '';
        if (!ref || ref.startsWith('http://127.0.0.1') || ref.startsWith('http://localhost')) {
          delete headers.referer;
          headers.Referer = 'https://www.youtube.com/';
        }
        callback({ requestHeaders: headers });
      }
    );
  } catch (err) {
    logStartup(`YouTube header hook skipped: ${err instanceof Error ? err.message : String(err)}`);
  }

  registerIpcHandlers();
  void createWindow().catch((err) => {
    const details = err instanceof Error ? err.stack || err.message : String(err);
    logStartup(`Startup error: ${details}`);
    console.error('Failed to launch Styopify:', err);
    dialog.showErrorBox(
      'Styopify Startup Error',
      `Styopify could not start its local audio engine.\n\n${err instanceof Error ? err.message : String(err)}\n\nSee startup.log in ${app.getPath('userData')}`
    );
    app.quit();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || isQuitting) {
    app.quit();
  }
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (serverHandle) {
    try {
      await serverHandle.close();
    } catch {
      // ignore close errors
    }
    serverHandle = null;
  }
});
