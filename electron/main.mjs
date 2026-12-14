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
let updaterController = null;
let isQuitting = false;
let latestLyricsPayload = null;
let lastLyricsIgnoreMouse = null;
let lastLyricsLocked = null;
let lifecycleState = {
  floatingLyricsEnabled: false,
  floatingLyricsAutoShow: true,
  keepPlayingWhenClosed: true,
  hasActiveTrack: false,
  isPlaying: false,
  autoCheckUpdates: true,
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

function pickTargetDisplay(x, y, width, height) {
  const displays = screen.getAllDisplays();
  if (!displays || displays.length === 0) {
    return screen.getPrimaryDisplay();
  }
  const centerX = x + width / 2;
  const centerY = y + height / 2;

  let bestDisplay = displays[0];
  let bestDist = Infinity;
  for (const d of displays) {
    const wa = d.workArea;
    if (
      centerX >= wa.x &&
      centerX <= wa.x + wa.width &&
      centerY >= wa.y &&
      centerY <= wa.y + wa.height
    ) {
      return d;
    }
    const cx = Math.max(wa.x, Math.min(wa.x + wa.width, centerX));
    const cy = Math.max(wa.y, Math.min(wa.y + wa.height, centerY));
    const dist = Math.hypot(centerX - cx, centerY - cy);
    if (dist < bestDist) {
      bestDist = dist;
      bestDisplay = d;
    }
  }
  return bestDisplay || screen.getPrimaryDisplay();
}

function clampToWorkArea(x, y, width, height) {
  const targetDisplay = pickTargetDisplay(x, y, width, height);
  const wa = targetDisplay.workArea;
  const margin = 12;
  const minX = wa.x + margin;
  const maxX = Math.max(minX, wa.x + wa.width - width - margin);
  const minY = wa.y + margin;
  const maxY = Math.max(minY, wa.y + wa.height - height - margin);
  const clampedX = Math.round(Math.max(minX, Math.min(maxX, x)));
  const clampedY = Math.round(Math.max(minY, Math.min(maxY, y)));
  return {
    x: clampedX,
    y: clampedY,
    dockSide: clampedX + width / 2 < wa.x + wa.width / 2 ? 'left' : 'right',
  };
}

function writeSavedPillPosition(pos) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getPillPosFile(), JSON.stringify(pos));
  } catch {
    // ignore write failures
  }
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
  const bounds = win.getBounds();
  const clamped = clampToWorkArea(bounds.x, bounds.y, bounds.width, bounds.height);
  writeSavedPillPosition(clamped);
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
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
    tray = null;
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
      if (latestLyricsPayload) {
        latestLyricsPayload = { ...latestLyricsPayload, dockSide: clamped.dockSide };
      }
      lyricsWindow.webContents.send('floating-lyrics:dock-update', clamped.dockSide);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('floating-lyrics:dock-update', clamped.dockSide);
      }
    }
  });

  lyricsWindow.on('closed', () => {
    creatingLyricsWindow = false;
    lyricsWindow = null;
    lastLyricsIgnoreMouse = null;
    lastLyricsLocked = null;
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
    // Hiding the Floating Bubble restores the main app window cleanly (whether hidden or minimized)
    if (
      !isQuitting &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      (!mainWindow.isVisible() || mainWindow.isMinimized())
    ) {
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
      if (typeof nextState.autoCheckUpdates === 'boolean') {
        updaterController?.setAutoCheckEnabled(nextState.autoCheckUpdates);
      }
    }
  });

  ipcMain.on('floating-lyrics:sync', (_e, payload) => {
    if (payload && typeof payload === 'object') {
      latestLyricsPayload = latestLyricsPayload
        ? { ...latestLyricsPayload, ...payload }
        : payload;
      if (lyricsWindow && !lyricsWindow.isDestroyed()) {
        const pausedHidden =
          Boolean(latestLyricsPayload.hideWhenPaused) && !Boolean(latestLyricsPayload.isPlaying);
        const shouldIgnoreMouse = Boolean(latestLyricsPayload.clickThrough) || pausedHidden;
        if (lastLyricsIgnoreMouse !== shouldIgnoreMouse) {
          lastLyricsIgnoreMouse = shouldIgnoreMouse;
          try {
            lyricsWindow.setIgnoreMouseEvents(shouldIgnoreMouse, { forward: true });
          } catch {
            // ignore unsupported WM flags
          }
        }
        const shouldLock = Boolean(latestLyricsPayload.locked);
        if (lastLyricsLocked !== shouldLock) {
          lastLyricsLocked = shouldLock;
          try {
            lyricsWindow.setMovable(!shouldLock);
          } catch {
            // ignore unsupported WM flags
          }
        }
        if (lyricsWindow.isVisible()) {
          lyricsWindow.webContents.send('floating-lyrics:update', payload);
        }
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
    const currentClamped = clampToWorkArea(b.x, b.y, b.width, b.height);
    const anchoredX = currentClamped.dockSide === 'right' ? b.x + b.width - width : b.x;
    const clamped = clampToWorkArea(anchoredX, b.y, width, height);
    lyricsWindow.setBounds({ x: clamped.x, y: clamped.y, width, height }, true);
    if (latestLyricsPayload) {
      latestLyricsPayload = { ...latestLyricsPayload, dockSide: clamped.dockSide };
    }
    lyricsWindow.webContents.send('floating-lyrics:dock-update', clamped.dockSide);
  });

  ipcMain.on('floating-lyrics:set-dock-side', (_e, side) => {
    const targetSide = side === 'left' ? 'left' : 'right';
    if (latestLyricsPayload) {
      latestLyricsPayload = { ...latestLyricsPayload, dockSide: targetSide };
    }
    const margin = 16;
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      const b = lyricsWindow.getBounds();
      const targetDisplay = pickTargetDisplay(b.x, b.y, b.width, b.height);
      const wa = targetDisplay.workArea;
      const targetX =
        targetSide === 'left'
          ? wa.x + margin
          : Math.max(wa.x + margin, wa.x + wa.width - b.width - margin);
      const clamped = clampToWorkArea(targetX, b.y, b.width, b.height);
      lyricsWindow.setPosition(clamped.x, clamped.y, true);
      writeSavedPillPosition({ x: clamped.x, y: clamped.y, dockSide: targetSide });
      lyricsWindow.webContents.send('floating-lyrics:dock-update', targetSide);
    } else {
      const current = loadSavedPillPosition(DEFAULT_BUBBLE_W, DEFAULT_BUBBLE_H);
      const targetDisplay = pickTargetDisplay(current.x, current.y, DEFAULT_BUBBLE_W, DEFAULT_BUBBLE_H);
      const wa = targetDisplay.workArea;
      const targetX =
        targetSide === 'left'
          ? wa.x + margin
          : Math.max(wa.x + margin, wa.x + wa.width - DEFAULT_BUBBLE_W - margin);
      writeSavedPillPosition({ x: Math.round(targetX), y: current.y, dockSide: targetSide });
    }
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

  ipcMain.handle('styopify:updater:get-state', () => {
    if (updaterController) return updaterController.getState();
    return {
      phase: 'idle',
      currentVersion: app.getVersion(),
      availableVersion: null,
      releaseDate: null,
      releaseName: null,
      releaseNotes: '',
      releaseUrl: 'https://github.com/StylixXD/Styopify-Desktop/releases',
      downloadProgress: 0,
      bytesPerSecond: 0,
      transferredBytes: 0,
      totalBytes: 0,
      packageFormat: app.isPackaged ? 'unknown' : 'dev',
      supportsAutoUpdate: false,
      statusMessage: 'Updater initializing...',
      lastCheckedAt: null,
      errorMessage: null,
    };
  });

  ipcMain.handle('styopify:updater:check', async () => {
    if (!updaterController) return null;
    return updaterController.checkForUpdates({ manual: true });
  });

  ipcMain.handle('styopify:updater:download', async () => {
    if (!updaterController) return null;
    return updaterController.downloadUpdate();
  });

  ipcMain.handle('styopify:updater:install', () => {
    if (!updaterController) return { ok: false, error: 'Updater not initialized.' };
    return updaterController.quitAndInstall();
  });

  ipcMain.handle('styopify:updater:open-releases', async (_e, candidateUrl) => {
    if (updaterController) {
      return updaterController.openReleasesPage(typeof candidateUrl === 'string' ? candidateUrl : undefined);
    }
    await shell.openExternal('https://github.com/StylixXD/Styopify-Desktop/releases');
    return true;
  });

  ipcMain.on('styopify:updater:set-auto-check', (_e, enabled) => {
    lifecycleState.autoCheckUpdates = Boolean(enabled);
    updaterController?.setAutoCheckEnabled(Boolean(enabled));
  });
}

async function initDesktopUpdater() {
  try {
    const updaterEntry = pathToFileURL(path.join(APP_ROOT, 'dist-server', 'updater.mjs')).href;
    const mod = await import(updaterEntry);
    if (typeof mod.createUpdaterController !== 'function') return;
    updaterController = mod.createUpdaterController({
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      platform: process.platform,
      exePath: app.getPath('exe'),
      env: process.env,
      autoCheckEnabled: lifecycleState.autoCheckUpdates !== false,
      onStateChange: (nextState) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('styopify:updater:state-changed', nextState);
        }
      },
      onBeforeInstall: () => {
        isQuitting = true;
      },
      openExternal: (safeUrl) => {
        if (isSafeExternalUrl(safeUrl)) {
          return shell.openExternal(safeUrl);
        }
      },
      log: (msg) => logStartup(msg),
    });
    updaterController.scheduleStartupCheck(6500);
  } catch (err) {
    logStartup(`Auto-updater initialization skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Optional tray bonus — Floating Lyrics lifecycle NEVER depends on tray availability!
function createOptionalTray() {
  if (tray && !tray.isDestroyed()) return tray;
  try {
    const icon = nativeImage.createFromPath(getAppIconPath()).resize({ width: 22, height: 22 });
    if (icon.isEmpty()) return null;
    tray = new Tray(icon);
    tray.setToolTip('Styopify — Playing in System Tray');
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
    tray.on('click', () => restoreMainWindow());
    tray.on('double-click', () => restoreMainWindow());
    return tray;
  } catch {
    // Fallback if desktop environment lacks system tray support
    return null;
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

  // Minimize app -> automatically open Floating Bubble
  mainWindow.on('minimize', () => {
    if (lifecycleState.floatingLyricsAutoShow !== false) {
      showNativeFloatingLyrics({ focus: false });
    }
  });

  // Close button (X) -> hide main window cleanly into System Tray without opening Floating Bubble
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    if (lifecycleState.keepPlayingWhenClosed === false) return;
    const activeTray = createOptionalTray();
    if (activeTray) {
      event.preventDefault();
      mainWindow.hide();
    } else if (lifecycleState.hasActiveTrack && lifecycleState.isPlaying) {
      // Fallback only if OS has no system tray at all so playback isn't orphaned unreachable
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
  void initDesktopUpdater();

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
  updaterController?.dispose();
  if (serverHandle) {
    try {
      await serverHandle.close();
    } catch {
      // ignore close errors
    }
    serverHandle = null;
  }
});
