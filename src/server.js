const http = require('http');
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
  constructor({ receiveDir, onEvent }) {
    this.files = new Map(); // id -> { id, path, name, size }
    this.receiveDir = receiveDir;
    this.onEvent = onEvent || (() => {});
    this.token = crypto.randomBytes(6).toString('hex');
    this.server = null;
    this.port = 0;
    this._last = {};
  }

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
        this.files.set(id, { id, path: p, name: path.basename(p), size: st.size });
      } catch { /* skip unreadable */ }
    }
  }
  removeFile(id) { this.files.delete(id); }
  list() { return [...this.files.values()].map(({ id, name, size }) => ({ id, name, size })); }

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
      listen(port);
    });
  }

  stop() { return new Promise((r) => this.server ? this.server.close(() => r()) : r()); }

  handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== this.token) { res.writeHead(403); return res.end('Forbidden'); }
    const route = parts[1] || '';

    if (req.method === 'GET' && route === '') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PHONE_PAGE);
    }
    if (req.method === 'GET' && route === 'api') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(this.list()));
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && route === 'file') return this.serveFile(req, res, parts[2]);
    if (req.method === 'POST' && route === 'upload') return this.receive(req, res, url);
    res.writeHead(404); res.end('Not found');
  }

  serveFile(req, res, id) {
    const f = this.files.get(id);
    if (!f || !fs.existsSync(f.path)) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(f.name).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const inline = new URL(req.url, 'http://x').searchParams.get('play') === '1';
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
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
    for (let n = 1; fs.existsSync(dest); n++) dest = path.join(this.receiveDir, `${base} (${n})${ext}`);
    const total = parseInt(req.headers['content-length'] || '0', 10);
    const tid = crypto.randomBytes(4).toString('hex');
    let got = 0;
    req.on('data', (c) => { got += c.length; this.emit({ type: 'progress', dir: 'recv', id: tid, name, done: got, total }); });
    pipeline(req, fs.createWriteStream(dest, { highWaterMark: 4 << 20 }), (err) => {
      this.emit({ type: 'progress', dir: 'recv', id: tid, name, done: got, total, finished: true, error: !!err });
      if (err) { fs.unlink(dest, () => {}); res.writeHead(500); return res.end('Failed'); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
    });
  }
}

const PHONE_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Movie Share</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#0f1115;color:#eee}
header{padding:16px;background:#1a1d24;font-size:20px;font-weight:600}
.item{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #222}
.name{flex:1;word-break:break-all}.size{color:#8a93a3;font-size:13px}
a.btn,button,label.btn{background:#3b82f6;color:#fff;border:0;border-radius:8px;padding:10px 14px;text-decoration:none;font-size:15px}
a.play{background:#10b981}
section{padding:16px}
progress{width:100%}
#empty{padding:24px;color:#8a93a3}
</style></head><body>
<header>🎬 Movie Share</header>
<div id="list"></div>
<section><h3>Send to PC (original quality)</h3>
<label class="btn">Choose files<input id="f" type="file" multiple hidden></label>
<p class="size">Tip (iPhone): after tapping, pick <b>Choose Files</b> (Files app) or, in Photos, tap <b>Options → Current</b> + <b>All Photos Data</b>. This sends the untouched originals; the default can convert/compress videos.</p>
<div id="total"></div><div id="up"></div></section>
<script>
const fmt=n=>n>1e9?(n/1e9).toFixed(2)+' GB':(n/1e6).toFixed(1)+' MB';
fetch('api').then(r=>r.json()).then(l=>{
  const el=document.getElementById('list');
  if(!l.length){el.innerHTML='<div id="empty">No files shared yet.</div>';return}
  el.innerHTML=l.map(f=>'<div class="item"><div class="name">'+f.name.replace(/</g,'&lt;')+'<div class="size">'+fmt(f.size)+'</div></div>'
   +'<a class="btn play" href="file/'+f.id+'?play=1">Play</a><a class="btn" href="file/'+f.id+'" download>Save</a></div>').join('');
});
// Upload queue: 2 at a time. Many parallel uploads over Wi-Fi are slower than a few.
let queue=[],active=0,doneBytes=0,allBytes=0,wake=null;
const MAX=2;
function updTotal(){document.getElementById('total').textContent=allBytes?('Total: '+fmt(doneBytes)+' / '+fmt(allBytes)):''}
function next(){
  while(active<MAX&&queue.length){
    const {file,row}=queue.shift();active++;
    const x=new XMLHttpRequest();x.open('POST','upload?name='+encodeURIComponent(file.name));
    let last=0;
    x.upload.onprogress=p=>{row.querySelector('progress').value=p.loaded/p.total;doneBytes+=p.loaded-last;last=p.loaded;updTotal()};
    const fin=ok=>{row.firstChild.textContent=(ok?'✅ ':'❌ ')+file.name;active--;
      if(ok){doneBytes+=file.size-last;updTotal()}
      if(!queue.length&&!active&&wake){wake.release();wake=null}next()};
    x.onload=()=>fin(x.status===200);x.onerror=()=>fin(false);
    x.send(file);
  }
}
document.getElementById('f').onchange=async e=>{
  try{if(navigator.wakeLock&&!wake)wake=await navigator.wakeLock.request('screen')}catch{}
  for(const file of e.target.files){
    const row=document.createElement('div');row.innerHTML=file.name+'<progress max="1" value="0"></progress>';
    document.getElementById('up').appendChild(row);
    allBytes+=file.size;queue.push({file,row});
  }
  e.target.value='';updTotal();next();
};
</script></body></html>`;

module.exports = { ShareServer, lanAddresses };
