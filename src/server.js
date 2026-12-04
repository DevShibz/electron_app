const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pipeline } = require('stream');

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm',
  '.avi': 'video/x-msvideo', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.srt': 'text/plain',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.pdf': 'application/pdf'
};

const SUB_RE = /\.(srt|vtt|ass|ssa)$/i;

function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}

function toVtt(text, ext) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT/.test(text)) return text;
  if (/^\.(ass|ssa)$/i.test(ext)) {
    let idx = { s: 1, e: 2, t: 9 }, out = 'WEBVTT\n\n';
    const ts = (t) => { const m = /(\d+):(\d\d):(\d\d)[.:](\d+)/.exec(t.trim()); return m ? `${m[1].padStart(2, '0')}:${m[2]}:${m[3]}.${m[4].padEnd(3, '0').slice(0, 3)}` : '00:00:00.000'; };
    for (const line of text.split('\n')) {
      if (/^Format:/i.test(line) && /Start/i.test(line) && /Text/i.test(line)) {
        const cols = line.slice(7).split(',').map((c) => c.trim().toLowerCase());
        idx = { s: cols.indexOf('start'), e: cols.indexOf('end'), t: cols.indexOf('text') };
      } else if (/^Dialogue:/i.test(line)) {
        const parts = line.slice(9).split(',');
        const body = parts.slice(idx.t).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim();
        if (body) out += `${ts(parts[idx.s])} --> ${ts(parts[idx.e])}\n${body}\n\n`;
      }
    }
    return out;
  }
  return 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  // Prefer private ranges typical for home Wi-Fi
  out.sort((a, b) => score(b) - score(a));
  return out;
  function score(ip) { return ip.startsWith('192.168.') ? 2 : ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : 0; }
}

class ShareServer {
  constructor({ receiveDir, onEvent, token, pairCode, thumbsDir }) {
    this.thumbsDir = thumbsDir || null;
    this.files = new Map(); // id -> { id, path, name, size }
    this.receiveDir = receiveDir;
    this.onEvent = onEvent || (() => {});
    this.token = token || crypto.randomBytes(6).toString('hex');
    this.pairCode = pairCode || String(100000 + crypto.randomInt(900000));
    this._fails = [];
    this.httpsPort = 0;
    this.caPem = null;
    this.subMap = new Map(); // id -> absolute path of a subtitle file
    this.server = null;
    this.port = 0;
    this._last = {};
    this.clients = new Map();
    this.libDir = null;
    this.libMap = new Map(); // id -> { id, path, name, size, folder }
    this._libAt = 0;
  }

  // Subtitle files next to a video: "Movie.srt", "Movie.en.srt", "Movie_fr.vtt" ...
  subsFor(videoName, dir, siblingNames) {
    const base = path.parse(videoName).name.toLowerCase();
    const out = [];
    for (const sn of siblingNames) {
      if (!SUB_RE.test(sn)) continue;
      const sb = path.parse(sn).name.toLowerCase();
      if (sb !== base && !(sb.startsWith(base) && /^[._\- ]/.test(sb.slice(base.length)))) continue;
      const full = path.join(dir, sn);
      const id = crypto.createHash('sha1').update(full).digest('hex').slice(0, 10);
      this.subMap.set(id, full);
      const label = sb.slice(base.length).replace(/^[._\- ]+/, '') || 'Subtitles';
      out.push({ id, label, lang: /^[a-z]{2,3}$/.test(label) ? label : '' });
    }
    return out;
  }

  setLibrary(dir) { this.libDir = dir || null; this._libAt = 0; this.libMap = new Map(); }

