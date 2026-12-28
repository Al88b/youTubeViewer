const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');
const innertube = require('./innertube');

// Skip VA-API hardware video decoding. Older distros ship a libva that's too old
// for Electron's Chromium ("Installed VAAPI version is too old"), which just spams
// errors before falling back to software decoding. Set YTV_ENABLE_VAAPI=1 to try it anyway.
if (process.platform === 'linux' && !process.env.YTV_ENABLE_VAAPI) {
  app.commandLine.appendSwitch('disable-accelerated-video-decode');
  app.commandLine.appendSwitch('disable-features', [
    'VaapiVideoDecoder',
    'VaapiVideoDecodeLinuxGL',
    'VaapiVideoEncoder',
    'AcceleratedVideoDecodeLinuxGL',
    'AcceleratedVideoDecodeLinuxZeroCopyGL'
  ].join(','));
}

function createWindow(uiUrl) {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 760,
    title: 'Linux YouTube Client',
    icon: path.join(__dirname, 'icon.png'), // Optional desktop icon
    backgroundColor: '#0f0f0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  // Open external links (e.g. "Watch on YouTube") in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.loadURL(uiUrl);
}

// YouTube's embed player refuses to play (error 152-x / 153) inside a file:// page,
// because that page has no real web origin. So we serve the UI from a tiny
// localhost-only HTTP server instead, which gives it a normal http://localhost origin.
const SERVED_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/renderer.js': ['renderer.js', 'text/javascript; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png']
};

function startUiServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const entry = SERVED_FILES[new URL(req.url, 'http://localhost').pathname];
      if (!entry) {
        res.writeHead(404).end();
        return;
      }
      fs.readFile(path.join(__dirname, entry[0]), (err, data) => {
        if (err) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-store' }).end(data);
      });
    });
    server.on('error', reject);
    // Port 0 = pick any free port; bound to loopback so nothing outside this machine can reach it.
    server.listen(0, '127.0.0.1', () => resolve(`http://localhost:${server.address().port}/`));
  });
}

function registerIpc() {
  ipcMain.handle('yt:search', (_e, query, type) => {
    if (typeof query !== 'string' || !query.trim()) return { items: [], continuation: null };
    return innertube.search(query.trim(), type === 'playlist' ? 'playlist' : 'video');
  });
  ipcMain.handle('yt:search-more', (_e, token, type) => {
    if (typeof token !== 'string' || !token) return { items: [], continuation: null };
    return innertube.searchMore(token, type === 'playlist' ? 'playlist' : 'video');
  });
  ipcMain.handle('yt:playlist', (_e, id, videoId) => {
    if (typeof id !== 'string' || !/^[\w-]{2,64}$/.test(id)) throw new Error('Bad playlist id');
    return innertube.playlist(id, /^[\w-]{11}$/.test(videoId || '') ? videoId : null);
  });
  ipcMain.handle('yt:playlist-more', (_e, token) => {
    if (typeof token !== 'string' || !token) return { videos: [], continuation: null };
    return innertube.playlistMore(token);
  });
  ipcMain.handle('yt:video-details', (_e, videoId) => {
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)) throw new Error('Bad video id');
    return innertube.videoDetails(videoId);
  });
}

app.whenReady().then(async () => {
  registerIpc();
  const uiUrl = await startUiServer();
  createWindow(uiUrl);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(uiUrl);
  });
});

// Quit the app when all windows are closed (Standard Linux behavior)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
