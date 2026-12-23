'use strict';
/* Stratum's tablet: a screen next to the server that is always on. The left side is for people (the time, how things are,
   what needs a look), the right side for the machine. Tap a tile for its details. Uses the building blocks in ui.js. */

const html = document.documentElement, ROOT = $('#root');
const TOKEN_KEY = 'stratum.panel.token', PREF_KEY = 'stratum.panel.prefs';
// A Stratum TV (Raspberry Pi) opens /panel#tv=TOKEN: keep the token, then hide it from the address bar.
if (/^#tv=/.test(location.hash)) { localStorage.setItem(TOKEN_KEY, decodeURIComponent(location.hash.slice(4))); history.replaceState(null, '', location.pathname); }
let token = localStorage.getItem(TOKEN_KEY) || '';
let prefs = {night: 'dim', speak: false, nowfull: false, full: false};
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch (e) {}
if (typeof prefs.dim === 'boolean') { prefs.night = prefs.dim ? 'dim' : 'off'; delete prefs.dim; }  // older setting
const FS = {can: !!(document.fullscreenEnabled || document.webkitFullscreenEnabled), on: () => !!(document.fullscreenElement || document.webkitFullscreenElement), seen: 0};   // full screen
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) {} };
let mode = '', DATA = null, lastOk = 0, OFF = false, timer = 0, MORE = null;
function boot() {}  // ui.js calls this when a sign-in has ended; here only the terminal signs in, and it says so itself

async function call(path, body) {
  const r = await fetch(path, {cache: 'no-store', method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: {'X-Stratum': '1', 'X-Stratum-Panel': token, ...(body ? {'Content-Type': 'application/json'} : {})}});
  if (!r.ok) throw new ApiError((await r.json().catch(() => ({}))).error || r.statusText, r.status);
  return r;
}

// ------------------------------------------------------- connecting a new tablet
async function pair() {
  mode = 'pair'; clearTimeout(timer); html.dataset.state = 'off'; $$('dialog[open]').forEach(d => d.close()); $('#nowfull')?.remove(); $('#glow')?.remove(); $('#boot')?.remove();
  let q;
  try { q = await (await call('api/panel/pair', {})).json(); } catch (e) {
    ROOT.innerHTML = `<div class="pr"><span class="appicon">${MARK}</span><h1>${e.status ? 'No code right now' : 'Can’t reach the server'}</h1><p class="foot">${e.status ? esc(e.message) : 'Is it on, and is this tablet on the same Wi-Fi? Trying again…'}</p></div>`;
    timer = setTimeout(pair, 8000); return;
  }
  ROOT.innerHTML = `<div class="pr"><span class="appicon">${MARK}</span><h1>Connect this tablet</h1><div class="pr-c" role="img" aria-label="The code is ${q.code}">${[...q.code].map(c => `<i>${c}</i>`).join('')}</div>
    <ol><li>Open Stratum on your computer or phone</li><li>Go to Settings, then TVs and tablets</li><li>Press Connect next to this code</li></ol>
    <p class="foot">This screen can only show how the server is doing. The code works for 10 minutes, then a new one comes.</p></div>`;
  $$('.pr-c i').forEach((c, i) => anim(c, [{opacity: 0, transform: 'translateY(2.4rem) scale(.8)'}, {opacity: 1, transform: 'none'}], 'bouncy', {delay: i * 55}));
  const started = Date.now();
  const check = async () => {
    if (mode !== 'pair') return;
    try {
      const d = await (await call('api/panel/pair-status?secret=' + encodeURIComponent(q.secret))).json();
      if (d.status === 'approved' && d.token) {
        token = d.token; localStorage.setItem(TOKEN_KEY, token); $('.pr').classList.add('good'); $('.pr h1').textContent = 'Connected';
        await sleep(1300); return start();
      }
      if (d.status === 'expired' || Date.now() - started > 600000) return pair();
    } catch (e) {}
    timer = setTimeout(check, 2000);
  };
  timer = setTimeout(check, 2000);
}