  // Recursively scan the default movies folder (cached a few seconds)
  library() {
    if (!this.libDir) return [];
    if (Date.now() - this._libAt < 60000) return [...this.libMap.values()];
    const VID = /\.(mp4|m4v|mov|mkv|avi|webm|wmv|flv|ts|mpg|mpeg)$/i;
    const map = new Map();
    const walk = (dir, depth) => {
      let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      const names = ents.filter((x) => x.isFile()).map((x) => x.name);
      for (const e of ents) {
        if (map.size >= 5000) return;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 6 && !e.name.startsWith('.')) walk(full, depth + 1); }
        else if (e.isFile() && VID.test(e.name)) {
          try {
            const id = crypto.createHash('sha1').update(full).digest('hex').slice(0, 10);
            map.set(id, { id, path: full, mtime: fs.statSync(full).mtimeMs, name: e.name, subs: this.subsFor(e.name, dir, names), size: fs.statSync(full).size, folder: path.relative(this.libDir, dir).split(path.sep).join(' / ') });
          } catch { /* skip */ }
        }
      }
    };
    walk(this.libDir, 0);
    this.libMap = map; this._libAt = Date.now();
    return [...map.values()];
  }
  hasThumb(id) { return !!this.thumbsDir && fs.existsSync(path.join(this.thumbsDir, id + '.jpg')); }
  libraryList() { return this.library().map(({ id, name, size, folder, subs, mtime }) => ({ id, name, size, folder, subs, mtime, thumb: this.hasThumb(id) })).sort((a, b) => (a.folder + a.name).localeCompare(b.folder + b.name)); }


  emit(e) {
    // Throttle progress IPC (it floods the UI thread and slows transfers)
    const now = Date.now();
    if (!e.finished && now - (this._last[e.id] || 0) < 250) return;
    this._last[e.id] = now;
    if (e.finished) delete this._last[e.id];
    this.onEvent(e);
  }

  addFiles(paths) {
    for (const p of paths) {
      try {
        const st = fs.statSync(p);
        if (!st.isFile()) continue;
        const id = crypto.createHash('sha1').update(p).digest('hex').slice(0, 10);
        let names = []; try { names = fs.readdirSync(path.dirname(p)); } catch {}
        this.files.set(id, { id, path: p, name: path.basename(p), size: st.size, subs: this.subsFor(path.basename(p), path.dirname(p), names) });
      } catch { /* skip unreadable */ }
    }
  }
  removeFile(id) { this.files.delete(id); }
  list() { return [...this.files.values()].map(({ id, name, size, subs }) => ({ id, name, size, subs, thumb: this.hasThumb(id) })); }

  secureUrls() {
    return this.httpsPort ? lanAddresses().map((ip) => `https://${ip}:${this.httpsPort}/${this.token}/`) : [];
  }

  // HTTPS listener (same handler) so browsers allow "Install app" / service worker
  startHttps(tls, port = 8443) {
    return new Promise((resolve) => {
      this.caPem = tls.ca;
      this.httpsServer = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => this.handle(req, res));
      this.httpsServer.requestTimeout = 0; this.httpsServer.timeout = 0;
      this.httpsServer.on('connection', (sock) => sock.setNoDelay(true));
      let tries = 0;
      const listen = (p) => {
        this.httpsServer.once('error', (e) => { if (e.code === 'EADDRINUSE' && tries++ < 20) listen(p + 1); else resolve(0); });
        this.httpsServer.listen(p, '0.0.0.0', () => { this.httpsPort = this.httpsServer.address().port; resolve(this.httpsPort); });
      };
      listen(port);
    });
  }

  urls() {
    return lanAddresses().map((ip) => `http://${ip}:${this.port}/${this.token}/`);
  }

  start(port = 8080) {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.handle(req, res));
      this.server.on('connection', (sock) => sock.setNoDelay(true));
      this.server.requestTimeout = 0; // allow very long transfers
      this.server.timeout = 0;
      let tries = 0;
      const listen = (p) => {
        this.server.once('error', (e) => {
          if (e.code === 'EADDRINUSE' && tries++ < 20) listen(p + 1); else reject(e);
        });
        this.server.listen(p, '0.0.0.0', () => { this.port = this.server.address().port; resolve(this.port); });
      };
      this.timer = setInterval(() => {
        const n = [...this.clients.values()].filter((t) => Date.now() - t < 60000).length;
        this.onEvent({ type: 'clients', count: n });
      }, 3000);
      listen(port);
    });
  }

  stop() { clearInterval(this.timer); if (this.httpsServer) this.httpsServer.close(); return new Promise((r) => this.server ? this.server.close(() => r()) : r()); }

  handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    // --- unauthenticated routes used by the Android TV app ---
    if (parts[0] === 'hello') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end('{"app":"movieshare"}');
    }
    if (parts[0] === 'pair') {
      const now = Date.now();
      this._fails = this._fails.filter((t) => now - t < 60000);
      if (this._fails.length >= 8) { res.writeHead(429); return res.end('Too many attempts'); }
      if (url.searchParams.get('code') !== this.pairCode) { this._fails.push(now); res.writeHead(403); return res.end('Wrong code'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ path: `/${this.token}/` }));
    }
    if (parts[0] === 'tv.apk') {
      const apk = path.join(__dirname, 'assets', 'MovieShare-TV.apk');
      if (!fs.existsSync(apk)) { res.writeHead(404); return res.end('TV app not built'); }
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': fs.statSync(apk).size, 'Content-Disposition': 'attachment; filename="MovieShare-TV.apk"' });
      return fs.createReadStream(apk).pipe(res);
    }
    if (parts[0] !== this.token) { res.writeHead(403); return res.end('Forbidden'); }
    const route = parts[1] || '';
    this.clients.set(req.socket.remoteAddress, Date.now());

    if (req.method === 'GET' && route === '') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PHONE_PAGE.replace('__HTTPS_PORT__', String(this.httpsPort)));
    }
    if (req.method === 'GET' && route === 'api') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(this.list()));
    }
    if (req.method === 'GET' && route === 'sub') {
      const sp = this.subMap.get(parts[2]);
      if (!sp) { res.writeHead(404); return res.end('Not found'); }
      try {
        const vtt = toVtt(decodeText(fs.readFileSync(sp)), path.extname(sp));
        res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(vtt);
      } catch { res.writeHead(500); return res.end('Error'); }
    }
    if (req.method === 'GET' && route === 'manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
      return res.end(JSON.stringify({
        name: 'Movie Share', short_name: 'Movie Share', start_url: './', scope: './', display: 'standalone',
        background_color: '#0f1115', theme_color: '#0f1115',
        icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
                { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
      }));
    }
    if (req.method === 'GET' && route === 'sw.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Service-Worker-Allowed': './' });
      return res.end(SW);
    }
    if (req.method === 'GET' && /^(icon-192|icon-512|apple-touch-icon)\.png$/.test(route)) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
      return fs.createReadStream(path.join(__dirname, 'assets', route)).pipe(res);
    }
    if (req.method === 'GET' && route === 'ca.crt' && this.caPem) {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="MovieShare-CA.crt"' });
      return res.end(this.caPem);
    }
    if (req.method === 'GET' && route === 'thumb' && /^[a-f0-9]{10}$/.test(parts[2] || '') && this.hasThumb(parts[2])) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' });
      return fs.createReadStream(path.join(this.thumbsDir, parts[2] + '.jpg')).pipe(res);
    }
    if (req.method === 'GET' && route === 'ping') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && route === 'library') {
      if (url.searchParams.get('refresh')) this._libAt = 0;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(this.libraryList()));
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && route === 'file') return this.serveFile(req, res, parts[2]);
    if (req.method === 'POST' && route === 'upload') return this.receive(req, res, url);
    res.writeHead(404); res.end('Not found');
  }

  serveFile(req, res, id) {
    const f = this.files.get(id) || this.libMap.get(id);
    if (!f || !fs.existsSync(f.path)) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(f.name).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const inline = new URL(req.url, 'http://x').searchParams.get('play') === '1';
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`
    };
    let start = 0, end = f.size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      if (m[1] === '') { start = Math.max(0, f.size - parseInt(m[2], 10)); }
      else { start = parseInt(m[1], 10); if (m[2]) end = Math.min(end, parseInt(m[2], 10)); }
      if (start > end || start >= f.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${f.size}` }); return res.end();
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${f.size}`;
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();

    const tid = crypto.randomBytes(4).toString('hex');
    let sent = 0;
    const total = end - start + 1;
    const stream = fs.createReadStream(f.path, { start, end, highWaterMark: 1 << 20 });
    stream.on('data', (c) => { sent += c.length; this.emit({ type: 'progress', dir: 'send', id: tid, name: f.name, done: sent, total }); });
    pipeline(stream, res, (err) => this.emit({ type: 'progress', dir: 'send', id: tid, name: f.name, done: sent, total, finished: true, error: !!err && sent < total }));
  }

  receive(req, res, url) {
    const name = path.basename(url.searchParams.get('name') || `upload-${Date.now()}`).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    fs.mkdirSync(this.receiveDir, { recursive: true });
    let dest = path.join(this.receiveDir, name);
    const { name: base, ext } = path.parse(name);
    // Atomically reserve a unique filename (concurrent same-name uploads must not collide)
    let fd;
    for (let n = 1; ; n++) {
      try { fd = fs.openSync(dest, 'wx'); break; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        dest = path.join(this.receiveDir, `${base} (${n})${ext}`);
      }
    }
    const total = parseInt(req.headers['content-length'] || '0', 10);
    const tid = crypto.randomBytes(4).toString('hex');
    let got = 0;
    req.on('data', (c) => { got += c.length; this.emit({ type: 'progress', dir: 'recv', id: tid, name, done: got, total }); });
    pipeline(req, fs.createWriteStream(dest, { fd, highWaterMark: 4 << 20 }), (err) => {
      this.emit({ type: 'progress', dir: 'recv', id: tid, name, done: got, total, finished: true, error: !!err, path: dest });
      if (err) { fs.unlink(dest, () => {}); res.writeHead(500); return res.end('Failed'); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
    });
  }
}

const PHONE_PAGE = fs.readFileSync(path.join(__dirname, 'phone.html'), 'utf8');

const SW = `const C='ms-shell-v1';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(self.clients.claim())});
self.addEventListener('fetch',e=>{
  if(e.request.mode==='navigate'){
    e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(C).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request).then(r=>r||new Response('<h2 style="font-family:sans-serif;text-align:center;margin-top:30vh">Open Movie Share on your PC and connect to the same Wi-Fi.</h2>',{headers:{'Content-Type':'text/html'}}))));
  }
});`;

module.exports = { ShareServer, lanAddresses };
