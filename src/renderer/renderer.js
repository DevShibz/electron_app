const $ = (id) => document.getElementById(id);
const fmt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const icon = (n) => /\.(mp4|mkv|avi|mov|m4v|webm)$/i.test(n) ? '🎞️' : /\.(mp3|m4a|wav)$/i.test(n) ? '🎵' : /\.srt$/i.test(n) ? '💬' : '📄';

let S = { urls: [], files: [] };

function render(s) {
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
}

function updateQr() { const u = $('urlsel').value; if (u.startsWith('http')) api.qr(u).then((d) => ($('qr').src = d)); }

const openF = {};
document.addEventListener('toggle', (e) => { const d = e.target; if (d.classList && d.classList.contains('acc')) openF[d.dataset.k] = d.open; }, true);

function drawLib() {
  const q = $('lsearch').value.toLowerCase();
  const all = S.library || [], l = all.filter((f) => f.name.toLowerCase().includes(q));
  $('libdir').textContent = S.libraryDir || 'Not set';
  $('libcount').textContent = all.length ? `(${all.length})` : '';
  const rootN = { kids: {}, movies: [], n: 0 };
  for (const f of l) {
    let n = rootN; rootN.n++;
    if (f.folder) for (const part of f.folder.split(' / ')) { n = n.kids[part] || (n.kids[part] = { kids: {}, movies: [], n: 0 }); n.n++; }
    n.movies.push(f);
  }
  const movie = (f) => `<div class="card"><div class="ico">${icon(f.name)}</div><div class="n">${esc(f.name)}<small>${fmt(f.size)}</small></div>
      <button class="play" data-play="${f.id}">▶ Play</button><button class="alt" data-lcopy="${f.id}">Copy link</button></div>`;
  const walk = (node, p) => Object.keys(node.kids).sort().map((k) => {
    const c = node.kids[k], key = p + '/' + k;
    return `<details class="acc" data-k="${esc(key)}"${q || openF[key] ? ' open' : ''}><summary><span class="fn">📁 ${esc(k)}</span><span class="cnt">${c.n}</span></summary><div class="accb">${walk(c, key)}</div></details>`;
  }).join('') + node.movies.map(movie).join('');
  const out = walk(rootN, '');
  $('libfiles').innerHTML = out || `<div class="empty">${all.length ? 'No match.' : 'No videos found in this folder. Click Change… to pick your movies folder.'}</div>`;
  document.querySelectorAll('[data-play]').forEach((b) => (b.onclick = () => {
    const f = all.find((x) => x.id === b.dataset.play);
    $('pn').textContent = f.name; $('v').src = S.local + 'file/' + f.id + '?play=1'; $('player').classList.add('on');
    $('v').onerror = () => toast('This format can\'t play here (try .mp4) — open it on your phone or in VLC', { err: true });
  }));
  document.querySelectorAll('[data-lcopy]').forEach((b) => (b.onclick = () => { navigator.clipboard.writeText($('urlsel').value + 'file/' + b.dataset.lcopy + '?play=1'); toast('Link copied'); }));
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

api.state().then(render);
