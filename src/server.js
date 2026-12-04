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
    this.clients = new Map();
    this.libDir = null;
    this.libMap = new Map(); // id -> { id, path, name, size, folder }
    this._libAt = 0;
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
      for (const e of ents) {
        if (map.size >= 5000) return;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 6 && !e.name.startsWith('.')) walk(full, depth + 1); }
        else if (e.isFile() && VID.test(e.name)) {
          try {
            const id = crypto.createHash('sha1').update(full).digest('hex').slice(0, 10);
            map.set(id, { id, path: full, name: e.name, size: fs.statSync(full).size, folder: path.relative(this.libDir, dir).split(path.sep).join(' / ') });
          } catch { /* skip */ }
        }
      }
    };
    walk(this.libDir, 0);
    this.libMap = map; this._libAt = Date.now();
    return [...map.values()];
  }
  libraryList() { return this.library().map(({ id, name, size, folder }) => ({ id, name, size, folder })).sort((a, b) => (a.folder + a.name).localeCompare(b.folder + b.name)); }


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
      this.timer = setInterval(() => {
        const n = [...this.clients.values()].filter((t) => Date.now() - t < 60000).length;
        this.onEvent({ type: 'clients', count: n });
      }, 3000);
      listen(port);
    });
  }

  stop() { clearInterval(this.timer); return new Promise((r) => this.server ? this.server.close(() => r()) : r()); }

  handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== this.token) { res.writeHead(403); return res.end('Forbidden'); }
    const route = parts[1] || '';
    this.clients.set(req.socket.remoteAddress, Date.now());

    if (req.method === 'GET' && route === '') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PHONE_PAGE);
    }
    if (req.method === 'GET' && route === 'api') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(this.list()));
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

