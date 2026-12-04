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

const openF = {};

function drawLib() {
  const q = $('lsearch').value.toLowerCase();
  const all = S.library || [], l = all.filter((f) => f.name.toLowerCase().includes(q));
  $('libdir').textContent = S.libraryDir || 'Not set';
  $('libcount').textContent = all.length ? `(${all.length})` : '';
  const hue = (s) => [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 360, 0);
  const nice = (n) => n.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim();
  const ini = (n) => nice(n).split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
  const grad = (s) => `background:linear-gradient(135deg,hsl(${hue(s)},55%,34%),hsl(${(hue(s) + 40) % 360},60%,14%))`;
  const hasT = (f) => S.thumbs[f.id] || f.thumb;
  const bgOf = (f) => hasT(f) ? `background-image:url(${S.thumbs[f.id] || S.local + 'thumb/' + f.id})` : grad(f.name);
  const mv = (f) => `<div class="mv" data-play="${f.id}"><div class="th" style="${bgOf(f)}"></div>
      <div class="mi"><div class="mt">${esc(nice(f.name))}</div><div class="ms">${fmt(f.size)}${f.subs && f.subs.length ? ' · CC' : ''}</div></div>
      <button class="alt" data-lcopy="${f.id}" title="Copy link">🔗</button><button class="pbtn">▶ Play</button></div>`;
  const rootN = { kids: {}, movies: [], n: 0, size: 0, cover: null };
  for (const f of l) {
    const chain = [rootN]; let n = rootN;
    if (f.folder) for (const part of f.folder.split(' / ')) { n = n.kids[part] || (n.kids[part] = { kids: {}, movies: [], n: 0, size: 0, cover: null }); chain.push(n); }
    n.movies.push(f);
    for (const c of chain) { c.n++; c.size += f.size; if (!c.cover || (!hasT(c.cover) && hasT(f))) c.cover = f; }
  }
  const keys0 = Object.keys(rootN.kids);
  const walk = (node, p, depth, solo) => Object.keys(node.kids).sort().map((k) => {
    const c = node.kids[k], key = p + '/' + k, sub = Object.keys(c.kids).length;
    const open = q || openF[key] === true || (openF[key] === undefined && solo && depth === 0);
    return `<div class="acc${open ? ' open' : ''}" data-k="${esc(key)}"><button class="ah"><div class="stack"><div class="cover" style="${c.cover && hasT(c.cover) ? bgOf(c.cover) : grad(k)}">${c.cover && hasT(c.cover) ? '' : '📁'}</div></div>
      <div class="fi"><div class="fn">${esc(k)}</div><div class="fm">${c.n} movie${c.n > 1 ? 's' : ''}${sub ? ` · ${sub} folder${sub > 1 ? 's' : ''}` : ''} · ${fmt(c.size)}</div></div><span class="chev"></span></button>
      <div class="ab"><div class="abi"><div class="abp">${walk(c, key, depth + 1, false)}</div></div></div></div>`;
  }).join('') + node.movies.map(mv).join('');
  let out = !keys0.length ? rootN.movies.map(mv).join('') : walk({ kids: rootN.kids, movies: [] }, '', 0, keys0.length === 1 && !rootN.movies.length);
  if (keys0.length && rootN.movies.length) {
    const open = q || openF['/__other'] === true;
    out += `<div class="acc${open ? ' open' : ''}" data-k="/__other"><button class="ah"><div class="stack"><div class="cover" style="${grad('Other')}">🎬</div></div><div class="fi"><div class="fn">Other movies</div><div class="fm">${rootN.movies.length} movie${rootN.movies.length > 1 ? 's' : ''}</div></div><span class="chev"></span></button><div class="ab"><div class="abi"><div class="abp">${rootN.movies.map(mv).join('')}</div></div></div></div>`;
  }
  $('lexp').textContent = '⇅ Expand all';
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
$('libfiles').addEventListener('click', (e) => {
  const hd = e.target.closest('.ah'); if (!hd) return;
  const a = hd.parentNode; openF[a.dataset.k] = a.classList.toggle('open');
});
$('lexp').onclick = () => {
  const all = [...document.querySelectorAll('#libfiles .acc')], anyClosed = all.some((x) => !x.classList.contains('open'));
  all.forEach((x) => { x.classList.toggle('open', anyClosed); openF[x.dataset.k] = anyClosed; });
  $('lexp').textContent = anyClosed ? '⇅ Collapse all' : '⇅ Expand all';
};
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
