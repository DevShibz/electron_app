const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const QRCode = require('qrcode');
const { ShareServer, lanAddresses } = require('./server');

const fs = require('fs');
let win, share, tray, quitting = false;
const startHidden = process.argv.includes('--hidden');
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { return {}; } };
const saveCfg = (c) => { try { fs.writeFileSync(cfgFile(), JSON.stringify(c)); } catch {} };

async function createWindow() {
  win = new BrowserWindow({
    width: 900, height: 680, minWidth: 700, minHeight: 520,
    title: 'Movie Share', autoHideMenuBar: true, show: !startHidden,
    icon: path.join(__dirname, 'assets', 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Closing the window keeps the server running in the system tray
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });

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

// ---- run in background + start with Windows ----
function autostartOn() { return app.getLoginItemSettings().openAtLogin; }
function setAutostart(on) {
  if (!app.isPackaged) return; // dev runs (npm start) can't register a proper login item
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  saveCfg({ ...readCfg(), autostart: on });
}
function showWindow() { if (win) { win.show(); win.focus(); } }
function buildTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon-192.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Movie Share — running');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Open Movie Share', click: showWindow },
    { label: 'Start with Windows', type: 'checkbox', checked: autostartOn(), enabled: app.isPackaged, click: (i) => { setAutostart(i.checked); tray.setContextMenu(menu()); } },
    { type: 'separator' },
    { label: 'Quit (stops sharing)', click: () => { quitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu());
  tray.on('click', showWindow);
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', showWindow);
  app.whenReady().then(async () => {
    await createWindow();
    buildTray();
    // First run of the installed app: start with Windows by default (can be switched off in the tray menu)
    const cfg = readCfg();
    if (app.isPackaged && cfg.autostart === undefined) setAutostart(true);
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { /* stay alive in the tray */ });
  app.on('will-quit', async () => { if (share) await share.stop(); });
}
