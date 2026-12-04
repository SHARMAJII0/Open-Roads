'use strict';

const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// ---------------------------------------------------------------------------
// Open Roads - Electron shell
// Serves the bundled game from a loopback HTTP server so that fetch(), WebAudio
// and glTF loading all behave exactly like they do on the web.
// ---------------------------------------------------------------------------

const DIST = path.join(__dirname, '..', 'dist');
const IS_CAPTURE = Boolean(process.env.OPENROADS_CAPTURE);
const LOG_FILE = process.env.OPENROADS_LOG || null;

if (process.env.OPENROADS_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
}

app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setAppUserModelId('com.openroads.game');

let mainWindow = null;
let server = null;

function log(...args) {
  const line = args.map(String).join(' ');
  if (LOG_FILE) {
    try { fs.appendFileSync(LOG_FILE, line + '\r\n'); } catch (_) { /* ignore */ }
  }
  // eslint-disable-next-line no-console
  console.log(line);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function startServer() {
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      let urlPath;
      try {
        urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      } catch (_) {
        res.writeHead(400); res.end('Bad request'); return;
      }
      if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
      const filePath = path.normalize(path.join(DIST, urlPath));
      if (!filePath.startsWith(DIST)) {
        res.writeHead(403); res.end('Forbidden'); return;
      }
      fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404); res.end('Not found'); return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Content-Length': stat.size,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(filePath).pipe(res);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      log('[openroads] serving at http://127.0.0.1:' + port);
      resolve(port);
    });
  });
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1100,
    minHeight: 640,
    show: false,
    backgroundColor: '#0a0e13',
    autoHideMenuBar: true,
    title: 'Open Roads',
    fullscreenable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      webgl: true,
    },
  });

  Menu.setApplicationMenu(null);

  const extra = [];
  if (process.env.OPENROADS_DEMO === '1') extra.push('demo=1');
  if (process.env.OPENROADS_DEBUG === '1') extra.push('debug=1');
  if (process.env.OPENROADS_TIME) extra.push('time=' + encodeURIComponent(process.env.OPENROADS_TIME));
  if (process.env.OPENROADS_CAR) extra.push('car=' + encodeURIComponent(process.env.OPENROADS_CAR));
  const autostart = IS_CAPTURE && process.env.OPENROADS_NO_AUTOSTART !== '1';
  const query = (autostart ? ['autostart=1', ...extra] : extra).join('&');
  mainWindow.loadURL('http://127.0.0.1:' + port + '/index.html' + (query ? '?' + query : ''));

  mainWindow.once('ready-to-show', () => {
    if (IS_CAPTURE) {
      // Keep the window visible so requestAnimationFrame keeps running while
      // an automated screenshot is taken.
      mainWindow.showInactive();
    } else {
      mainWindow.maximize();
      mainWindow.show();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });

  // Open external links in the system browser, never inside the game.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('console-message', (...args) => {
    let level = 'log', message = '';
    if (args.length >= 5 && typeof args[2] === 'string') {
      level = args[1]; message = args[2];
    } else if (args[1] && typeof args[1] === 'object') {
      level = args[1].level; message = args[1].message;
    }
    log('[renderer:' + level + '] ' + message);
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    log('[openroads] renderer gone: ' + JSON.stringify(details));
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    log('[openroads] failed to load ' + url + ' (' + code + ' ' + desc + ')');
  });

  if (IS_CAPTURE) {
    const delay = Number(process.env.OPENROADS_CAPTURE_DELAY || 15000);
    mainWindow.webContents.once('did-finish-load', () => {
      if (process.env.OPENROADS_EVAL_FILE) {
        setTimeout(async () => {
          try {
            const source = fs.readFileSync(process.env.OPENROADS_EVAL_FILE, 'utf8');
            const result = await mainWindow.webContents.executeJavaScript(source);
            log('[openroads] eval ' + result);
          } catch (err) {
            log('[openroads] eval failed ' + err);
          }
        }, Number(process.env.OPENROADS_EVAL_DELAY || Math.max(500, delay - 6000)));
      }
      setTimeout(async () => {
        try {
          const stats = await mainWindow.webContents.executeJavaScript(
            'window.__openroads ? JSON.stringify(window.__openroads.stats) : null'
          );
          if (stats) log('[openroads] stats ' + stats);
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(process.env.OPENROADS_CAPTURE, image.toPNG());
          log('[openroads] screenshot saved to ' + process.env.OPENROADS_CAPTURE);
        } catch (err) {
          log('[openroads] capture failed: ' + err);
        }
        app.quit();
      }, delay);
    });
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('app:quit', () => { app.quit(); });
ipcMain.handle('window:minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.handle('window:fullscreen', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  electron: process.versions.electron,
}));

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const port = await startServer();
      createWindow(port);
    } catch (err) {
      log('[openroads] startup failed: ' + err);
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && server) {
        const port = server.address().port;
        createWindow(port);
      }
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    if (server) { try { server.close(); } catch (_) { /* ignore */ } }
  });
}
