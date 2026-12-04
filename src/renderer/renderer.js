const $ = (id) => document.getElementById(id);
const fmt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const icon = (n) => /\.(mp4|mkv|avi|mov|m4v|webm)$/i.test(n) ? '🎞️' : /\.(mp3|m4a|wav)$/i.test(n) ? '🎵' : /\.srt$/i.test(n) ? '💬' : '📄';

let S = { urls: [], files: [], thumbs: {} };

function render(s) {
  s.thumbs = S.thumbs || {};
  S = s;
  const sel = $('urlsel'), cur = sel.value;
  const grp = (label, l) => l.length ? `<optgroup label="${label}">${l.map((u) => `<option>${esc(u)}</option>`).join('')}</optgroup>` : '';
  sel.innerHTML = grp('Basic (HTTP) — works instantly', s.urls) + grp('Secure (HTTPS) — lets phone install the app', s.secureUrls || [])
    || '<option>No network — connect to Wi-Fi</option>';
  if ([...s.urls, ...(s.secureUrls || [])].includes(cur)) sel.value = cur;
  updateQr();
  $('dir').textContent = s.receiveDir;
  $('apk').textContent = (s.apkUrls || [])[0] || 'Connect to Wi-Fi first';
  $('pair').textContent = s.pairCode || '';
  drawFiles();
  drawLib();
  makeThumbs();
}

function updateQr() { const u = $('urlsel').value; if (u.startsWith('http')) api.qr(u).then((d) => ($('qr').src = d)); }

function drawLib() {
  const q = $('lsearch').value.toLowerCase();
  const all = S.library || [], l = all.filter((f) => f.name.toLowerCase().includes(q));
  $('libdir').textContent = S.libraryDir || 'Not set';
  $('libcount').textContent = all.length ? `(${all.length})` : '';
  const hue = (s) => [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 360, 0);
  const nice = (n) => n.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim();
  const ini = (n) => nice(n).split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
  const tile = (f) => `<div class="tile" data-play="${f.id}" data-tid="${f.id}" style="${thumbStyle(f)}">${S.thumbs[f.id] || f.thumb ? '' : `<span class="ini">${esc(ini(f.name))}</span>`}
      <div class="ov"><span class="pb">▶</span></div><button class="lk" data-lcopy="${f.id}" title="Copy link">🔗</button><div class="tt">${esc(nice(f.name))}<small>${fmt(f.size)}</small></div></div>`;
  function thumbStyle(f) {
    return S.thumbs[f.id] || f.thumb
      ? `background-image:url(${S.thumbs[f.id] || S.local + 'thumb/' + f.id})`
      : `background:linear-gradient(135deg,hsl(${hue(f.name)},55%,34%),hsl(${(hue(f.name) + 40) % 360},60%,14%))`;
  }
  const g = {};
  l.forEach((f) => (g[f.folder || 'Movies'] = g[f.folder || 'Movies'] || []).push(f));
  const rows = [];
  if (!q && l.length) rows.push(['🔥 Recently added', l.slice().sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 15)]);
  Object.keys(g).sort().forEach((k) => rows.push(['📁 ' + k, g[k]]));
  const out = rows.map(([t, items]) => `<div class="rowt">${esc(t)} <small>${items.length}</small></div><div class="rail">${items.map(tile).join('')}</div>`).join('');
  $('libfiles').innerHTML = out || `<div class="empty">${all.length ? 'No match.' : 'No videos found in this folder. Click Change… to pick your movies folder.'}</div>`;
  document.querySelectorAll('[data-play]').forEach((b) => (b.onclick = () => {
    const f = all.find((x) => x.id === b.dataset.play);
    $('pn').textContent = f.name; $('v').src = S.local + 'file/' + f.id + '?play=1'; $('player').classList.add('on');
    $('v').onerror = () => toast('This format can\'t play here (try .mp4) — open it on your phone or in VLC', { err: true });
  }));
  document.querySelectorAll('[data-lcopy]').forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); navigator.clipboard.writeText($('urlsel').value + 'file/' + b.dataset.lcopy + '?play=1'); toast('Link copied'); }));
}

function drawFiles() {
  const q = $('search').value.toLowerCase();
  const l = S.files.filter((f) => f.name.toLowerCase().includes(q));
  $('count').textContent = S.files.length ? `(${S.files.length})` : '';
  $('files').innerHTML = l.length
    ? l.map((f) => `<div class="card"><div class="ico">${icon(f.name)}</div><div class="n">${esc(f.name)}<small>${fmt(f.size)}</small></div>
        <button class="alt" data-copy="${f.id}">Copy link</button><button class="alt del" data-del="${f.id}">✕</button></div>`).join('')
    : `<div class="empty">${S.files.length ? 'No match.' : 'Nothing shared yet — drop movies above.'}</div>`;
  document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => render(await api.remove(b.dataset.del))));
  document.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => {
    navigator.clipboard.writeText($('urlsel').value + 'file/' + b.dataset.copy); toast('Link copied');
  }));
}

