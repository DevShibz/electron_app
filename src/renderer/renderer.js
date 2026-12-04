const $ = (id) => document.getElementById(id);
const fmt = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(1) + ' MB');
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function render(s) {
  if (s.qr) $('qr').src = s.qr;
  $('urls').innerHTML = s.urls.length ? s.urls.map(esc).join('<br>') : 'No network found. Connect to Wi-Fi.';
  $('dir').textContent = s.receiveDir;
  $('files').innerHTML = s.files.length
    ? s.files.map((f) => `<li><span class="n">${esc(f.name)}</span><span class="s">${fmt(f.size)}</span><button data-id="${f.id}">Remove</button></li>`).join('')
    : '<li><span class="s">Nothing shared yet.</span></li>';
  document.querySelectorAll('#files button').forEach((b) => (b.onclick = async () => render(await api.remove(b.dataset.id))));
}

$('add').onclick = async () => render(await api.addFiles());
$('recv').onclick = () => api.openReceived();
const drop = $('drop');
['dragenter', 'dragover'].forEach((e) => document.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((e) => document.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove('over'); }));
document.addEventListener('drop', async (ev) => render(await api.addDropped(ev.dataTransfer.files)));

const rows = {};
api.onTransfer((t) => {
  let r = rows[t.id];
  if (!r) {
    r = rows[t.id] = document.createElement('div'); r.className = 't';
    r.innerHTML = '<div class="l"></div><progress max="1"></progress>';
    $('transfers').prepend(r);
  }
  const arrow = t.dir === 'send' ? '⬆ Sending' : '⬇ Receiving';
  r.querySelector('.l').textContent = `${t.finished ? (t.error ? '❌' : '✅') : arrow} ${t.name}`;
  r.querySelector('progress').value = t.total ? t.done / t.total : 0;
});

api.state().then(render);
