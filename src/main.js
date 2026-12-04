const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const QRCode = require('qrcode');
const { ShareServer, lanAddresses } = require('./server');

const fs = require('fs');
let win, share;
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { return {}; } };
const saveCfg = (c) => { try { fs.writeFileSync(cfgFile(), JSON.stringify(c)); } catch {} };

async function createWindow() {
  win = new BrowserWindow({
    width: 900, height: 680, minWidth: 700, minHeight: 520,
    title: 'Movie Share', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const cfg0 = readCfg();
  if (!cfg0.token) cfg0.token = require('crypto').randomBytes(6).toString('hex');
  if (!cfg0.pair) cfg0.pair = String(100000 + require('crypto').randomInt(900000));
  saveCfg(cfg0);
  share = new ShareServer({
    token: cfg0.token,
    thumbsDir: path.join(app.getPath('userData'), 'thumbs'),
    pairCode: cfg0.pair,
    receiveDir: path.join(app.getPath('downloads'), 'MovieShare'),
    onEvent: (e) => win && !win.isDestroyed() && win.webContents.send('transfer', e)
  });
  // Default movies folder: saved choice, else the user's Videos folder
  const cfg = readCfg();
  share.setLibrary(cfg.libraryDir || app.getPath('videos'));
  await share.start(8080);
  try { const { ensureCerts } = require('./certs'); await share.startHttps(ensureCerts(path.join(app.getPath('userData'), 'certs'), lanAddresses()), 8443); }
  catch (e) { console.error('HTTPS disabled:', e.message); }
}

async function state() {
  const urls = share.urls();
  const qr = urls[0] ? await QRCode.toDataURL(urls[0], { width: 260, margin: 1 }) : null;
  return { pairCode: share.pairCode, apkUrls: lanAddresses().map((ip) => `http://${ip}:${share.port}/tv.apk`), secureUrls: share.secureUrls(), local: `http://127.0.0.1:${share.port}/${share.token}/`, urls, qr, files: share.list(), receiveDir: share.receiveDir, libraryDir: share.libDir, library: share.libraryList() };
}

ipcMain.handle('state', state);
ipcMain.handle('qr', (_e, url) => QRCode.toDataURL(url, { width: 260, margin: 1 }));
ipcMain.handle('pick-library', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: share.libDir || undefined });
  if (!r.canceled && r.filePaths[0]) { share.setLibrary(r.filePaths[0]); saveCfg({ ...readCfg(), libraryDir: r.filePaths[0] }); }
  return state();
});
ipcMain.handle('save-thumb', (_e, id, dataUrl) => {
  if (!/^[a-f0-9]{10}$/.test(id) || !/^data:image\/jpeg;base64,/.test(dataUrl)) return false;
  fs.mkdirSync(share.thumbsDir, { recursive: true });
  fs.writeFileSync(path.join(share.thumbsDir, id + '.jpg'), Buffer.from(dataUrl.split(',')[1], 'base64'));
  return true;
});
ipcMain.handle('refresh', () => { share.setLibrary(share.libDir); return state(); });
ipcMain.handle('open-library', () => share.libDir && shell.openPath(share.libDir));
ipcMain.handle('add-files', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Movies', extensions: ['mp4', 'mkv', 'avi', 'mov', 'm4v', 'webm', 'srt'] }, { name: 'All files', extensions: ['*'] }]
  });
  if (!r.canceled) share.addFiles(r.filePaths);
  return state();
});
ipcMain.handle('add-dropped', async (_e, paths) => { share.addFiles(paths); return state(); });
ipcMain.handle('remove', async (_e, id) => { share.removeFile(id); return state(); });
ipcMain.handle('show-item', (_e, f) => shell.showItemInFolder(f));
ipcMain.handle('open-received', () => { require('fs').mkdirSync(share.receiveDir, { recursive: true }); shell.openPath(share.receiveDir); });

app.whenReady().then(createWindow);
app.on('window-all-closed', async () => { if (share) await share.stop(); app.quit(); });