const PHONE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0f1115">
<title>Movie Share</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
:root{--bg:#0f1115;--card:#1a1d24;--line:#262b36;--tx:#eef0f5;--mut:#8a93a3;--blue:#3b82f6;--green:#10b981;--red:#ef4444}
@media (prefers-color-scheme:light){:root{--bg:#f4f5f8;--card:#fff;--line:#e3e5ea;--tx:#111;--mut:#667085}}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--tx);
 padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
.wrap{max-width:760px;margin:0 auto}
header{position:sticky;top:0;z-index:5;background:var(--card);padding:max(12px,env(safe-area-inset-top)) 16px 0;box-shadow:0 1px 0 var(--line)}
.top{display:flex;align-items:center;justify-content:space-between;font-size:clamp(18px,5vw,22px);font-weight:700}
.rf{background:var(--blue);color:#fff;border:0;border-radius:8px;padding:7px 12px;font-size:14px;font-weight:600;margin-right:6px}.rf.spin{opacity:.6}
.dot{font-size:12px;font-weight:500;color:var(--green)}.dot.off{color:var(--red)}
.tabs{display:flex;margin-top:8px}
.tab{flex:1;text-align:center;padding:12px 0;font-size:15px;font-weight:600;color:var(--mut);border-bottom:3px solid transparent;cursor:pointer}
.tab.on{color:var(--blue);border-color:var(--blue)}
.pane{display:none;padding:14px 16px 40px}.pane.on{display:block}
input.s{width:100%;padding:12px 14px;font-size:16px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--tx);margin-bottom:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.ico{width:46px;height:46px;border-radius:10px;background:#3b82f622;display:grid;place-items:center;font-size:24px;flex:none}
.name{flex:1 1 150px;min-width:0;word-break:break-word;font-size:15px;font-weight:500}
.size{color:var(--mut);font-size:13px;margin-top:2px;font-weight:400}
.acts{display:flex;gap:8px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:72px;padding:0 16px;border:0;border-radius:10px;background:var(--blue);color:#fff;font-size:15px;font-weight:600;text-decoration:none;cursor:pointer}
.btn.g{background:var(--green)}.btn.x{background:#7f8796;min-width:44px;padding:0 10px}
.btn:active{transform:scale(.96)}
@media (max-width:420px){.acts{width:100%}.acts .btn{flex:1}}
.pick{display:block;text-align:center;border:2px dashed var(--blue);border-radius:16px;padding:34px 16px;color:var(--blue);font-size:18px;font-weight:700;cursor:pointer;background:#3b82f610}
.tip{color:var(--mut);font-size:13px;line-height:1.5;margin:12px 0}
.bar{height:8px;border-radius:4px;background:var(--line);overflow:hidden;margin-top:8px;width:100%}
.bar i{display:block;height:100%;width:0;background:var(--blue);transition:width .2s}
.bar i.ok{background:var(--green)}.bar i.bad{background:var(--red)}
.meta{display:flex;justify-content:space-between;color:var(--mut);font-size:12px;margin-top:4px;width:100%}
.grp{color:var(--mut);font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin:16px 2px 8px}
.empty{text-align:center;color:var(--mut);padding:40px 10px}
#total{position:sticky;bottom:8px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin-top:12px;display:none;font-size:14px}
#player{position:fixed;inset:0;background:#000e;z-index:20;display:none;flex-direction:column;justify-content:center}
#player.on{display:flex}
#player video{width:100%;max-height:80vh;background:#000}
#player .pt{color:#fff;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px}
#toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#111;color:#fff;padding:10px 16px;border-radius:20px;font-size:14px;opacity:0;pointer-events:none;transition:opacity .25s;z-index:30}
#toast.on{opacity:1}
</style></head><body>
<header><div class="wrap">
 <div class="top"><span>🎬 Movie Share</span><span><button class="rf" id="rf" title="Refresh">↻ Refresh</button> <span class="dot" id="conn">● Connected</span></span></div>
 <div class="tabs"><div class="tab on" data-t="lib">🎬 Library</div><div class="tab" data-t="get">⬇ Shared</div><div class="tab" data-t="send">⬆ To PC</div></div>
</div></header>
<div class="wrap">
 <div class="pane on" id="lib">
  <input class="s" id="lq" type="search" placeholder="Search library…" autocomplete="off">
  <div id="llist"></div>
 </div>
 <div class="pane" id="get">
  <input class="s" id="q" type="search" placeholder="Search movies…" autocomplete="off">
  <div id="list"></div>
 </div>
 <div class="pane" id="send">
  <label class="pick">＋ Choose files to send<input id="f" type="file" multiple hidden></label>
  <p class="tip"><b>Original quality (iPhone):</b> pick <b>Choose Files</b> (Files app), or in Photos tap <b>Options → Current</b> and turn on <b>All Photos Data</b>. The default can compress videos.</p>
  <div id="up"></div>
  <div id="total"></div>
 </div>
</div>
<div id="player"><div class="pt"><span id="pn" style="word-break:break-word"></span><button class="btn x" id="pc">✕</button></div><video id="v" controls playsinline></video></div>
<div id="toast"></div>
<script>
var $=function(i){return document.getElementById(i)};
function fmt(n){return n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(1)+' MB':Math.max(1,Math.round(n/1e3))+' KB'}
function esc(s){return s.replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function toast(m){var t=$('toast');t.textContent=m;t.className='on';clearTimeout(t._h);t._h=setTimeout(function(){t.className=''},2200)}
function icon(n){return /\.(mp4|mkv|avi|mov|m4v|webm)$/i.test(n)?'🎞️':/\.(mp3|m4a|wav)$/i.test(n)?'🎵':/\.(jpg|jpeg|png|heic)$/i.test(n)?'🖼️':/\.srt$/i.test(n)?'💬':'📄'}
// tabs
document.querySelectorAll('.tab').forEach(function(t){t.onclick=function(){
  document.querySelectorAll('.tab').forEach(function(x){x.classList.toggle('on',x===t)});
  document.querySelectorAll('.pane').forEach(function(p){p.classList.toggle('on',p.id===t.dataset.t)})}});
// file list (auto-refreshes so files added on the PC appear live)
var files=[],lib=[];
function cards(items,q,grouped){
  var l=items.filter(function(f){return f.name.toLowerCase().indexOf(q)>-1});
  if(!l.length)return '';
  var out='',g=null;
  l.forEach(function(f){
    if(grouped&&f.folder!==g){g=f.folder;out+='<div class="grp">📁 '+esc(g||'Movies')+'</div>'}
    var vid=/\.(mp4|m4v|mov|webm)$/i.test(f.name);
    out+='<div class="card"><div class="ico">'+icon(f.name)+'</div><div class="name">'+esc(f.name)+'<div class="size">'+fmt(f.size)+'</div></div><div class="acts">'
     +'<button class="btn g" data-p="'+f.id+'">▶ '+(vid?'Play':'Try')+'</button>'
     +'<a class="btn" href="file/'+f.id+'" download>Save</a></div></div>'});
  return out;
}
function draw(){
  var h=cards(files,$('q').value.toLowerCase(),false);
  $('list').innerHTML=h||'<div class="empty">'+(files.length?'No match.':'No files shared yet.<br>Add movies in the PC app.')+'</div>';
  var hl=cards(lib,$('lq').value.toLowerCase(),true);
  $('llist').innerHTML=hl||'<div class="empty">'+(lib.length?'No match.':'Library is empty.<br>Choose a movies folder in the PC app.')+'</div>';
  document.querySelectorAll('[data-p]').forEach(function(b){b.onclick=function(){
    var f=files.concat(lib).filter(function(x){return x.id===b.dataset.p})[0];
    $('pn').textContent=f.name;$('v').src='file/'+f.id+'?play=1';$('player').className='on';$('v').play().catch(function(){})}});
}
$('q').oninput=draw;$('lq').oninput=draw;
$('pc').onclick=function(){var v=$('v');v.pause();v.removeAttribute('src');v.load();$('player').className=''};
function load(manual){
  var rf=$('rf');rf.classList.add('spin');
  Promise.all([fetch('api').then(function(r){return r.json()}),fetch('library?refresh=1').then(function(r){return r.json()})]).then(function(r){
    $('conn').textContent='● Connected';$('conn').className='dot';
    files=r[0];lib=r[1];draw();if(manual)toast('Updated · '+lib.length+' movies');
  }).catch(function(){$('conn').textContent='● Offline';$('conn').className='dot off'}).then(function(){rf.classList.remove('spin')})}
$('rf').onclick=function(){load(true)};
load();
// light keep-alive only (no file scanning) so the PC app knows this phone is connected
setInterval(function(){fetch('ping').then(function(){$('conn').textContent='● Connected';$('conn').className='dot'}).catch(function(){$('conn').textContent='● Offline';$('conn').className='dot off'})},30000);
// uploads: 2 at a time, per-file progress/speed/cancel
var queue=[],active=0,doneB=0,allB=0,wake=null,MAX=2;
function updTotal(){var t=$('total');if(!allB){t.style.display='none';return}t.style.display='block';
  t.innerHTML='<b>Total:</b> '+fmt(doneB)+' / '+fmt(allB)+'<div class="bar"><i style="width:'+(doneB/allB*100)+'%"></i></div>'}
function next(){
  while(active<MAX&&queue.length){(function(job){
    var file=job.file,row=job.row,bar=row.querySelector('i'),sp=row.querySelector('.sp'),st=row.querySelector('.st'),can=row.querySelector('button');
    active++;var x=new XMLHttpRequest(),last=0,t0=Date.now(),finished=false;
    x.open('POST','upload?name='+encodeURIComponent(file.name));
    x.upload.onprogress=function(p){doneB+=p.loaded-last;last=p.loaded;bar.style.width=(p.loaded/p.total*100)+'%';
      sp.textContent=fmt(p.loaded/Math.max(.5,(Date.now()-t0)/1000))+'/s';st.textContent=Math.round(p.loaded/p.total*100)+'%';updTotal()};
    function fin(ok,msg){if(finished)return;finished=true;active--;
      if(ok){doneB+=file.size-last;bar.style.width='100%'}else{allB-=file.size-last;doneB-=last}
      bar.className=ok?'ok':'bad';st.textContent=msg;sp.textContent='';can.style.display='none';
      if(ok)toast('✅ Sent '+file.name);updTotal();
      if(!queue.length&&!active&&wake){wake.release();wake=null}next()}
    x.onload=function(){fin(x.status===200,x.status===200?'Done ✓':'Failed')};
    x.onerror=function(){fin(false,'Failed')};
    can.onclick=function(){x.abort();fin(false,'Cancelled')};
    x.send(file)})(queue.shift())}
}
$('f').onchange=async function(e){
  try{if(navigator.wakeLock&&!wake)wake=await navigator.wakeLock.request('screen')}catch(_){}
  Array.prototype.forEach.call(e.target.files,function(file){
    var row=document.createElement('div');row.className='card';
    row.innerHTML='<div class="ico">'+icon(file.name)+'</div><div class="name">'+esc(file.name)+'<div class="size">'+fmt(file.size)+'</div></div><button class="btn x">✕</button>'
     +'<div style="width:100%"><div class="bar"><i></i></div><div class="meta"><span class="st">Waiting…</span><span class="sp"></span></div></div>';
    $('up').appendChild(row);allB+=file.size;
    queue.push({file:file,row:row})});
  e.target.value='';updTotal();next()};
</script></body></html>`;

module.exports = { ShareServer, lanAddresses };