function toast(msg, opts = {}) {
  const t = document.createElement('div');
  t.className = 'toast' + (opts.err ? ' err' : ''); t.textContent = msg;
  if (opts.path) { t.title = 'Click to show in folder'; t.onclick = () => api.showItem(opts.path); }
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), opts.path ? 6000 : 2500);
}

$('add').onclick = async () => render(await api.addFiles());
$('recv').onclick = () => api.openReceived();
$('urlsel').onchange = updateQr;
$('copy').onclick = () => { navigator.clipboard.writeText($('urlsel').value); toast('Link copied'); };
$('pc').onclick = () => { const v = $('v'); v.pause(); v.removeAttribute('src'); v.load(); $('player').classList.remove('on'); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('pc').click(); });
$('search').oninput = drawFiles;
$('lsearch').oninput = drawLib;
$('libpick').onclick = async () => render(await api.pickLibrary());
$('libopen').onclick = () => api.openLibrary();
document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === t.dataset.t));
}));
$('libref').onclick = async () => { render(await api.refresh()); toast(`Updated · ${S.library.length} movies`); };

// drag & drop with full-window overlay
let depth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('overlay').classList.add('on'); });
document.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('overlay').classList.remove('on'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault(); depth = 0; $('overlay').classList.remove('on');
  if (e.dataTransfer.files.length) { render(await api.addDropped(e.dataTransfer.files)); toast(`Added ${e.dataTransfer.files.length} file(s)`); }
});

// live status: connected devices + combined speed (no per-transfer list)
const prog = {}; let bytes = 0, lastBytes = 0;
api.onTransfer((t) => {
  if (t.type === 'clients') {
    $('dev').textContent = t.count ? `● ${t.count} device${t.count > 1 ? 's' : ''} connected` : '○ No device';
    $('dev').className = 'pill' + (t.count ? ' on' : '');
    return;
  }
  const prev = prog[t.id] || 0; bytes += t.done - prev; prog[t.id] = t.done;
  if (t.finished) {
    delete prog[t.id];
    if (t.error) toast(`Failed: ${t.name}`, { err: true });
    else if (t.dir === 'recv') toast(`✅ Received ${t.name} — click to show`, { path: t.path });
  }
});
setInterval(() => {
  const rate = (bytes - lastBytes) / 0.5; lastBytes = bytes;
  const busy = Object.keys(prog).length > 0;
  $('speed').hidden = !busy;
  if (busy) { $('speed').textContent = `⚡ ${fmt(rate)}/s`; $('speed').className = 'pill sp'; }
}, 500);

// ---- thumbnails: grab a frame from each movie (plays in Chromium: mp4/m4v/mov/webm) and cache it on disk ----
const tried = new Set(); let thumbBusy = false;
function grab(f) {
  return new Promise((res, rej) => {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous'; v.muted = true; v.preload = 'metadata';
    const done = (fn, x) => { clearTimeout(to); v.removeAttribute('src'); v.load(); fn(x); };
    const to = setTimeout(() => done(rej), 20000);
    v.onerror = () => done(rej);
    v.onloadedmetadata = () => { v.currentTime = Math.min(90, Math.max(1, (v.duration || 10) * 0.12)); };
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas'); c.width = 480; c.height = 270;
        const k = Math.max(480 / v.videoWidth, 270 / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
        c.getContext('2d').drawImage(v, (480 - w) / 2, (270 - h) / 2, w, h);
        done(res, c.toDataURL('image/jpeg', 0.8));
      } catch (e) { done(rej); }
    };
    v.src = S.local + 'file/' + f.id + '?play=1';
  });
}
async function makeThumbs() {
  if (thumbBusy || !S.local) return; thumbBusy = true;
  for (const f of [...(S.library || []), ...(S.files || [])]) {
    if (f.thumb || tried.has(f.id) || !/\.(mp4|m4v|mov|webm)$/i.test(f.name)) continue;
    tried.add(f.id);
    try { const d = await grab(f); await api.saveThumb(f.id, d); S.thumbs[f.id] = d; f.thumb = true; drawLib(); } catch (e) { /* keep gradient poster */ }
  }
  thumbBusy = false;
}

api.state().then(render);