// ------------------------------------------------------------------ the screen
function start() {
  mode = 'dash'; html.dataset.page = 'dashboard'; html.dataset.state = 'off'; ROOT.innerHTML = '';
  const b = document.createElement('div'); b.id = 'boot'; b.className = 'pn-boot'; b.innerHTML = `<span class="appicon">${MARK}</span><p class="foot"></p>`;
  b.style.cssText = 'position:fixed;inset:0'; $('#boot')?.remove(); document.body.append(b);
  poll();
}
const tile = (id, title, body, right = '') => `<section class="card p-${id}" data-more="${id}" tabindex="0" role="button" aria-label="${title}, details"><div class="card-h"><h2>${title}</h2><div class="right cut">${right}</div></div><div class="card-b">${body}</div></section>`;
let cpuLive, netLive;
function build() {
  ROOT.innerHTML = `<div class="pn"><div class="pn-l">
     <div class="pn-c"><div class="pn-t" id="time" role="timer"><i></i><i></i><b>:</b><i></i><i></i></div><div class="pn-d" id="date"></div></div>
     <div class="pn-s"><h1><i class="lamp off" id="lamp"></i><span id="say"></span></h1><p id="sub"></p></div>
     <div class="pn-al" id="alerts" role="status"></div><div class="pn-sp"></div><div id="facts"></div>
     <div class="pn-b"><button type="button" id="night">${icon('moon')}<span>Movie night</span></button><div class="pn-g">${FS.can ? '<button type="button" class="ib" id="full"></button>' : ''}<button type="button" class="ib" id="term" aria-label="Terminal">${icon('terminal')}</button><button type="button" class="ib" id="gear" aria-label="Settings for this tablet">${icon('gear')}</button></div></div></div>
   <main class="pn-r">
    ${tile('cpu', 'Processor', `<div class="p-top"><div class="big"><span id="cpu-n">0</span><small>%</small></div><div class="cores" id="cores" aria-hidden="true"></div><div class="p-f" id="tmp"><div class="big m"><span id="tmp-n">–</span><small>°C</small></div><p class="cap" id="tmp-w"></p></div></div><p class="cap p-cap" id="cpu-c">&nbsp;</p><div class="b-live" id="cpu-live"></div>`, '<span id="cpu-name"></span>')}
    ${tile('mem', 'Memory', `<div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42"/><circle class="on" id="mem-ring" cx="50" cy="50" r="42" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/></svg><div class="big s"><span id="mem-n">0</span><small>%</small></div></div><p class="cap" id="mem-c">&nbsp;</p>`)}
    ${tile('net', 'Network', `<div class="b-two"><div><p class="cap"><i class="dot" style="background:var(--s1)"></i>Download</p><div class="big s" id="rx"><span>–</span><small class="u"></small></div></div><div><p class="cap"><i class="dot" style="background:var(--s2)"></i>Upload</p><div class="big s" id="tx"><span>–</span><small class="u"></small></div></div></div><div class="b-live" id="net-live"></div>`, '<span id="peak"></span>')}
    ${tile('sto', 'Storage', '<div class="pg" id="vols"></div>', '<span class="pg-d" id="vols-d"></span>')}
    ${tile('pow', 'Power', '<div class="p-top" id="pow"></div><div class="hours" id="hours" aria-hidden="true"></div><div class="scale-l" id="hours-l"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>', '<span id="kwh"></span>')}
    ${tile('hw', 'Hardware', '<div class="pg" id="hw"></div>', '<span class="pg-d" id="hw-d"></span>')}
   </main></div>`;
  $('#cpu-n')._v = $('#mem-n')._v = 0;  // the gauges run up from zero
  PG.clear(); SEEN = null; tick(true);
  $('#gear').onclick = settings; $('#term').onclick = terminal; $('#night').onclick = movieNight;
  const fb = $('#full'); if (fb) { fullIcon(fb); fb.onclick = () => fullScreen(!FS.on()); }
  cpuLive = live($('#cpu-live'), {colors: ['var(--s1)'], max: 100}); netLive = live($('#net-live'), {colors: ['var(--s1)', 'var(--s2)'], floor: 50000});
  // One movement: the logo grows out of the way while everything settles into its place.
  const b = $('#boot'); if (b) { b.style.pointerEvents = 'none'; anim(b, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(1.5)'}], {duration: 420, easing: 'cubic-bezier(.4,0,.6,1)'}, {fill: 'both'}).then(() => b.remove()); }
  anim($('.pn-l'), [{opacity: 0, transform: 'translateX(-2rem)'}, {opacity: 1, transform: 'none'}], 'smooth', {delay: 160, duration: 800});
  $$('.pn-r>.card').forEach((c, i) => anim(c, [{opacity: 0, transform: 'scale(.9)'}, {opacity: 1, transform: 'none'}], 'smooth', {delay: 200 + i * 60, duration: 800}));
}
document.addEventListener('click', e => { const t = e.target.closest('[data-more]'); if (t && DATA) more(t.dataset.more, t); });
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('section[data-more]')) { e.preventDefault(); more(e.target.dataset.more, e.target); } });

function say() {
  const [st, w] = verdict(DATA ? DATA.alerts : [], OFF);
  html.dataset.state = st; $('#lamp').className = 'lamp ' + st; $('.pn').classList.toggle('lost', OFF);
  const s = $('#say'); if (s.textContent !== w) { s.textContent = w; anim(s, [{opacity: 0}, {opacity: 1}], {duration: 320, easing: 'ease-out'}); }
  $('#sub').innerHTML = OFF ? `The figures are from ${hm(lastOk / 1000)}. Trying again…` : `<b>${esc(DATA.host.hostname)}</b> has been up for ${span(DATA.host.uptime_seconds)}.`;
}

function render(s) {
  const h = s.host, m = s.memory, seq = s.history.seq || Math.floor(s.time / 2), H = s.history;
  say(); drawAlerts(things(s.alerts));
  // processor
  num($('#cpu-n'), H.cpu.length > 1 ? H.cpu[H.cpu.length - 2] : s.cpu.percent);  // the value the graph is drawing
  $('#cpu-name').textContent = shortCpu(h.cpu_model);
  const cores = $('#cores'); if (cores.children.length !== s.cpu.per_core.length) cores.innerHTML = '<span><i></i></span>'.repeat(s.cpu.per_core.length);
  s.cpu.per_core.forEach((p, i) => { const c = cores.children[i]; c.firstChild.style.transform = `scaleY(${Math.max(p, 4) / 100})`; c.className = p >= 92 ? 'hot' : ''; });
  cores.hidden = s.cpu.per_core.length > 16;
  $('#cpu-c').textContent = `${plural(s.cpu.per_core.length, 'thread')}, load ${s.cpu.load[0].toFixed(1)}${s.cpu.power_w != null ? `, using ${Math.round(s.cpu.power_w)} W` : ''}`;
  const T = s.temperatures, t = T.find(x => /package|pkg|tctl|tdie/i.test(x.label)) || T[0];
  $('#tmp').hidden = !t; if (t) { num($('#tmp-n'), t.celsius); $('#tmp-w').textContent = tempWord(t.celsius); $('#tmp').className = 'p-f ' + heat(t.celsius); }
  cpuLive.set([H.cpu], seq);
  // memory, network
  num($('#mem-n'), m.percent); $('#mem-ring').style.strokeDashoffset = RING * (1 - m.percent / 100); $('#mem-ring').setAttribute('class', 'on ' + lvl(m.percent));
  $('#mem-c').textContent = `${bytes(m.used)} of ${round(bytes(m.total))}`.replace(/ (\wB) of (\S+ \1)/, ' of $2');
  speed($('#rx'), s.network.reduce((a, n) => a + n.rx_rate, 0)); speed($('#tx'), s.network.reduce((a, n) => a + n.tx_rate, 0));
  $('#peak').textContent = `Peak ${rate(Math.max(...H.rx, ...H.tx, 0))}`;
  netLive.set([H.rx, H.tx], seq);
  // storage: a full disk first
  const vols = volumes(s).map((v, i) => [v.missing ? 0 : v.percent >= 85 ? 1 : 2, i, v]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
  pages($('#vols'), vols.map(v => `<div class="vol" data-key="${esc(v.key)}"><div class="row between"><b class="cut">${v.names.map(esc).join(' and ')}</b>${v.missing ? '<span class="bad nowrap">Folder missing</span>' : `<span class="dim nowrap">${bytes(v.free)} free</span>`}</div>${meter(v.missing ? 0 : v.percent)}</div>`), $('#vols-d'), '<p class="cap">No disks yet</p>');
  pages($('#hw'), hardware(s).map(r => r.h), $('#hw-d'), '<p class="cap">This computer reports no sensors.</p>'); spin($('#hw'));
  // power and cost
  const e = s.energy; $('.p-pow').hidden = !e; $('.p-hw').style.gridColumn = e ? '' : '1/-1';
  if (e) {
    const b = hours(e), c = kr(e.currency), price = e.price_now != null ? e.price_now.toFixed(2) : '–';
    morph($('#pow'), [[Math.round(e.watts), 'W', e.measured ? 'Right now' : 'About, now'], [e.today ? e.today.cost.toFixed(e.today.cost < 100 ? 2 : 0) : '–', c, 'Today'], ...(b ? [] : [[price, c, 'Per kWh'], [e.month ? e.month.cost.toFixed(0) : '–', c, 'This month']])]
      .map(([v, u, l]) => `<div><div class="big">${v}<small>${u}</small></div><p class="cap">${l}</p></div>`).join(''));
    morph($('#hours'), b); $('#hours-l').hidden = !b; $('#kwh').textContent = b ? `${price} ${c} per kWh` : '';
  }
  // what is playing, or a few quiet facts
  const now = s.now || [], up = s.services.filter(v => v.state === 'active').length, down = s.services.filter(v => !['active', 'unknown'].includes(v.state)), dv = s.devices, u = s.updates || {};
  morph($('#facts'), now.length ? playing(now) : `<dl class="pn-q">${[
    s.services.length && ['Services', down.length ? `<span class="warn">${esc(down[0].name)} ${down[0].state === 'failed' ? 'has failed' : 'is stopped'}</span>` : `${up} running`],
    dv && ['Devices at home', dv.unknown ? `${dv.online} online, <span class="info">${dv.unknown} new</span>` : `${dv.online} online`],
    u.pending != null && ['Updates', u.reboot_required ? 'Restart needed' : u.pending ? `${u.pending} ready` : 'Up to date']].filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`);
  pictures($('#facts'));
  const N = s.movie_night || {}, nb = $('#night'); nb.classList.toggle('primary', !!N.on); nb.setAttribute('aria-pressed', !!N.on); $('span:last-child', nb).textContent = N.on ? `Until ${hm(N.until)}` : 'Movie night';
  nowFull(now); speakNew(s.alerts); ambient();
  fit();
  if (MORE) { const b = $('.p-more', MORE.d); if (b) { morph(b, DETAIL[MORE.kind](s)); spin(b); } }
}
function fit() {
  const p = $('.pn'), L = $('.pn-l'), all = [$('.pn-b'), ...$$('.pn-r>.card')], end = p.offsetTop + p.offsetHeight + 2;
  const over = () => L.scrollHeight > L.clientHeight + 2 || all.some(e => e.offsetTop + e.offsetHeight > end);
  const steps = ['s0', 's1', 's2', 's3', 's4', 's5']; p.classList.remove(...steps); for (const s of steps) if (over()) p.classList.add(s); else break;
}
let SEEN = null;
function drawAlerts(l) {
  const box = $('#alerts'), show = l.slice(0, l.length > 3 ? 2 : 3), was = SEEN; SEEN = new Set(l.map(a => a.key + a.severity));
  const cut = a => { const i = a.title.indexOf(': '); return i > 0 ? [a.title.slice(0, i), `${a.title.slice(i + 2)}. ${a.message || ''}`] : [a.title, a.message || '']; };
  morph(box, show.map((a, i) => `<button type="button" class="pn-a ${a.severity} ${i ? 'line' : ''}" data-key="${esc(a.key || a.title)}" data-more="alerts">${icon(a.severity === 'info' ? (/^device:/.test(a.key) ? 'wifi' : 'bell') : 'alert')}<b>${esc(cut(a)[0])}</b><small>${esc(cut(a)[1])}</small></button>`).join('')
    + (l.length > show.length ? `<button type="button" class="pn-a more" data-key="more" data-more="alerts"><b>and ${l.length - show.length} more</b></button>` : ''));
  if (was) l.forEach(a => { if (!was.has(a.key + a.severity)) { const c = $$('.pn-a', box).find(x => x.dataset.key === (a.key || a.title)); if (c) anim(c, [{opacity: 0, transform: 'scale(.7)'}, {opacity: 1, transform: 'none'}], 'bouncy'); } });
}

function setOnline(ok) {
  if (!$('.pn')) { const p = $('#boot .foot'); if (p) p.textContent = ok ? '' : 'Can’t reach the server. Trying again…'; return; }
  if (OFF !== !ok) { OFF = !ok; say(); }
}
async function poll() {
  clearTimeout(timer); if (mode !== 'dash') return;
  let d;
  try { d = await (await call('api/panel')).json(); } catch (e) {
    if (e.status === 401) { localStorage.removeItem(TOKEN_KEY); token = ''; DATA = null; return pair(); }
    setOnline(false); timer = setTimeout(poll, 4000); return;
  }
  if (mode !== 'dash') return;
  if (DATA && DATA.version !== d.version && !$('dialog[open]')) return location.reload();  // the server was updated: this page too
  DATA = d; lastOk = Date.now(); OFF = OFF && !$('.pn');
  if (!$('.pn')) build();
  try { setOnline(true); render(d); } catch (e) { console.error(e); }
  timer = setTimeout(poll, 2000);
}

// ---------------------------------------------------------------- details of a tile
const X = `<button type="button" class="ib p-x" data-close aria-label="Close">${icon('x')}</button>`;
function more(kind, from) {
  if (MORE || !DETAIL[kind]) return;
  MORE = {kind, d: modal(`<h2>${kind === 'alerts' && DATA.alerts.every(a => a.severity === 'info') ? 'Good to know' : TITLE[kind]}</h2>${X}<div class="p-more">${DETAIL[kind](DATA)}</div>`, {from, onClose: () => { MORE = null; }})}; spin(MORE.d);
}

// ------------------------------------------------------------------- what is playing
// Pictures need this tablet's key, so they are fetched with it and kept while the same thing is playing.
const PIC = {key: '', url: '', at: 0};
const nowKey = n => n.name + '|' + (n.device || '');
const nowTitle = n => { const m = n.meta || {}; return m.title ? m.title + (m.episode && n.kind !== 'audio' ? `, ${m.episode}` : '') : trackTitle(n.name); };
const nowWhere = n => `${n.paused ? 'Paused' : n.kind === 'audio' ? 'Listening' : 'Watching'} on ${n.device || 'a device'}`;
async function fetchPic(n) {
  const k = nowKey(n); if (PIC.key === k && (PIC.url || Date.now() - PIC.at < 45000)) return;
  if (PIC.key !== k && PIC.url) { URL.revokeObjectURL(PIC.url); PIC.url = ''; }
  PIC.key = k; PIC.at = Date.now();
  try { const b = await (await call('api/panel/thumb?i=0')).blob(); if (PIC.key === k) { PIC.url = URL.createObjectURL(b); pictures($('#facts')); pictures($('#nowfull')); } } catch (e) {}
}
function pictures(box) { if (box && PIC.url) $$('img[data-now]', box).forEach(i => { if (i.dataset.now === PIC.key && i.src !== PIC.url) i.src = PIC.url; }); }
function playing(now) {
  const n = now[0]; fetchPic(n);
  return `<div class="now-c" data-key="now"><div class="pic ${n.kind === 'audio' ? 'sq' : ''}" data-key="${esc(nowKey(n))}" data-live>${icon(n.kind === 'audio' ? 'audio' : 'film')}<img data-now="${esc(nowKey(n))}" alt=""></div>
    <div class="grow"><p class="cap">${esc(nowWhere(n))}</p><b>${esc(nowTitle(n))}</b>${now.length > 1 ? `<p class="cap">and ${now.length - 1} more</p>` : n.user ? `<p class="cap cut">${esc(n.user)}</p>` : ''}
    ${n.dur ? `<div class="row"><div class="meter thin grow"><i style="width:${Math.min(n.pos / n.dur * 100, 100).toFixed(1)}%"></i></div><span class="cap num">${n.paused ? 'Paused' : `until ${hm(Date.now() / 1000 + n.dur - n.pos)}`}</span></div>` : ''}</div></div>`;
}
// When something starts playing anywhere, the tablet can show it big. Off unless it is turned on.
let nowSnooze = 0;
function nowFull(now) {
  const n = now && now[0]; let el = $('#nowfull');
  if (!n || !prefs.nowfull || Date.now() < nowSnooze) { if (el && !el.out) { el.out = true; anim(el, [{opacity: 1}, {opacity: 0}], {duration: 300, easing: 'ease-in'}, {fill: 'both'}).then(() => el.remove()); } return; }
  const m = n.meta || {}, k = nowKey(n);
  if (!el || el.dataset.k !== k) {
    if (el) el.remove();
    el = document.createElement('div'); el.id = 'nowfull'; el.dataset.k = k; el.tabIndex = 0;
    el.innerHTML = `<img class="nf-b" data-now="${esc(k)}" alt=""><div class="pic ${n.kind === 'audio' ? 'sq' : ''}">${icon(n.kind === 'audio' ? 'audio' : 'film')}<img data-now="${esc(k)}" alt=""></div>
      <div class="nf-t"><p class="nf-w"></p><h1>${esc(nowTitle(n))}</h1><p class="nf-m">${[m.year, m.rating ? `${m.rating} of 10` : '', n.user].filter(Boolean).map(esc).join(', ')}</p>${m.overview ? `<p class="nf-o">${esc(m.overview)}</p>` : ''}<div class="nf-p"><i></i></div><div class="nf-c"><span></span><span></span></div></div>
      <time></time><p class="nf-h">Tap to see the server</p>`;
    el.onclick = () => { nowSnooze = Date.now() + 10 * 60000; nowFull(null); };
    document.body.append(el); pictures(el); fetchPic(n);
    anim(el, [{opacity: 0}, {opacity: 1}], {duration: 500, easing: 'ease-out'}); anim($('.pic', el), [{transform: 'scale(.86)'}, {transform: 'none'}], 'smooth', {duration: 900});
  }
  $('.nf-w', el).textContent = nowWhere(n); $('.nf-p i', el).style.width = (n.dur ? Math.min(n.pos / n.dur * 100, 100) : 0) + '%';
  const c = $$('.nf-c span', el); c[0].textContent = n.dur ? clock(n.pos) : ''; c[1].textContent = !n.dur ? '' : n.paused ? clock(n.dur) : `Ends at ${hm(Date.now() / 1000 + n.dur - n.pos)}`; $('time', el).textContent = hm(new Date());
}
async function movieNight() {
  const on = !(DATA && DATA.movie_night && DATA.movie_night.on), b = $('#night');
  try { const r = await (await call('api/panel/movienight', {on, hours: 4})).json(); DATA.movie_night = r; b.classList.toggle('primary', !!r.on); toast(r.on ? 'Movie night is on for 4 hours. Only serious alerts reach your phone.' : 'Movie night is off'); poll(); }
  catch (e) { toast(e.status ? said(e) : 'Can’t reach the server. Try again in a moment.', true); }
}

// ---------------------------------------------------------- spoken alerts, status light
let SPOKEN = null;
function speakNew(l) {
  const keys = new Set(l.map(a => a.title));
  if (SPOKEN && prefs.speak && 'speechSynthesis' in window) l.filter(a => !SPOKEN.has(a.title) && (!isNight() || a.severity === 'crit')).forEach(a => { const u = new SpeechSynthesisUtterance(`Message from the server. ${a.title}`); u.lang = 'en'; u.rate = .95; speechSynthesis.speak(u); });
  SPOKEN = keys;
}
// At night (or when asked) the whole screen becomes a soft light: green is fine, yellow needs a look, red is a problem.
let lightForced = false, lightSnooze = 0;
const isNight = () => { const h = new Date().getHours(); return h >= 23 || h < 7; };
function ambient() {
  let el = $('#glow');
  if (!(mode === 'dash' && lastOk && (lightForced || (prefs.night === 'light' && isNight())) && Date.now() > lightSnooze)) { if (el && !el.out) { el.out = true; anim(el, [{opacity: 1}, {opacity: 0}], {duration: 500, easing: 'ease-in'}, {fill: 'both'}).then(() => el.remove()); } return; }
  if (!el || el.out) {
    if (el) el.remove();
    el = document.createElement('div'); el.id = 'glow'; el.innerHTML = '<time></time><b></b><small>Tap to see the server</small>';
    el.onclick = () => { lightForced = false; lightSnooze = Date.now() + 120000; ambient(); }; document.body.append(el); anim(el, [{opacity: 0}, {opacity: 1}], {duration: 1200, easing: 'ease-out'});
  }
  const l = DATA ? things(DATA.alerts) : [], off = Date.now() - lastOk > 15000, bad = off || l.some(a => a.severity === 'crit'), warn = l.some(a => a.severity === 'warn');
  el.className = bad ? 'bad' : warn ? 'warn' : ''; $('time', el).textContent = hm(new Date()); $('b', el).textContent = off ? 'Can’t reach the server' : bad || warn ? l[0].title : 'Everything is running well';
}

// ---------------------------------------------- the clock, dimming at night, caring for the screen
let DAY = '';
function tick(first) {
  const d = new Date(), t = pad(d.getHours()) + pad(d.getMinutes());
  roll($$('#time i'), t, first);
  const day = d.toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long'}), de = $('#date'); if (de && (day !== DAY || !de.textContent)) de.textContent = DAY = day;
  $('#dim').style.opacity = prefs.night === 'dim' && isNight() ? '.6' : '0';
  if (mode === 'dash') ambient();
}
setInterval(tick, 1000);
// Everything moves a few dots every three minutes, so nothing burns into the screen.
setInterval(() => { ROOT.style.transform = `translate(${Math.round(Math.random() * 8 - 4)}px,${Math.round(Math.random() * 8 - 4)}px)`; }, 180000);
let wake = null;
async function keepAwake() {
  if (!('wakeLock' in navigator)) return false;
  try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); return true; } catch (e) { return false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (prefs.awake !== false) keepAwake(); if (mode === 'dash') poll(); } });
document.addEventListener('click', () => { if (!wake && prefs.awake !== false) keepAwake(); }, {once: true});

// ------------------------------------------------------------- full screen
/* A browser only lets a page take the whole screen right after a touch. So the choice is remembered: after a restart, an update, or
   when the tablet itself ended it (screen off, another app), the next touch anywhere brings it back. */
async function fullScreen(on, quiet) {
  prefs.full = on; savePrefs(); if (on === FS.on()) return;
  const f = on ? html.requestFullscreen || html.webkitRequestFullscreen : document.exitFullscreen || document.webkitExitFullscreen;
  try { await f.call(on ? html : document, ...(on && html.requestFullscreen ? [{navigationUI: 'hide'}] : [])); }
  catch (e) { if (!quiet) { prefs.full = false; savePrefs(); toast('This browser doesn’t allow full screen here.', true); } }
}
function fullIcon(b) {
  const on = FS.on(); if (b._on === on) return; const first = b._on === undefined; b._on = on;
  b.innerHTML = icon(on ? 'small' : 'full'); b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
  if (!first) anim(b.firstElementChild, [{opacity: 0, transform: `scale(${on ? 1.6 : .4})`}, {opacity: 1, transform: 'none'}], 'bouncy');
}
function onFull() {
  const b = $('#full'), s = $('dialog input[name=full]'), p = $('.pn'); if (b) fullIcon(b); if (s) s.checked = FS.on();
  if (p) anim(p, [{opacity: .15, transform: `scale(${FS.on() ? .97 : 1.02})`}, {opacity: 1, transform: 'none'}], 'smooth');   // the page gets a new size: that happens unseen
  if (FS.on() || !prefs.full) return;
  // Ended with the tablet's own gesture: then it stays off. Ended because the screen went dark or another app came up: it comes back.
  const at = Date.now(); setTimeout(() => { if (!FS.on() && !document.hidden && Math.abs(at - FS.seen) > 1500) { prefs.full = false; savePrefs(); } }, 900);
}
if (FS.can) {
  document.addEventListener('fullscreenchange', onFull); if (!('onfullscreenchange' in document)) document.addEventListener('webkitfullscreenchange', onFull);
  document.addEventListener('visibilitychange', () => { FS.seen = Date.now(); });
  document.addEventListener('click', e => { if (prefs.full && !FS.on() && e.isTrusted && !e.target.closest('#full,[name=full]')) fullScreen(true, true); }, true);
}
// A new size (full screen, the tablet turned): everything fits again at once. How much fits in a tile depends on what gives way on the
// left, and the other way round, so it is drawn until nothing changes any more.
let sized = 0;
function resized() {
  if (!DATA || mode !== 'dash' || !$('.pn')) return;
  for (let i = 0, was = ''; i < 5; i++) { render(DATA); const now = [$('.pn').className, $$('.hw').length, $$('#vols .vol').length].join(); if (now === was) break; was = now; }
}
addEventListener('resize', () => { cancelAnimationFrame(sized); sized = requestAnimationFrame(resized); });

// ----------------------------------------------------------------- settings
function settings() {
  const T = window.StratumThemes, can = 'wakeLock' in navigator;
  const look = () => { const n = (T.list.find(t => t.id === T.get()) || {}).name || ''; return T.deviceOnly() ? `${n}, only here` : `${n}, the same as all devices`; };
  const d = modal(`<h2>This tablet</h2>${X}<div class="p-set">
    ${FS.can ? toggle('full', 'Full screen', FS.on(), 'Hides the address bar and the tablet’s own bars. If the tablet has been restarted, touch the screen once and it’s back.')
      : '<div class="p-row"><span><b>Full screen</b><small>This browser can’t do it from a page. Choose Add to Home screen in its menu, and open Stratum from there.</small></span></div>'}
    <div class="p-row"><span><b>Look</b><small>${esc(look())}</small></span><button type="button" class="sm" data-a="look">Change…</button></div>
    <div class="p-row"><span><b>Click sounds</b><small>${Click.choice() === 'look' ? `Match the look, now ${Click.name(Click.real('look'))}` : Click.name(Click.choice())}</small></span><button type="button" class="sm" data-a="snd">Change…</button></div>
    <div class="p-row"><span><b>At night</b><small>From 23 to 7</small></span>${seg('night', [['dim', 'Dimmed'], ['light', 'Status light'], ['off', 'As by day']], prefs.night, 'At night')}</div>
    <div class="p-row"><span><b>Status light</b><small>The whole screen glows green, yellow or red.</small></span><button type="button" class="sm" data-a="light">Show now</button></div>
    ${toggle('speak', 'Say new alerts out loud', prefs.speak, 'At night only the serious ones.')}
    ${toggle('nowfull', 'Show what’s playing on the whole screen', prefs.nowfull)}
    ${toggle('awake', 'Keep the screen on', can && prefs.awake !== false, can ? '' : 'This browser can’t do it here. In the tablet’s own settings, choose the longest time under Display, Screen timeout.', can ? '' : 'disabled')}
    <div class="p-row"><span><b>Stratum ${esc(DATA ? DATA.version : '')}</b></span><button type="button" class="sm soft-red" data-a="bye">Disconnect…</button></div></div>`, {from: $('#gear')});
  segs(d, v => { prefs.night = v; savePrefs(); lightSnooze = 0; tick(); });
  d.addEventListener('change', async e => {
    const n = e.target.name, on = e.target.checked; if (!n) return; if (n === 'full') return fullScreen(on); prefs[n] = on; savePrefs();
    if (n === 'speak' && on && 'speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance('New alerts will be read out loud.'));
    if (n === 'nowfull') nowSnooze = 0;
    if (n === 'awake') { if (on) toast(await keepAwake() ? 'The screen stays on' : 'This browser doesn’t allow it', !wake); else if (wake) wake.release(); }
  });
  d.addEventListener('click', async e => {
    const a = (e.target.closest('[data-a]') || {dataset: {}}).dataset.a; if (!a) return;
    if (a === 'light') { d.done(); lightForced = true; lightSnooze = 0; ambient(); }
    if (a === 'look') { d.done(); looks(); }
    if (a === 'snd') { d.done(); Click.choose({title: 'Click sounds', top: X, now: {sound: Click.choice(), loud: Click.loud()}, save: Click.save, note: 'Only on this tablet, and never during movie night.'}); }
    if (a === 'bye') { d.done(); if (await sure('Disconnect this tablet?', 'It forgets the server. To use it again you connect it with a new code.', 'Disconnect')) { localStorage.removeItem(TOKEN_KEY); token = ''; DATA = null; pair(); } }
  });
}
function looks() {
  const T = window.StratumThemes, sw = t => `<span class="p-sw">${t.swatch.map(c => `<i style="background:${c}"></i>`).join('')}</span>`, name = id => (T.list.find(t => t.id === id) || {}).name || id;
  const d = modal(`<h2>Look</h2>${X}<div id="p-looks"></div>`);
  const draw = () => morph($('#p-looks', d), `<div class="opts" role="radiogroup" aria-label="Look" data-quiet>${[['', 'The same as all devices', `Now ${name(T.server())}`, T.list.find(t => t.id === T.server())], ...T.list.map(t => [t.id, t.name, t.about, t])].map(([v, t, n, th]) =>
    `<button type="button" class="clear opt" role="radio" data-key="${v || 'all'}" aria-checked="${v ? T.deviceOnly() && T.get() === v : !T.deviceOnly()}" data-v="${v}">${sw(th)}<span class="grow"><b>${esc(t)}</b><small>${esc(n)}</small></span>${icon('check')}</button>`).join('')}</div>`);
  draw(); d.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { T.setDevice(b.dataset.v); draw(); Click.play('go'); } });
}
if (window.StratumThemes) StratumThemes.onChange(() => { $('meta[name=theme-color]').content = getComputedStyle(html).backgroundColor; PG.clear(); if (DATA && $('.pn')) requestAnimationFrame(() => render(DATA)); });

// ----------------------------------------------------------------- terminal
/* This tablet's key only shows how the server is doing. The terminal needs an admin's sign-in every time it is opened here,
   and signs out again when it is closed. */
async function terminal() {
  let me, mine = false; const out = () => { if (mine) { mine = false; post('api/logout').catch(() => {}); } };
  try { me = await api('api/me'); } catch (e) { return toast(said(e), true); }
  if (!(me.user && me.user.admin)) {
    const ok = await ask({title: 'Terminal', ic: 'terminal', text: 'Sign in with an admin account in Stratum. You are signed out again when you close the terminal.', ok: 'Sign in',
      fields: [{name: 'u', label: 'Username', auto: 'username'}, {name: 'p', label: 'Password', type: 'password', auto: 'current-password'}],
      run: async v => { const d = await post('api/login', {username: v.u, password: v.p}); mine = true; if (!d.user.admin) { out(); throw new Error('That account isn’t an admin.'); } me = await api('api/me'); }});
    if (!ok) return out();
  }
  if (!me.terminal) { out(); return toast('The terminal is turned off. An admin can turn it on in Settings.', true); }
  const v = await ask({title: 'Terminal', ic: 'terminal', text: 'Type the name of your Linux account, the one you made when you installed the server. The terminal then asks for its password.', ok: 'Open', fields: [{name: 'u', label: 'Linux username', value: store.get('term.user', ''), auto: 'off'}],
    run: async x => { const u = x.u.trim().toLowerCase(); if (!/^[a-z_][a-z0-9_.-]{0,31}$/.test(u)) throw new Error('That can’t be a Linux username. It has only small letters and numbers.'); return {u}; }});
  if (!v) return out();
  store.set('term.user', v.u);
  const d = document.createElement('dialog'); d.className = 'p-term'; d.setAttribute('aria-label', 'Terminal');
  d.innerHTML = `<header class="p-th"><i class="led warn"></i><b>${esc(v.u)}</b><small>Connecting…</small><button type="button" class="sm">Close</button></header><div class="p-tb"></div>`;
  document.body.append(d); d.showModal(); anim(d, [{opacity: 0, transform: 'translateY(4rem)'}, {opacity: 1, transform: 'none'}], 'smooth');
  let s = null, open = true;
  const close = async () => { if (!open) return; open = false; if (s) s.close(); out(); await anim(d, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(3rem)'}], {duration: 200, easing: 'ease-in'}, {fill: 'both'}); d.remove(); };
  $('button', d).onclick = close; d.addEventListener('cancel', e => e.preventDefault()); d.addEventListener('close', close);
  const css = n => getComputedStyle(d).getPropertyValue(n).trim(), c = {background: '--tm-bg', foreground: '--tm-fg', cursor: '--tm-cu', cursorAccent: '--tm-bg', selectionBackground: '--tm-se', black: '--tm-0', red: '--tm-1', green: '--tm-2', yellow: '--tm-3', blue: '--tm-4', brightBlue: '--tm-4'};
  try {
    s = await StratumTerm.open($('.p-tb', d), {user: v.u, theme: Object.fromEntries(Object.entries(c).map(([k, n]) => [k, css(n)])), font: css('--mono'),
      onState: x => { $('.p-th small', d).textContent = x === 'open' ? 'Connected' : 'Ended'; $('.p-th .led', d).className = 'led ' + (x === 'open' ? '' : 'off'); }});
    if (!open) s.close();
  } catch (e) { toast('The terminal could not be opened. ' + e.message, true); close(); }
}

tick(true);
start();
