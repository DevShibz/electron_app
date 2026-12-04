const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const QRCode = require('qrcode');
const { ShareServer } = require('./server');

let win, share;

async function createWindow() {
  win = new BrowserWindow({
    width: 900, height: 680, minWidth: 700, minHeight: 520,
    title: 'Movie Share', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  share = new ShareServer({
    receiveDir: path.join(app.getPath('downloads'), 'MovieShare'),
    onEvent: (e) => win && !win.isDestroyed() && win.webContents.send('transfer', e)
  });
  await share.start(8080);
}

async function state() {
  const urls = share.urls();
  const qr = urls[0] ? await QRCode.toDataURL(urls[0], { width: 260, margin: 1 }) : null;
  return { urls, qr, files: share.list(), receiveDir: share.receiveDir };
}

ipcMain.handle('state', state);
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
