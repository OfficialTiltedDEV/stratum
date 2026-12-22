'use strict';
/* Stratum web app — no frameworks, no build step. */

// ------------------------------------------------------------------ helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const qs = o => new URLSearchParams(o).toString();
const pad = n => String(n).padStart(2, '0');
function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; n = +n || 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0) : n) + ' ' + u[i];
}
const rate = n => bytes(n) + '/s';
function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`;
}
function uptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return (d ? d + 'd ' : '') + (d || h ? h + 'h ' : '') + m + 'm';
}
const when = t => { const d = new Date(t * 1000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const lvl = p => p >= 90 ? 'bad' : p >= 75 ? 'warn' : 'ok';
const col = p => `var(--${lvl(p)})`;
const ext = n => (n.match(/\.([^.]+)$/) || ['', ''])[1].toLowerCase();
const stem = n => n.replace(/\.[^.]+$/, '');
const trackTitle = n => stem(n).replace(/^\d{1,3}[\s.\-_]+(?=\S)/, '');
const parentOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const joinPath = (a, b) => [a, b].filter(Boolean).join('/');
const route = parts => '#/' + parts.map(encodeURIComponent).join('/');
const fileUrl = (share, path, inline) => 'api/files/download?' + qs(inline ? {share, path, inline: 1} : {share, path});
const thumbUrl = (share, path) => 'api/media/thumb?' + qs({share, path});
const NATIVE_AUDIO = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac'];

const SVG = {
  dash: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  video: '<rect x="2" y="5" width="15" height="14" rx="2"/><path d="m17 10 5-3v10l-5-3"/>',
  audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  server: '<rect x="2" y="3" width="20" height="7" rx="1.5"/><rect x="2" y="14" width="20" height="7" rx="1.5"/><path d="M6 6.5h.01M6 17.5h.01M10 6.5h.01M10 17.5h.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  subtitle: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M7 15h4M14 15h3M7 11h2M12 11h5"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
  pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor"/>',
  prev: '<path d="M19 20 9 12l10-8z" fill="currentColor"/><path d="M5 4v16"/>',
  next: '<path d="m5 4 10 8-10 8z" fill="currentColor"/><path d="M19 4v16"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  vol: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  left: '<path d="m15 18-6-6 6-6"/>', right: '<path d="m9 18 6-6-6-6"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  disk: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  terminal: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m6 9 3 3-3 3M12 15h5"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  power: '<path d="M12 2v10M18.4 6.6a9 9 0 1 1-12.8 0"/>',
  fan: '<circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7s3 4 0 6l-2 1.5M14 12c4 0 7 1 7 4s-4 3-6 0l-1.5-2M12 14c0 4-1 7-4 7s-3-4 0-6l2-1.5M10 12c-4 0-7-1-7-4s4-3 6 0l1.5 2"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
};
const MARK = '<svg class="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 21 7.5 12 12 3 7.5z" fill="currentColor" fill-opacity=".25"/><path d="m3 12 9 4.5 9-4.5" stroke-linecap="round"/><path d="m3 16.5 9 4.5 9-4.5" stroke-linecap="round" opacity=".55"/></svg>';
const icon = (n, cls = '') => `<span class="ico ${cls}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SVG[n] || SVG.file}</svg></span>`;
const kindIcon = k => ({dir: 'folder', video: 'video', audio: 'audio', image: 'image', subtitle: 'subtitle'}[k] || 'file');

class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
async function api(path, {method = 'GET', body} = {}) {
  const opts = {method, headers: {}};
  if (method !== 'GET') opts.headers['X-Stratum'] = '1';
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(path, opts);
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text();
  if (r.status === 401 && path !== 'api/login' && path !== 'api/account/password') { boot(); throw new ApiError('Signed out', 401); }
  if (!r.ok) throw new ApiError(data.error || r.statusText, r.status);
  return data;
}
function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}
const fail = e => { if (e.status !== 401) toast(e.message || String(e), true); };

// Thumbnails that fail to load are hidden (inline handlers are blocked by our CSP).
document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && 'hide' in e.target.dataset) e.target.remove(); }, true);

// "Now playing": players report in every 10 seconds so Overview and the tablet can show them.
const CLIENT = sessionStorage.getItem('stratum.client') || (() => {
  const c = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem('stratum.client', c); return c;
})();
let NIGHT = {on: false};
function reportPlaying(item) {
  api('api/media/playing', {method: 'POST', body: {client: CLIENT, ...item}})
    .then(r => { NIGHT = r.movie_night || NIGHT; }).catch(() => {});
}
function reportStopped() { api('api/media/stopped', {method: 'POST', body: {client: CLIENT}}).catch(() => {}); }

// --------------------------------------------------------------------- state
let ME = null, STATS = null, HEALTH = null, cleanup = null, statTimer = null, clockTimer = null, healthTimer = null;
const healthListeners = new Set();
const statListeners = new Set();
const view = () => $('#view');

// ---------------------------------------------------------------------- boot
async function boot() {
  clearTimeout(statTimer); clearInterval(clockTimer); clearTimeout(healthTimer);
  let me;
  try { me = await api('api/me'); } catch (e) { me = {user: null}; }
  ME = me.user ? me : null;
  if (!ME) return showLogin(me.setup_needed);
  shell(); pollStats(); pollHealth(); window.onhashchange = navigate; navigate();
}

function showLogin(setup) {
  stopPlayer();
  $('#app').innerHTML = `<div class="login"><div class="panel"><div class="ph"><span class="led"></span>sign in<span class="right">${esc(location.host)}</span></div>
    <div class="pb"><div class="brandline">${MARK}STRATUM</div>
    <div class="boot">Home server control plane<br><b>●</b> storage online &nbsp; <b>●</b> media online</div>
    ${setup ? `<div class="notice">No accounts exist yet. On the server, run:<br><code>sudo stratum adduser NAME --admin</code></div>` : ''}
    <form class="form" id="login-form">
      <label>Username<input type="text" name="username" autocomplete="username" required autofocus></label>
      <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
      <div id="login-err"></div>
      <button class="primary" type="submit">Sign in</button>
    </form></div></div></div>`;
  $('#login-form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('api/login', {method: 'POST', body: {username: f.get('username'), password: f.get('password')}});
      boot();
    } catch (err) { $('#login-err').innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  };
}

function shell() {
  const a = ME.user.admin;
  const link = (r, ic, label) => `<a href="#/${r}" data-r="${r}">${icon(ic)}${label}</a>`;
  $('#app').innerHTML = `<div class="shell">
   <header class="topbar">
    <div class="brand">${MARK}STRATUM <small>v${esc(ME.version)}</small></div>
    <div class="seg"><span class="led pulse" id="tb-led"></span><b id="tb-host">connecting</b></div>
    <div class="seg opt">UP <b id="tb-up">–</b></div>
    <div class="seg opt">LOAD <b id="tb-load">–</b></div>
    <div class="seg">CPU <b id="tb-cpu">–</b></div>
    <div class="seg">MEM <b id="tb-mem">–</b></div>
    <div class="seg opt">NET <b id="tb-net">–</b></div>
    <div class="grow"></div>
    <a class="seg" id="tb-alerts" href="#/dashboard" style="display:none;color:inherit"></a>
    <div class="seg opt" id="tb-ip"></div>
    <div class="seg clock" id="tb-clock"></div>
   </header>
   <nav class="side">
    <div class="grp">SYSTEM</div>${link('dashboard', 'dash', 'Overview')}${link('fans', 'fan', 'Fans')}
    <div class="grp">STORAGE</div>${link('files', 'folder', 'File manager')}${a ? link('disks', 'disk', 'Disks') : ''}
    <div class="grp">MEDIA</div>${link('videos', 'video', 'Videos')}${link('music', 'audio', 'Music')}${link('photos', 'image', 'Photos')}${a ? link('downloads', 'download', 'Downloads') : ''}
    <div class="grp">CONTROL</div>${a ? link('admin', 'server', 'Administration') : ''}${a && ME.terminal ? link('terminal', 'terminal', 'Terminal') : ''}${link('account', 'key', 'Account')}
    <div class="grow"></div>
    <div class="who"><div class="row"><span>USER</span><b>${esc(ME.user.name)}</b></div>
     <div class="row"><span>ROLE</span><b>${a ? 'admin' : 'user'}${ME.user.readonly ? ' · ro' : ''}</b></div>
     <button id="logout">${'Sign out'}</button></div>
   </nav>
   <main class="view" id="view"></main>
  </div><div id="player-root"></div>`;
  $('#logout').onclick = async () => { try { await api('api/logout', {method: 'POST', body: {}}); } catch (e) {} boot(); };
  const tick = () => { const d = new Date(); $('#tb-clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  tick(); clockTimer = setInterval(tick, 1000);
}

async function pollStats() {
  clearTimeout(statTimer);
  if (!document.hidden && ME) {
    try {
      STATS = await api('api/stats');
      const s = STATS, h = s.host;
      $('#tb-led').className = 'led pulse';
      $('#tb-host').textContent = h.hostname;
      $('#tb-up').textContent = uptime(h.uptime_seconds);
      $('#tb-load').textContent = s.cpu.load.map(x => x.toFixed(2)).join(' ');
      $('#tb-cpu').textContent = s.cpu.percent.toFixed(1) + '%';
      $('#tb-cpu').style.color = col(s.cpu.percent);
      $('#tb-mem').textContent = s.memory.percent.toFixed(1) + '%';
      $('#tb-mem').style.color = col(s.memory.percent);
      const rx = s.network.reduce((a, n) => a + n.rx_rate, 0), tx = s.network.reduce((a, n) => a + n.tx_rate, 0);
      $('#tb-net').textContent = `↓${rate(rx)} ↑${rate(tx)}`;
      $('#tb-ip').textContent = h.ips.join(' ');
      statListeners.forEach(f => f(s));
    } catch (e) { const l = $('#tb-led'); if (l) l.className = 'led bad'; }
  }
  if (ME) statTimer = setTimeout(pollStats, 2000);
}

async function pollHealth() {
  clearTimeout(healthTimer);
  if (!ME) return;
  if (!document.hidden) {
    try {
      HEALTH = await api('api/health');
      HEALTH.hidden = HEALTH.alerts.filter(a => a.dismissed);
      HEALTH.alerts = HEALTH.alerts.filter(a => !a.dismissed);
      const n = HEALTH.alerts.filter(a => a.severity !== 'info').length, el = $('#tb-alerts');
      if (el) {
        const crit = HEALTH.alerts.some(a => a.severity === 'crit');
        el.style.display = HEALTH.alerts.length ? '' : 'none';
        el.className = 'seg tb-alert ' + (crit ? 'crit' : n ? 'warn' : 'info');
        el.innerHTML = `${icon(crit || n ? 'alert' : 'bell')}<b>${HEALTH.alerts.length} ALERT${HEALTH.alerts.length > 1 ? 'S' : ''}</b>`;
      }
      healthListeners.forEach(f => f(HEALTH));
    } catch (e) {}
  }
  healthTimer = setTimeout(pollHealth, 30000);
}

function navigate() {
  if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
  statListeners.clear(); healthListeners.clear();
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const name = parts[0] || 'dashboard';
  $$('nav.side a').forEach(a => a.classList.toggle('on', a.dataset.r === name || (name === 'watch' && a.dataset.r === 'videos')));
  const views = {dashboard: viewDashboard, files: viewFiles, videos: viewVideos, watch: viewWatch, music: viewMusic,
    photos: viewPhotos, admin: viewAdmin, account: viewAccount, terminal: viewTerminal, disks: viewDisks, fans: viewFans, downloads: viewDownloads};
  const fn = views[name] || viewDashboard;
  view().innerHTML = `<div class="empty">loading…</div>`;
  window.scrollTo(0, 0);
  Promise.resolve(fn(parts.slice(1))).catch(e => {
    if (e.status !== 401) view().innerHTML = `<div class="err">${esc(e.message)}</div>`;
  });
}

const pageHead = (crumb, title, sub = '', right = '') => `<div class="pagehead"><div><div class="crumb">${esc(crumb)}</div>
  <h1 class="title">${title}</h1>${sub ? `<div class="subtitle">${sub}</div>` : ''}</div><div class="toolbar" style="margin:0">${right}</div></div>`;
const panel = (title, body, {cls = '', tag = '', right = '', flush = false} = {}) =>
  `<section class="panel ${cls}"><div class="ph">${tag ? `<span class="tag">${esc(tag)}</span>` : ''}${title}<span class="right">${right}</span></div><div class="pb${flush ? ' flush' : ''}">${body}</div></section>`;

// ---------------------------------------------------------------- dashboard
function chart(series, max, n = 60) {
  const m = max || Math.max(1, ...series.flatMap(s => s.data));
  let out = '';
  series.forEach((s, k) => {
    const d = s.data.slice(-n); if (!d.length) return;
    const x = i => ((n - d.length + i) / (n - 1) * 100).toFixed(2), y = v => (40 - Math.min(v / m, 1) * 37).toFixed(2);
    const pts = d.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    if (k === 0) out += `<polygon points="${x(0)},40 ${pts} 100,40" fill="${s.color}" fill-opacity=".12"/>`;
    out += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  });
  return `<svg viewBox="0 0 100 40" preserveAspectRatio="none">${out}</svg>`;
}

function viewDashboard() {
  view().innerHTML = pageHead('system / overview', 'Server overview', '<span id="d-sub">waiting for telemetry…</span>',
    `<button id="d-night">${icon('video')} Movie night</button>`) +
   `<div class="grid">
    <div class="c12" id="d-alerts" style="display:none"></div>
    <div class="c12" id="d-now" style="display:none"></div>
    ${panel('Processor', '<div id="d-cpu"></div>', {cls: 'c4', tag: '01'})}
    ${panel('Memory', '<div id="d-mem"></div>', {cls: 'c4', tag: '02'})}
    ${panel('Network', '<div id="d-net"></div>', {cls: 'c4', tag: '03'})}
    <div class="c12" id="d-gpu-box" style="display:none">${panel('Graphics card', '<div id="d-gpu"></div>', {tag: '09'})}</div>
    ${panel('Storage volumes', '<div id="d-disks"></div>', {cls: 'c8', tag: '04'})}
    ${panel('Host', '<table class="kv" id="d-sys"></table>', {cls: 'c4', tag: '05'})}
    ${panel('Processes', '<div id="d-procs"></div>', {cls: 'c6', tag: '06', flush: true})}
    ${panel('Services', '<div id="d-svcs"></div>', {cls: 'c3', tag: '07'})}
    ${panel('Thermal', '<div id="d-temps"></div>', {cls: 'c3', tag: '08'})}
    <div class="c12" id="d-raid"></div>
    ${panel('Disk health', '<div id="d-smart"><div class="empty">waiting for the first health check…</div></div>', {cls: 'c7', tag: '10', flush: true})}
    ${panel('Power &amp; cost', '<div id="d-energy"><div class="empty">measuring…</div></div>', {cls: 'c12', tag: '12'})}
    ${panel('Updates', '<div id="d-updates"><div class="empty">waiting for the first check…</div></div>', {cls: 'c5', tag: '11'})}
   </div>`;
  const render = s => {
    const h = s.host, m = s.memory;
    $('#d-sub').textContent = `${h.os} · kernel ${h.kernel} · ${h.arch} · up ${uptime(h.uptime_seconds)}`;
    const gpus = s.gpus || [];
    $('#d-gpu-box').style.display = gpus.length ? '' : 'none';
    if (gpus.length) {
      const tcol = t => t == null ? 'var(--text)' : t >= 85 ? 'var(--bad)' : t >= 75 ? 'var(--warn)' : 'var(--ok)';
      const val = (label, big, unit, sub, color) => `<div class="gpu-k"><div class="sub">${label}</div>
        <div class="big" style="font-size:26px${color ? ';color:' + color : ''}">${big}<small>${unit}</small></div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
      $('#d-gpu').innerHTML = gpus.map(g => `<div class="gpu-row">
        <div class="gpu-k"><div class="sub">card</div><b style="font-size:16px">${esc(g.name)}</b>
          <div class="sub">${g.clock != null ? g.clock.toFixed(0) + ' MHz' : ''}</div></div>
        ${val('temperature', g.temp != null ? g.temp.toFixed(0) : '—', '°C', g.temp >= 85 ? 'hot' : g.temp >= 75 ? 'warm' : 'cool', tcol(g.temp))}
        ${val('power', (g.power_estimated ? '≈' : '') + (g.power != null ? g.power.toFixed(0) : '—'), ' W',
              g.power_estimated ? 'estimated: this card doesn\'t measure it' : g.limit ? 'of ' + g.limit.toFixed(0) + ' W max' : '')}
        ${val('load', g.load != null ? g.load.toFixed(0) : '—', '%', '')}
        ${val('video engine', g.encoder != null ? Math.max(g.encoder, g.decoder || 0).toFixed(0) : '—', g.encoder != null ? '%' : '',
              (g.encoder || g.decoder) ? 'converting a video now' : g.encoder != null ? 'idle' : 'not reported')}
        ${val('memory', g.mem_used != null ? (g.mem_used / 1024).toFixed(1) : '—', g.mem_total ? ' / ' + (g.mem_total / 1024).toFixed(0) + ' GB' : '', '')}
        ${val('fan', g.fan != null ? g.fan.toFixed(0) : '—', g.fan != null ? '%' : '', g.fan == null ? 'not reported' : '')}
      </div>`).join('');
    }
    $('#d-cpu').innerHTML = `<div class="row"><div class="big" style="color:${col(s.cpu.percent)}">${s.cpu.percent.toFixed(1)}<small>%</small></div>
      <div class="sub" style="text-align:right">${esc(h.cpu_model)}</div></div>
      <div class="cores">${s.cpu.per_core.map((p, i) => `<div class="core" title="core ${i}: ${p}%"><i style="height:${p}%;background:${col(p)}"></i><span>${i}</span></div>`).join('')}</div>
      <div class="chart"><span class="lbl">100%</span>${chart([{data: s.history.cpu, color: 'var(--accent)'}], 100)}</div>
      <div class="stat-row"><div><div class="k">load 1m</div><div class="v">${s.cpu.load[0].toFixed(2)}</div></div>
      <div><div class="k">5m</div><div class="v">${s.cpu.load[1].toFixed(2)}</div></div>
      <div><div class="k">15m</div><div class="v">${s.cpu.load[2].toFixed(2)}</div></div>
      <div><div class="k">${s.cpu.power_w != null ? 'power' : 'cores'}</div><div class="v">${s.cpu.power_w != null ? s.cpu.power_w.toFixed(1) + ' W' : h.cores}</div></div></div>`;
    $('#d-mem').innerHTML = `<div class="row"><div class="big" style="color:${col(m.percent)}">${m.percent.toFixed(1)}<small>%</small></div>
      <div class="sub">${bytes(m.used)} / ${bytes(m.total)}</div></div>
      <div class="meter"><i style="width:${m.percent}%;background:${col(m.percent)}"></i></div>
      <div class="chart"><span class="lbl">100%</span>${chart([{data: s.history.mem, color: 'var(--accent2)'}], 100)}</div>
      <div class="stat-row"><div><div class="k">used</div><div class="v">${bytes(m.used)}</div></div>
      <div><div class="k">free</div><div class="v">${bytes(m.available)}</div></div>
      <div><div class="k">swap</div><div class="v">${m.swap_total ? bytes(m.swap_used) : 'off'}</div></div></div>`;
    const rx = s.network.reduce((a, n) => a + n.rx_rate, 0), tx = s.network.reduce((a, n) => a + n.tx_rate, 0);
    const peak = Math.max(...s.history.rx, ...s.history.tx, 1);
    $('#d-net').innerHTML = `<div class="row"><div><div class="sub">↓ RX</div><div class="big" style="font-size:24px">${rate(rx)}</div></div>
      <div style="text-align:right"><div class="sub">TX ↑</div><div class="big" style="font-size:24px">${rate(tx)}</div></div></div>
      <div class="chart"><span class="lbl">peak ${rate(peak)}</span>${chart([{data: s.history.rx, color: 'var(--accent)'}, {data: s.history.tx, color: 'var(--warn)'}], peak)}</div>
      <div class="legend"><span><i style="background:var(--accent)"></i>download</span><span><i style="background:var(--warn)"></i>upload</span></div>
      <div class="stat-row">${s.network.slice(0, 4).map(n => `<div><div class="k">${esc(n.iface)}</div><div class="v" style="font-size:11px">↓${rate(n.rx_rate)}<br>↑${rate(n.tx_rate)}</div></div>`).join('')}</div>`;
    const vol = (name, sub, d) => `<div class="item"><div class="row"><span class="mono">${icon('disk')} ${esc(name)}</span>
      <span class="sub">${bytes(d.used)} / ${bytes(d.total)} · <b style="color:${col(d.percent)}">${d.percent}%</b></span></div>
      <div class="meter"><i style="width:${d.percent}%;background:${col(d.percent)}"></i></div><div class="sub">${sub}</div></div>`;
    $('#d-disks').innerHTML = (s.shares.length ? `<div class="section-h" style="margin-top:0">shares</div>` +
      s.shares.map(sh => sh.missing ? `<div class="item"><span class="pill bad">missing</span> ${esc(sh.name)}</div>` : vol(sh.name, `${bytes(sh.free)} free`, sh)).join('') : '') +
      `<div class="section-h">block devices</div>` + (s.disks.map(d => vol(d.mount, `${esc(d.device)} · ${esc(d.fs)} · ${bytes(d.free)} free`, d)).join('') || '<div class="empty">no volumes</div>');
    $('#d-sys').innerHTML = [['hostname', h.hostname], ['os', h.os], ['kernel', h.kernel], ['arch', h.arch], ['cpu', h.cpu_model],
      ['cores', h.cores], ['uptime', uptime(h.uptime_seconds)], ['address', h.ips.join(', ') || '–'], ['processes', s.processes.count]]
      .map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('');
    const maxRss = Math.max(1, ...s.processes.top.map(p => p.rss));
    $('#d-procs').innerHTML = `<table class="proc"><tr><th>pid</th><th>process</th><th class="r">rss</th><th></th></tr>${s.processes.top.map(p =>
      `<tr><td style="color:var(--faint)">${p.pid}</td><td>${esc(p.name)}</td><td class="r">${bytes(p.rss)}</td><td class="bar"><i style="width:${p.rss / maxRss * 100}%"></i></td></tr>`).join('')}</table>`;
    $('#d-svcs').innerHTML = s.services.length ? `<table class="kv">${s.services.map(v => `<tr><td><span class="led ${v.state === 'active' ? '' : v.state === 'failed' ? 'bad' : 'off'}"></span> ${esc(v.name)}</td>
      <td><span class="pill ${esc(v.state)}">${esc(v.state)}</span></td></tr>`).join('')}</table>`
      : `<div class="empty" style="padding:16px">none monitored${ME.user.admin ? '<br><a href="#/admin">configure</a>' : ''}</div>`;
    $('#d-temps').innerHTML = s.temperatures.length ? `<table class="kv">${s.temperatures.map(t =>
      `<tr><td>${esc(t.label)}</td><td style="color:${t.celsius >= 80 ? 'var(--bad)' : t.celsius >= 65 ? 'var(--warn)' : 'var(--text)'}">${t.celsius.toFixed(1)}°C</td></tr>`).join('')}</table>`
      : '<div class="empty" style="padding:16px">no sensors exposed</div>';
    $('#d-raid').innerHTML = s.raid.length ? panel('Software RAID', `<table class="kv">${s.raid.map(r =>
      `<tr><td><span class="led ${r.degraded ? 'bad' : ''}"></span> ${esc(r.name)} · ${esc(r.level)} · ${esc(r.devices.join(' '))}</td>
       <td>${r.sync ? `<span class="pill warn">${esc(r.sync)}</span> ` : ''}<span class="pill ${r.degraded ? 'bad' : 'good'}">${r.degraded ? 'degraded' : 'healthy'} ${esc(r.health)}</span></td></tr>`).join('')}</table>`, {tag: '09'}) : '';
  };
  statListeners.add(render);
  const renderHealth = H => {
    const sevPill = s => `<span class="pill ${s === 'crit' ? 'bad' : s === 'warn' ? 'warn' : ''}">${s === 'crit' ? 'critical' : s === 'warn' ? 'warning' : 'info'}</span>`;
    const hidden = H.hidden || [];
    $('#d-alerts').style.display = H.alerts.length || hidden.length ? '' : 'none';
    const sevName = {crit: 'Critical', warn: 'Warning', info: 'Notice'};
    $('#d-alerts').innerHTML = H.alerts.map(a => `<div class="alert-box ${a.severity}" role="alert">
       <div class="al-icon">${icon(a.severity === 'info' ? 'bell' : 'alert')}</div>
       <div class="al-body"><div class="al-k">${sevName[a.severity]} · since ${when(a.since)}</div>
         <div class="al-t">${esc(a.title)}</div><div class="al-m">${esc(a.message)}</div></div>
       ${ME.user.admin ? `<button class="al-x" type="button" data-dismiss="${esc(a.key)}" aria-label="Dismiss this alert" title="Dismiss: hide until it changes or clears">${icon('x')}</button>` : ''}</div>`).join('') +
      (hidden.length ? `<div class="al-hidden">${hidden.length} dismissed alert${hidden.length > 1 ? 's' : ''}: ${hidden.map(a =>
        `<button class="linkbtn" type="button" data-undismiss="${esc(a.key)}" title="Show it again">${esc(a.title)}</button>`).join(', ')}</div>` : '');
    $('#d-alerts').onclick = async e => {
      const b = e.target.closest('[data-dismiss],[data-undismiss]'); if (!b) return;
      const undo = !!b.dataset.undismiss;
      try {
        await api('api/alerts/dismiss', {method: 'POST', body: {key: b.dataset.dismiss || b.dataset.undismiss, undo}});
        toast(undo ? 'alert shown again' : 'dismissed: it comes back if it changes or gets worse');
        pollHealth();
      } catch (err) { fail(err); }
    };
    const h = H.health;
    if (!h) {
      $('#d-smart').innerHTML = `<div class="empty">No health data yet. The check runs every 30 minutes as root.<br>If this stays empty, run <code>sudo stratum update</code>.</div>`;
      $('#d-updates').innerHTML = '<div class="empty">No update data yet.</div>';
      return;
    }
    const sm = h.smart || {};
    // one row per disk: name and status on top, the numbers below; fits a phone as well as a monitor
    $('#d-smart').innerHTML = sm.disks && sm.disks.length ? `<div class="dh-list">${sm.disks.map(d => `<div class="dh ${d.status}">
       <div class="dh-top"><div class="dh-name"><b>${esc(d.model)}</b><div class="sub">${esc(d.device)} · ${esc(d.type)}${d.capacity ? ' · ' + bytes(d.capacity) : ''}</div></div>
         <span class="pill ${d.status === 'ok' ? 'good' : d.status === 'fail' ? 'bad' : d.status === 'warn' ? 'warn' : ''}">${d.status === 'ok' ? 'healthy' : d.status === 'fail' ? 'failing' : d.status === 'warn' ? 'warning' : d.status}</span></div>
       <div class="dh-nums">${d.life_left != null ? `<span><i>life left</i>${d.life_left}%</span>` : ''}${d.temp != null ? `<span><i>temp</i>${d.temp}°C</span>` : ''}${d.hours != null ? `<span><i>powered on</i>${Math.round(d.hours / 24)} days</span>` : ''}</div>
       ${d.reasons.length ? `<div class="dh-why">${esc(d.reasons.join(' · '))}</div>` : ''}</div>`).join('')}</div>
       <div class="sub" style="padding:8px 14px">checked ${H.age != null ? uptime(H.age) + ' ago' : ''}</div>`
      : `<div class="empty">${esc(sm.reason || 'No disks report health data')}</div>`;
    const u = h.updates || {};
    $('#d-updates').innerHTML = !u.supported ? `<div class="empty">Update status is shown on Debian/Ubuntu (apt) systems.</div>` : `<table class="kv">
       <tr><td>automatic security updates</td><td><span class="pill ${u.auto ? 'good' : 'warn'}">${u.auto ? 'on' : 'off'}</span></td></tr>
       <tr><td>updates available</td><td>${u.pending ?? '—'}${u.security ? ` <span class="pill warn">${u.security} security</span>` : ''}</td></tr>
       <tr><td>last automatic run</td><td>${u.last_auto_run ? when(u.last_auto_run) : 'not yet'}</td></tr>
       <tr><td>last packages installed</td><td>${u.last_install ? when(u.last_install) : '—'}</td></tr>
       <tr><td>restart needed</td><td>${u.reboot_required ? '<span class="pill warn">yes</span>' : 'no'}</td></tr></table>
       ${ME.user.admin ? '<div class="toolbar" style="margin:12px 0 0"><a href="#/admin"><button>Manage updates</button></a></div>' : ''}`;
  };
  healthListeners.add(renderHealth);

  // ---- now playing + movie night
  const nightBtn = () => {
    const b = $('#d-night'); if (!b) return;
    b.className = NIGHT.on ? 'primary' : '';
    b.innerHTML = `${icon('video')} ${NIGHT.on ? 'Movie night on · until ' + new Date(NIGHT.until * 1000).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : 'Movie night'}`;
  };
  $('#d-night').onclick = async () => {
    try { NIGHT = await api('api/movienight', {method: 'POST', body: {on: !NIGHT.on, hours: 4}}); nightBtn();
      toast(NIGHT.on ? 'movie night on: background jobs wait, only critical alerts buzz your phone' : 'movie night off'); } catch (e) { fail(e); }
  };
  const renderNow = d => {
    NIGHT = d.movie_night; nightBtn();
    const box = $('#d-now'); if (!box) return;
    box.style.display = d.now.length ? '' : 'none';
    box.innerHTML = d.now.length ? panel(`${icon('play')} Now playing`, `<table class="tbl">${d.now.map(n => `<tr>
      <td style="width:28px">${icon(n.kind === 'audio' ? 'audio' : 'video')}</td>
      <td><b>${esc(n.meta && n.meta.title ? n.meta.title + (n.meta.year ? ' (' + n.meta.year + ')' : '') : trackTitle(n.name))}</b><div class="sub">${esc(n.folder || n.share)}</div></td>
      <td class="sub">${esc([n.user, n.device].filter(Boolean).join(' · '))}</td>
      <td style="width:30%"><div class="meter"><i style="width:${n.dur ? Math.min(n.pos / n.dur * 100, 100) : 0}%"></i></div>
        <div class="sub">${n.paused ? 'paused · ' : ''}${clock(n.pos)} / ${clock(n.dur)}</div></td></tr>`).join('')}</table>`, {tag: '▶', flush: true}) : '';
  };
  // ---- power & cost
  const money = (v, cur) => v == null ? '—' : `${v.toFixed(v < 10 ? 2 : 0)} ${cur.toLowerCase() === 'nok' || cur.toLowerCase() === 'sek' ? 'kr' : cur}`;
  const hh = t => new Date(t * 1000).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  const renderEnergy = e => {
    const cur = e.currency, max = Math.max(...e.prices_today.filter(x => x != null), 0.01);
    const bars = e.prices_today.map((p, h) => `<div title="${pad(h)}:00 · ${p == null ? 'no price' : p.toFixed(2) + ' ' + cur + '/kWh'}"
       style="flex:1;height:${p == null ? 4 : Math.max(p / max * 100, 4)}%;background:${h === e.hour_now ? 'var(--accent)' : p == null ? 'var(--line)' : 'var(--line2)'};border-radius:2px 2px 0 0"></div>`).join('');
    $('#d-energy').innerHTML = `<div class="grid" style="gap:16px">
      <div class="c3"><div class="sub">power now</div><div class="big">${e.watts.toFixed(0)}<small> W</small></div>
        <div class="sub">${e.measured ? (e.gpu_watts ? `measured CPU + graphics card (${e.gpu_watts.toFixed(0)} W) + rest of PC` : 'measured CPU + rest of PC') : 'estimate (set in Administration)'}</div></div>
      <div class="c3"><div class="sub">price now</div><div class="big" style="font-size:26px">${e.price_now == null ? '—' : e.price_now.toFixed(2)}<small> ${esc(cur)}/kWh</small></div>
        <div class="sub">${e.area === 'fixed' ? 'fixed price' : 'spot price, area ' + esc(e.area)}${e.price_error ? ' · <span style="color:var(--warn)">' + esc(e.price_error) + '</span>' : ''}</div></div>
      <div class="c3"><div class="sub">today</div><div class="big" style="font-size:26px">${money(e.today.cost, cur)}</div>
        <div class="sub">${e.today.kwh.toFixed(2)} kWh · yesterday ${money(e.yesterday.cost, cur)}</div></div>
      <div class="c3"><div class="sub">this month</div><div class="big" style="font-size:26px">${money(e.month.cost, cur)}</div>
        <div class="sub">${e.month.estimate != null ? 'on track for ' + money(e.month.estimate, cur) : ''} · ~${Math.round(e.per_year_kwh)} kWh/year</div></div>
      <div class="c12"><div class="row"><span class="sub">price per hour today${e.cheapest ? ` · cheapest 3 hours ahead: <b style="color:var(--ok)">${hh(e.cheapest.start)}–${hh(e.cheapest.end)}</b>` : ''}</span>
        <span class="sub">00 — 12 — 23</span></div>
        <div style="display:flex;gap:3px;align-items:flex-end;height:60px;margin-top:6px">${bars}</div></div></div>`;
  };
  let extraTimer;
  const pollExtra = async () => {
    try { renderNow(await api('api/now')); } catch (e) {}
    try { renderEnergy(await api('api/energy')); } catch (e) {}
    extraTimer = setTimeout(pollExtra, 10000);
  };
  pollExtra();
  cleanup = () => clearTimeout(extraTimer);
  if (HEALTH) renderHealth(HEALTH); else pollHealth();
  if (STATS) render(STATS);
}

// ---------------------------------------------------------------- lightbox
function lightbox(items, idx) {
  const box = document.createElement('div');
  box.className = 'lightbox';
  const show = () => {
    const it = items[idx];
    box.innerHTML = `<img src="${fileUrl(it.share, it.path, 1)}" alt="">
      <button class="lb-btn close" data-a="close">${icon('x')}</button>
      ${items.length > 1 ? `<button class="lb-btn prev" data-a="prev">${icon('left')}</button><button class="lb-btn next" data-a="next">${icon('right')}</button>` : ''}
      <div class="cap">[${idx + 1}/${items.length}] ${esc(it.name)}<a href="${fileUrl(it.share, it.path)}">download</a></div>`;
  };
  const move = d => { idx = (idx + d + items.length) % items.length; show(); };
  const close = () => { box.remove(); document.removeEventListener('keydown', key); };
  const key = e => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') move(-1); else if (e.key === 'ArrowRight') move(1); };
  box.onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'close' || e.target === box) close(); else if (a === 'prev') move(-1); else if (a === 'next') move(1);
  };
  document.addEventListener('keydown', key);
  show(); document.body.appendChild(box);
}

// ---------------------------------------------------------------- files
async function viewFiles(parts) {
  const share = parts[0], path = parts.slice(1).filter(Boolean).join('/');
  if (!share) {
    const d = await api('api/shares');
    view().innerHTML = pageHead('storage / shares', 'File manager', `${d.shares.length} share(s) available`) +
      (d.shares.length ? `<div class="share-cards">${d.shares.map(s => `<section class="panel" data-share="${esc(s.name)}">
        <div class="ph">${icon('disk')} ${esc(s.name)}<span class="right">${s.media ? '<span class="pill good">media</span> ' : ''}<span class="pill ${s.writable ? '' : 'warn'}">${s.writable ? 'rw' : 'ro'}</span></span></div>
        <div class="pb">${s.missing ? '<div class="err">folder missing</div>' : `<div class="row"><span class="big" style="font-size:22px">${bytes(s.free)}</span><span class="sub">free of ${bytes(s.total)}</span></div>
        <div class="meter"><i style="width:${s.used / s.total * 100}%;background:${col(s.used / s.total * 100)}"></i></div>`}</div></section>`).join('')}</div>`
        : '<div class="empty">No shares are available to you.</div>');
    $$('[data-share]').forEach(el => el.onclick = () => location.hash = route(['files', el.dataset.share]));
    return;
  }
  const d = await api('api/files/list?' + qs({share, path}));
  const sel = new Set();
  let entries = d.entries, searching = false;
  const crumbs = () => {
    const segs = path ? path.split('/') : [];
    return `<div class="crumbs"><a href="#/files">shares</a><span>/</span><a href="${route(['files', share])}">${esc(share)}</a>` +
      segs.map((s, i) => `<span>/</span><a href="${route(['files', share, ...segs.slice(0, i + 1)])}">${esc(s)}</a>`).join('') + '</div>';
  };
  const w = d.writable;
  view().innerHTML = pageHead('storage / files', esc(share), `${entries.length} item(s)${w ? '' : ' · <span class="pill warn">read-only</span>'}`) + crumbs() +
    `<div class="toolbar" id="f-tools">
      ${w ? `<button class="primary" data-a="upload">${icon('upload')} Upload</button><button data-a="upload-dir">${icon('upload')} Folder</button>
      <button data-a="mkdir">${icon('plus')} New folder</button>` : ''}
      <button data-a="zip" disabled>${icon('download')} Download</button>
      ${w ? `<button data-a="rename" disabled>${icon('edit')} Rename</button><button class="danger" data-a="delete" disabled>${icon('trash')} Delete</button>` : ''}
      <span class="spacer"></span>
      <input type="search" id="f-search" placeholder="search this folder…" style="width:220px">
    </div>
    <section class="panel" id="f-panel"><div id="f-list"></div></section>
    ${w ? `<div class="sub" style="margin-top:10px">Upload from any PC on your network: open <code>${esc(location.protocol + '//' + ((STATS && STATS.host.ips[0]) || location.hostname) + (location.port ? ':' + location.port : ''))}</code> in its browser, or drag files onto this list. Large files resume automatically if the connection drops.</div>` : ''}
    <input type="file" id="f-up" multiple hidden><input type="file" id="f-updir" webkitdirectory hidden>`;

  const draw = () => {
    const head = `<div class="frow head"><input type="checkbox" id="f-all" ${searching ? 'disabled' : ''}><span></span><span>name</span><span class="num">size</span><span class="num date">modified</span><span></span></div>`;
    $('#f-list').innerHTML = head + (entries.length ? entries.map((e, i) => `<div class="frow ${sel.has(e.name) ? 'sel' : ''}" data-i="${i}">
      <input type="checkbox" data-sel="${i}" ${sel.has(e.name) ? 'checked' : ''} ${searching ? 'disabled' : ''}>
      ${icon(kindIcon(e.kind), 'ftype ' + e.kind)}
      <span class="name" data-open="${i}">${esc(e.name)}${e.path ? `<span class="path">/${esc(parentOf(e.path))}</span>` : ''}</span>
      <span class="num">${e.dir ? '—' : bytes(e.size)}</span><span class="num date">${when(e.mtime)}</span>
      <span class="acts"><button class="icon" title="Download" data-dl="${i}">${icon('download')}</button>
      ${w && !searching ? `<button class="icon" title="Rename" data-rn="${i}">${icon('edit')}</button><button class="icon" title="Delete" data-del="${i}">${icon('trash')}</button>` : ''}</span>
    </div>`).join('') : `<div class="empty">${searching ? 'no matches' : 'empty folder' + (w ? ' — drop files here to upload' : '')}</div>`);
    const n = sel.size;
    $$('[data-a="zip"]').forEach(b => b.disabled = !n);
    $$('[data-a="rename"]').forEach(b => b.disabled = n !== 1);
    $$('[data-a="delete"]').forEach(b => b.disabled = !n);
    const all = $('#f-all'); if (all) all.checked = n && n === entries.length;
  };
  const full = e => e.path ?? joinPath(path, e.name);
  const open = e => {
    const p = full(e);
    if (e.dir) return location.hash = route(['files', share, ...p.split('/')]);
    const siblings = entries.filter(x => x.kind === e.kind && !x.dir);
    if (e.kind === 'video') return location.hash = route(['watch', share, ...p.split('/')]);
    if (e.kind === 'image') return lightbox(siblings.map(x => ({share, path: full(x), name: x.name})), siblings.indexOf(e));
    if (e.kind === 'audio') return playQueue(siblings.map(x => ({share, path: full(x), name: x.name, folder: parentOf(full(x))})), siblings.indexOf(e));
    location.href = fileUrl(share, p);
  };
  const rename = async e => {
    const name = prompt('New name:', e.name);
    if (!name || name === e.name) return;
    try { await api('api/files/rename', {method: 'POST', body: {share, path: full(e), name}}); toast('renamed'); navigate(); } catch (err) { fail(err); }
  };
  const remove = async list => {
    if (!confirm(`Permanently delete ${list.length === 1 ? '"' + list[0].name + '"' : list.length + ' items'}?\nThis cannot be undone.`)) return;
    try { await api('api/files/delete', {method: 'POST', body: {share, paths: list.map(full)}}); toast(`deleted ${list.length} item(s)`); navigate(); } catch (err) { fail(err); }
  };
  $('#f-list').onclick = e => {
    const t = e.target.closest('[data-open],[data-dl],[data-rn],[data-del],[data-sel],#f-all');
    if (!t) return;
    if (t.id === 'f-all') { if (t.checked) entries.forEach(x => sel.add(x.name)); else sel.clear(); return draw(); }
    const i = +(t.dataset.open ?? t.dataset.dl ?? t.dataset.rn ?? t.dataset.del ?? t.dataset.sel), en = entries[i];
    if ('sel' in t.dataset) { t.checked ? sel.add(en.name) : sel.delete(en.name); return draw(); }
    if ('open' in t.dataset) return open(en);
    if ('dl' in t.dataset) return location.href = en.dir ? 'api/files/zip?' + qs({share, p: full(en)}) : fileUrl(share, full(en));
    if ('rn' in t.dataset) return rename(en);
    if ('del' in t.dataset) return remove([en]);
  };
  $('#f-tools').onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    const chosen = entries.filter(x => sel.has(x.name));
    if (a === 'upload') $('#f-up').click();
    if (a === 'upload-dir') $('#f-updir').click();
    if (a === 'mkdir') {
      const name = prompt('Folder name:');
      if (name) api('api/files/mkdir', {method: 'POST', body: {share, path, name}}).then(() => { toast('folder created'); navigate(); }, fail);
    }
    if (a === 'zip') {
      if (chosen.length === 1 && !chosen[0].dir) location.href = fileUrl(share, full(chosen[0]));
      else location.href = 'api/files/zip?' + new URLSearchParams([['share', share], ...chosen.map(x => ['p', full(x)])]);
    }
    if (a === 'rename' && chosen.length === 1) rename(chosen[0]);
    if (a === 'delete' && chosen.length) remove(chosen);
  };
  $('#f-up').onchange = e => { uploadFiles([...e.target.files], share, path); e.target.value = ''; };
  $('#f-updir').onchange = e => { uploadFiles([...e.target.files], share, path); e.target.value = ''; };
  $('#f-search').onkeydown = async e => {
    if (e.key !== 'Enter') return;
    const q = e.target.value.trim();
    if (!q) { searching = false; entries = d.entries; sel.clear(); return draw(); }
    try { const r = await api('api/files/search?' + qs({share, path, q})); searching = true; sel.clear(); entries = r.results; draw(); } catch (err) { fail(err); }
  };
  if (w) {
    const p = view();
    p.ondragover = e => { e.preventDefault(); $('#f-panel').classList.add('dropzone'); };
    p.ondragleave = e => { if (!p.contains(e.relatedTarget)) $('#f-panel').classList.remove('dropzone'); };
    p.ondrop = e => { e.preventDefault(); $('#f-panel').classList.remove('dropzone'); if (e.dataTransfer.files.length) uploadFiles([...e.dataTransfer.files], share, path); };
    cleanup = () => { p.ondragover = p.ondragleave = p.ondrop = null; };
  }
  draw();
}

// Uploads go up in 32 MB pieces. If the network drops or the PC sleeps, each file picks up where
// it stopped; uploading the same file again later also resumes instead of starting over.
const CHUNK = 32 * 1024 * 1024;
const UP = {active: 0, rows: []};
window.addEventListener('beforeunload', e => { if (UP.active) { e.preventDefault(); e.returnValue = ''; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const eta = s => !isFinite(s) || s <= 0 ? '' : s < 60 ? `${Math.ceil(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m ${pad(Math.floor(s % 60))}s` : `${Math.floor(s / 3600)}h ${pad(Math.floor(s % 3600 / 60))}m`;

function putChunk(url, blob, onProgress, row) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    row.xhr = x;
    x.open('PUT', url);
    x.setRequestHeader('X-Stratum', '1');
    x.upload.onprogress = e => onProgress(e.loaded);
    x.onload = () => {
      let data = {}; try { data = JSON.parse(x.responseText); } catch (e) {}
      if (x.status < 300) res(data); else { const err = new Error(data.error || x.statusText || 'upload failed'); err.status = x.status; rej(err); }
    };
    x.onerror = x.ontimeout = () => rej(new Error('connection lost'));
    x.onabort = () => rej(new Error('cancelled'));
    x.send(blob);
  });
}

async function uploadOne(f, share, path, row) {
  const name = f.webkitRelativePath || f.name, base = {share, path, name, total: f.size};
  const statusUrl = 'api/files/upload-status?' + qs(base);
  let offset = (await api(statusUrl)).received, tries = 0;
  const startOffset = offset, t0 = performance.now();
  const show = done => {
    const pct = f.size ? done / f.size * 100 : 100, secs = (performance.now() - t0) / 1000, speed = (done - startOffset) / Math.max(secs, 0.001);
    row.bar.style.width = pct + '%';
    row.status.textContent = `${pct.toFixed(1)}% · ${bytes(done)} / ${bytes(f.size)}` + (secs > 1 && speed > 0 ? ` · ${rate(speed)} · ${eta((f.size - done) / speed)} left` : '');
  };
  if (offset) row.status.textContent = `resuming from ${bytes(offset)}…`;
  while (true) {
    if (row.cancelled) throw new Error('cancelled');
    const end = Math.min(offset + CHUNK, f.size);
    try {
      const r = await putChunk('api/files/upload?' + qs({...base, offset}), f.slice(offset, end), loaded => show(offset + loaded), row);
      tries = 0; offset = r.received; show(offset);
      if (r.done) return r;
    } catch (e) {
      if (row.cancelled) throw new Error('cancelled');
      if (e.status && e.status !== 409 && e.status < 500) throw e;          // e.g. no permission, disk full
      if (++tries > 60) throw new Error('gave up after repeated connection errors');
      const wait = Math.min(2 * tries, 15);
      for (let i = wait; i > 0; i--) { if (row.cancelled) throw new Error('cancelled'); row.status.textContent = `${e.message} · retrying in ${i}s`; await sleep(1000); }
      try { offset = (await api(statusUrl)).received; } catch (err) {}
    }
  }
}

async function uploadFiles(list, share, path, onDone) {
  if (!list.length) return;
  let box = $('#uploads');
  if (!box) {
    box = document.createElement('section');
    box.id = 'uploads'; box.className = 'panel uploads';
    box.innerHTML = `<div class="ph">${icon('upload')} transfers<span class="right"><span id="up-sum"></span> <button class="icon" id="up-close" title="Hide">${icon('x')}</button></span></div><div class="pb" id="up-list"></div>`;
    document.body.appendChild(box);
    $('#up-close').onclick = () => { if (!UP.active || confirm('Uploads are still running. Cancel them?')) { UP.rows.forEach(r => { r.cancelled = true; r.xhr?.abort(); }); box.remove(); UP.rows = []; } };
  }
  const rows = list.map(f => {
    const el = document.createElement('div'); el.className = 'u';
    el.innerHTML = `<div class="row"><span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(f.webkitRelativePath || f.name)}">${esc(f.webkitRelativePath || f.name)}</span>
      <button class="icon" title="Cancel">${icon('x')}</button></div><div class="meter"><i style="width:0"></i></div><div class="sub">queued · ${bytes(f.size)} → ${esc(share)}/${esc(path)}</div>`;
    $('#up-list').appendChild(el);
    const row = {el, bar: $('.meter i', el), status: $('.sub', el), cancelled: false, xhr: null};
    $('button', el).onclick = () => { row.cancelled = true; row.xhr?.abort(); };
    UP.rows.push(row);
    return row;
  });
  const sum = () => { const done = UP.rows.filter(r => r.finished).length; const s = $('#up-sum'); if (s) s.textContent = `${done}/${UP.rows.length}`; };
  sum();
  clearTimeout(UP.hideTimer);  // a new upload keeps the panel open
  UP.active++;
  let ok = 0;
  for (let i = 0; i < list.length; i++) {
    const row = rows[i];
    if (row.cancelled) { row.status.textContent = 'cancelled'; continue; }
    try {
      await uploadOne(list[i], share, path, row);
      ok++; row.finished = true; row.status.textContent = `done · ${bytes(list[i].size)}`; row.status.style.color = 'var(--ok)'; row.bar.style.width = '100%';
      $('button', row.el).remove();
    } catch (e) {
      row.finished = true; row.bar.style.background = e.message === 'cancelled' ? 'var(--faint)' : 'var(--bad)';
      row.status.textContent = e.message === 'cancelled' ? 'cancelled · upload the same file again to resume' : e.message;
      row.status.style.color = e.message === 'cancelled' ? 'var(--dim)' : 'var(--bad)';
    }
    sum();
  }
  UP.active--;
  toast(`uploaded ${ok} of ${list.length} file(s)`, ok < list.length);
  clearTimeout(UP.hideTimer);
  if (!UP.active && UP.rows.every(r => r.finished && !r.bar.style.background))
    UP.hideTimer = setTimeout(() => { if (!UP.active) { box.remove(); UP.rows = []; } }, 8000);
  if (onDone) onDone();
  else if (location.hash.startsWith(route(['files', share]))) navigate();
}

// ---------------------------------------------------------------- videos
async function viewVideos() {
  const [lib, prog] = await Promise.all([api('api/media/library?kind=video'), api('api/media/progress')]);
  const pmap = new Map(prog.items.map(p => [p.share + '\n' + p.path, p]));
  const items = lib.items;
  const cont = prog.items.filter(p => p.dur && p.pos > 15 && p.pos < p.dur * 0.93)
    .filter(p => items.some(i => i.share === p.share && i.path === p.path)).sort((a, b) => b.t - a.t).slice(0, 8);
  const byKey = new Map(items.map(i => [i.share + '\n' + i.path, i]));
  const tile = it => {
    const p = pmap.get(it.share + '\n' + it.path), pct = p && p.dur ? Math.min(p.pos / p.dur * 100, 100) : 0;
    const m = it.meta || (byKey.get(it.share + '\n' + it.path) || {}).meta || {};
    const title = m.title ? m.title + (m.episode ? ' · ' + m.episode : '') : stem(it.name);
    return `<div class="tile ${m.poster ? 'poster' : ''}" data-w="${esc(it.share)}\n${esc(it.path)}"><div class="art">${icon('video')}
      <img loading="lazy" data-hide src="${m.poster ? 'api/media/poster?' + qs({share: it.share, path: it.path}) : thumbUrl(it.share, it.path)}" alt="">
      <span class="badge">${esc(ext(it.name || it.path))}</span>${pct ? `<span class="prog" style="width:${pct}%"></span>` : ''}
      <span class="play">${icon('play')}</span></div>
      <div class="t" title="${esc(it.name)}">${esc(title)}</div>
      <div class="s">${m.year ? m.year + ' · ' : ''}${m.rating ? '★ ' + m.rating + ' · ' : ''}${p && p.dur ? `${clock(p.pos)} / ${clock(p.dur)}` : esc(it.folder || it.share)}</div></div>`;
  };
  const draw = q => {
    const f = q ? items.filter(i => (i.path + ' ' + ((i.meta || {}).title || '')).toLowerCase().includes(q)) : items;
    const groups = new Map();
    // A folder holding a single film ("Rush.Hour.1998.1080p.BluRay…/film.mkv") is not a section of its own:
    // it joins the folder above it, so a movie collection reads as one shelf.
    const perFolder = new Map();
    f.forEach(i => { const k = i.share + '/' + (i.folder || ''); perFolder.set(k, (perFolder.get(k) || 0) + 1); });
    const shelf = i => {
      let folder = i.folder || '';
      while (folder && perFolder.get(i.share + '/' + folder) === 1 && !f.some(o => o !== i && o.share === i.share && (o.folder || '').startsWith(folder + '/')))
        folder = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
      return folder ? `${i.share} / ${folder.replace(/\//g, ' / ')}` : i.share;
    };
    f.forEach(i => { const k = shelf(i); groups.has(k) || groups.set(k, []); groups.get(k).push(i); });
    $('#v-body').innerHTML = (cont.length && !q ? `<div class="section-h">continue watching <span class="n">${cont.length}</span></div><div class="tiles">${cont.map(p => tile({share: p.share, path: p.path, name: p.name, folder: parentOf(p.path)})).join('')}</div>` : '') +
      ([...groups].map(([k, list]) => `<div class="section-h">${esc(k)} <span class="n">${list.length}</span></div><div class="tiles">${list.map(tile).join('')}</div>`).join('') ||
       `<div class="empty">${q ? 'no matches' : lib.scanning ? 'scanning library…' : 'No videos yet. Put video files in a media share (for example Media/Movies) and they appear here.'}</div>`);
  };
  const dests = [];
  if (!ME.user.readonly) {
    const sh = (await api('api/shares')).shares.filter(x => x.media && x.writable && !x.missing);
    for (const x of sh) {
      dests.push({share: x.name, path: ''});
      try { (await api('api/files/list?' + qs({share: x.name, path: ''}))).entries.filter(e => e.dir).forEach(e => dests.push({share: x.name, path: e.name})); } catch (e) {}
    }
  }
  const pick = Math.max(0, dests.findIndex(d => /^movies?$/i.test(d.path)));
  const upl = dests.length ? `<select id="v-dest" title="Upload to">${dests.map((d, i) => `<option value="${i}" ${i === pick ? 'selected' : ''}>${esc(d.share)}/${esc(d.path)}</option>`).join('')}</select>
    <button class="primary" id="v-up">${icon('upload')} Upload videos</button><input type="file" id="v-file" multiple accept="video/*,.mkv,.avi,.ts,.m2ts,.wmv,.flv,.srt,.vtt" hidden>` : '';
  view().innerHTML = pageHead('media / videos', 'Videos', `${items.length} title(s)${lib.scanned_at ? ' · indexed ' + when(lib.scanned_at) : ''}${ME.ffmpeg ? '' : ' · ffmpeg not installed'}`,
    `<input type="search" id="v-q" placeholder="filter…" style="width:200px">${upl}`) + '<div id="v-body"></div>';
  if (dests.length) {
    $('#v-up').onclick = () => $('#v-file').click();
    $('#v-file').onchange = e => {
      const d = dests[+$('#v-dest').value];
      uploadFiles([...e.target.files], d.share, d.path, () => setTimeout(() => { if (location.hash.startsWith('#/videos')) navigate(); }, 2500));
      e.target.value = '';
    };
  }
  $('#v-q').oninput = e => draw(e.target.value.trim().toLowerCase());
  $('#v-body').onclick = e => { const t = e.target.closest('[data-w]'); if (t) { const [s, p] = t.dataset.w.split('\n'); location.hash = route(['watch', s, ...p.split('/')]); } };
  draw('');
}

async function viewWatch(parts) {
  const share = parts[0], path = parts.slice(1).join('/');
  const info = await api('api/media/info?' + qs({share, path}));
  // Choose how to play: the file as-is if this browser really can, otherwise live conversion
  // (one continuous stream for most browsers, HLS pieces for iPhone/iPad/Safari). If a method
  // fails, the next one is tried automatically.
  const probe = document.createElement('video');
  const e = ext(info.name);
  const canDirect = info.native && (e === 'webm' ? !!probe.canPlayType('video/webm; codecs="vp9, opus"')
    : !!probe.canPlayType('video/mp4; codecs="avc1.4d401f, mp4a.40.2"'));
  const canHls = !!probe.canPlayType('application/vnd.apple.mpegurl');
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Android/.test(navigator.userAgent));
  const modes = [];
  if (canDirect) modes.push('direct');
  if (info.can_transcode) {
    if (canHls && isApple) modes.push('hls', 'stream'); else modes.push('stream'); if (canHls && !isApple) modes.push('hls');
  }
  let mode = modes[0] || 'none';
  let transcode = mode !== 'direct';
  view().innerHTML = pageHead('media / player', esc(stem(info.name)),
    [info.width ? `${info.width}×${info.height}` : '', info.vcodec, info.acodec, bytes(info.size), info.duration ? clock(info.duration) : ''].filter(Boolean).map(esc).join(' · '),
    `<a href="#/videos"><button>${icon('left')} Library</button></a><a href="${fileUrl(share, path)}"><button>${icon('download')} Download</button></a>`) +
    `<div class="watch"><div id="w-msg"></div><div class="screen"><video id="vid" controls playsinline preload="metadata"></video>
     <div class="seek" id="w-seekbar" style="display:none"><span id="w-cur">0:00</span><input type="range" id="w-seek" min="0" max="${Math.floor(info.duration || 0)}" value="0" step="1"><span>${clock(info.duration)}</span></div></div>
     <div class="meta"><span id="w-mode"></span>
      ${info.subtitles.length ? `<span class="pill">${info.subtitles.length} subtitle track(s)</span>` : ''}<span id="w-resume"></span></div></div>`;
  // movie information (poster, year, rating, description)
  api('api/media/meta?' + qs({share, path})).then(r => {
    const m = r.meta, box = document.createElement('div');
    box.className = 'movie-info';
    const ok = m && m.status === 'ok';
    box.innerHTML = `${ok && m.poster ? `<img class="mi-poster" src="api/media/poster?${qs({share, path})}" alt="">` : ''}
      <div class="mi-body">${ok ? `<div class="mi-title">${esc(m.title)}${m.episode ? ' · ' + esc(m.episode) : ''} <span class="sub">${m.year || ''}</span></div>
        <div class="sub">${m.rating ? '★ ' + m.rating + ' · ' : ''}${m.link ? `<a href="${esc(m.link)}" target="_blank" rel="noopener noreferrer">${esc(m.source)}</a>` : esc(m.source || '')}</div>
        <p class="mi-overview">${esc(m.overview || '')}</p>`
        : `<div class="sub">${m ? (m.status === 'removed' ? "Poster and movie info removed: the video's own picture is shown. Use Fix match to look it up again."
            : m.status === 'error' ? "Couldn't look up this title right now (is the server online?)." : `No match found for “${esc(m.query || '')}”.`) : 'Looking up movie information…'}</div>`}
        ${ME.user.admin ? `<div class="toolbar" style="margin:8px 0 0"><button data-fix>${icon('edit')} Fix match</button>
          ${ok ? `<button data-unposter>${icon('x')} Remove poster</button>` : ''}</div>` : ''}</div>`;
    const anchor = $('.watch .meta'); if (!anchor) return;
    anchor.after(box);
    const rm = box.querySelector('[data-unposter]');
    if (rm) rm.onclick = async () => {
      if (!confirm('Remove the poster and movie info for this video? Its own picture is shown instead, and Stratum won\'t look it up again (Fix match can).')) return;
      try { await api('api/media/meta/remove', {method: 'POST', body: {share, path}}); toast('poster removed'); navigate(); }
      catch (err) { fail(err); }
    };
    const fx = box.querySelector('[data-fix]');
    if (fx) fx.onclick = () => {
      const md = modal(`<h3>Fix movie information</h3><form class="form" style="max-width:none">
        <div class="sub">File: <code>${esc(info.name)}</code></div>
        <label>title<input type="text" name="title" value="${esc((m && (m.query || m.title)) || stem(info.name))}" required></label>
        <div style="display:flex;gap:8px"><label style="flex:1">year (optional)<input type="text" name="year" value="${esc((m && (m.query_year || m.year)) || '')}"></label>
        <label style="flex:1">type<select name="kind"><option value="movie" ${m && m.kind === 'tv' ? '' : 'selected'}>movie</option><option value="tv" ${m && m.kind === 'tv' ? 'selected' : ''}>TV series</option></select></label></div>
        <div class="toolbar" style="margin:0"><button class="primary" type="submit">Look up</button><button type="button" data-close>Cancel</button></div></form>`);
      md.querySelector('form').onsubmit = async ev => {
        ev.preventDefault(); const f = new FormData(ev.target);
        try { await api('api/media/meta/fix', {method: 'POST', body: {share, path, title: f.get('title'), year: f.get('year'), kind: f.get('kind')}}); md.remove(); toast('updated'); navigate(); }
        catch (err) { fail(err); }
      };
    };
  }).catch(() => {});
  const v = $('#vid');
  if (mode === 'none') {
    $('#w-msg').innerHTML = `<div class="notice">This format (${esc(ext(info.name))}${info.vcodec ? ', ' + esc(info.vcodec) : ''}) can't play in a browser directly. Install <code>ffmpeg</code> on the server to convert it while it plays, or download the file.</div>`;
    return;
  }
  let offset = 0, lastSave = 0;
  const dur = () => info.duration || v.duration || 0;
  const pos = () => offset + (v.currentTime || 0);
  const setTracks = () => {
    $$('track', v).forEach(t => t.remove());
    info.subtitles.forEach((s, i) => {
      const t = document.createElement('track');
      t.kind = 'subtitles'; t.label = s.label; t.srclang = s.label.length <= 3 ? s.label : 'und';
      t.src = 'api/media/subtitle?' + qs({share, path: s.path, shift: transcode ? offset : 0});
      if (i === 0) t.default = true;
      v.appendChild(t);
    });
  };
  let hlsId = null;
  const stopHls = () => { if (hlsId) { api('api/media/hls/stop', {method: 'POST', body: {id: hlsId}}).catch(() => {}); hlsId = null; } };
  const showMode = () => {
    transcode = mode !== 'direct';
    $('#w-seekbar').style.display = transcode ? '' : 'none';
    $('#w-mode').innerHTML = mode === 'direct' ? '<span class="pill good">direct play</span>'
      : `<span class="pill warn">live transcode${mode === 'hls' ? ' · HLS' : ''}</span>`;
  };
  let stallTimer = null;
  const load = async (t, autoplay = true) => {
    clearTimeout(stallTimer);
    // Some browsers just wait forever on a stream they can't use: give each method 30 seconds.
    stallTimer = setTimeout(() => { if (v.readyState < 2 && v.getAttribute('src')) nextMode(); }, 30000);
    showMode();
    offset = transcode ? t : 0;
    if (mode === 'hls') {
      stopHls();
      try {
        const r = await api('api/media/hls', {method: 'POST', body: {share, path, t: Math.floor(t)}});
        hlsId = r.id; v.src = r.url;
      } catch (err) { return failed(err.message); }
    } else {
      stopHls();
      v.src = mode === 'stream' ? 'api/media/stream?' + qs({share, path, t: Math.floor(t)}) : fileUrl(share, path, 1);
    }
    setTracks();
    if (!transcode && t) v.addEventListener('loadedmetadata', () => { v.currentTime = t; }, {once: true});
    if (autoplay) v.play().catch(() => {});
  };
  const failed = msg => { const m = String(msg).trim(); $('#w-msg').innerHTML = `<div class="err">${esc(m)}${/[.!?]$/.test(m) ? '' : '.'} Try downloading the file.</div>`; };
  const nextMode = async () => {
    const i = modes.indexOf(mode);
    if (i >= 0 && i < modes.length - 1) {
      mode = modes[i + 1];
      $('#w-msg').innerHTML = `<div class="notice">That didn't play here, trying another way…</div>`;
      setTimeout(() => { if ($('#w-msg')) $('#w-msg').innerHTML = ''; }, 4000);
      await load(pos());
      return;
    }
    // Out of options: ask the server what went wrong.
    clearTimeout(stallTimer);
    let why = `This browser can't play the video (code ${v.error ? v.error.code : '?'}).`;
    const ask = mode === 'stream' ? 'api/media/stream?' + qs({share, path, t: Math.floor(pos())}) : mode === 'hls' ? v.getAttribute('src') : null;
    if (ask) {
      try { const r = await fetch(ask, {headers: {Range: 'bytes=0-1'}});
        if (!r.ok) why = (await r.json()).error || why; else if (r.body) r.body.cancel(); } catch (e) {}
    }
    v.removeAttribute('src'); stopHls();
    failed(why);
  };
  const save = (force) => {
    const p = pos();
    if (!dur() || (!force && Math.abs(p - lastSave) < 10)) return;
    lastSave = p;
    api('api/media/progress', {method: 'POST', body: {share, path, pos: p, dur: dur()}}).catch(() => {});
  };
  let lastBeat = 0;
  const beat = () => { lastBeat = Date.now(); reportPlaying({share, path, pos: pos(), dur: dur(), paused: v.paused}); };
  v.onplay = beat;
  v.ontimeupdate = () => {
    if (Date.now() - lastBeat > 10000) beat();
    save(false);
    const sk = $('#w-seek');
    if (transcode && sk && !sk.matches(':active')) { sk.value = Math.floor(pos()); $('#w-cur').textContent = clock(pos()); }
  };
  v.onpause = () => { save(true); beat(); };
  v.onended = () => api('api/media/progress', {method: 'POST', body: {share, path, pos: dur(), dur: dur()}}).catch(() => {});
  v.onerror = () => { if (v.error && v.getAttribute('src')) { clearTimeout(stallTimer); nextMode(); } };
  v.addEventListener('loadeddata', () => clearTimeout(stallTimer));
  // seek bar for converted streams (shown only when converting)
  $('#w-seek').oninput = e => { $('#w-cur').textContent = clock(+e.target.value); };
  $('#w-seek').onchange = e => load(+e.target.value);
  const p = info.progress;
  if (p && p.pos > 30 && p.dur && p.pos < p.dur - 60) {
    load(p.pos);
    $('#w-resume').innerHTML = `<span class="sub">resumed at ${clock(p.pos)}</span> <button data-a="restart">start over</button>`;
    $('[data-a="restart"]').onclick = () => { load(0); $('#w-resume').innerHTML = ''; };
  } else load(0);
  cleanup = () => { clearTimeout(stallTimer); save(true); reportStopped(); stopHls(); v.ontimeupdate = v.onpause = v.onended = v.onerror = v.onplay = null; v.pause(); v.removeAttribute('src'); v.load(); };
}

// ---------------------------------------------------------------- music
const P = {queue: [], i: -1, audio: new Audio(), offset: 0, transcode: false, dur: 0, shuffle: false, repeat: false};
P.audio.preload = 'auto';

function playQueue(items, i) { P.queue = items; playAt(i); }
async function playAt(i) {
  if (i < 0 || i >= P.queue.length) return;
  P.i = i;
  const t = P.queue[i];
  P.transcode = !NATIVE_AUDIO.includes(ext(t.name)) && ME.ffmpeg;
  P.dur = 0;
  loadAudio(0);
  renderPlayer();
  if (P.transcode) api('api/media/info?' + qs({share: t.share, path: t.path})).then(x => { P.dur = x.duration || 0; updatePlayer(); }).catch(() => {});
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({title: trackTitle(t.name), album: (t.folder || '').split('/').pop(), artist: (t.folder || '').split('/').slice(-2, -1)[0] || '',
      artwork: t.cover ? [{src: thumbUrl(t.share, t.cover)}] : []});
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  }
  $$('.tracks .tr').forEach(el => el.classList.toggle('now', el.dataset.k === t.share + '\n' + t.path));
}
function loadAudio(t) {
  const it = P.queue[P.i];
  P.offset = P.transcode ? t : 0;
  P.audio.src = P.transcode ? 'api/media/stream?' + qs({share: it.share, path: it.path, t: Math.floor(t)}) : fileUrl(it.share, it.path, 1);
  if (!P.transcode && t) P.audio.currentTime = t;
  P.audio.play().catch(() => {});
}
function step(d) {
  if (!P.queue.length) return;
  if (P.shuffle && P.queue.length > 1) { let n; do { n = Math.floor(Math.random() * P.queue.length); } while (n === P.i); return playAt(n); }
  let n = P.i + d;
  if (n >= P.queue.length) { if (!P.repeat) return; n = 0; }
  if (n < 0) n = 0;
  playAt(n);
}
P.audio.onended = () => step(1);
P.audio.onloadedmetadata = () => { if (!P.transcode && isFinite(P.audio.duration)) P.dur = P.audio.duration; updatePlayer(); };
P.audio.ontimeupdate = () => updatePlayer();
P.audio.onplay = P.audio.onpause = () => { updatePlayer(); musicBeat(true); };
let musicLast = 0;
function musicBeat(force) {
  const t = P.queue[P.i]; if (!t) return;
  if (!force && Date.now() - musicLast < 10000) return;
  musicLast = Date.now();
  reportPlaying({share: t.share, path: t.path, cover: t.cover || '', pos: P.offset + (P.audio.currentTime || 0), dur: P.dur, paused: P.audio.paused});
}
P.audio.addEventListener('timeupdate', () => musicBeat(false));

function renderPlayer() {
  const root = $('#player-root'); if (!root) return;
  const t = P.queue[P.i]; if (!t) { root.innerHTML = ''; return; }
  document.body.classList.add('has-player');
  root.innerHTML = `<div class="player">
    <div class="np"><div class="cv">${t.cover ? `<img src="${thumbUrl(t.share, t.cover)}" data-hide alt="">` : icon('audio')}</div>
     <div class="txt"><div>${esc(trackTitle(t.name))}</div><div class="sub">${esc(t.folder || t.share)} · ${P.i + 1}/${P.queue.length}${P.transcode ? ' · transcoding' : ''}</div></div></div>
    <div class="ctl"><div class="btns">
      <button data-p="shuffle" class="${P.shuffle ? 'on' : ''}" title="Shuffle">${icon('shuffle')}</button>
      <button data-p="prev" title="Previous">${icon('prev')}</button>
      <button data-p="toggle" class="play" title="Play/pause" id="p-toggle">${icon(P.audio.paused ? 'play' : 'pause')}</button>
      <button data-p="next" title="Next">${icon('next')}</button>
      <button data-p="repeat" class="${P.repeat ? 'on' : ''}" title="Repeat">${icon('repeat')}</button></div>
     <div class="pos"><span id="p-cur">0:00</span><input type="range" id="p-seek" min="0" max="1" step="1" value="0"><span id="p-dur">0:00</span></div></div>
    <div class="vol">${icon('vol')}<input type="range" id="p-vol" min="0" max="1" step="0.01" value="${P.audio.volume}" style="width:110px">
     <button class="icon" data-p="close" title="Stop">${icon('x')}</button></div></div>`;
  root.onclick = e => {
    const a = e.target.closest('[data-p]')?.dataset.p;
    if (a === 'toggle') P.audio.paused ? P.audio.play() : P.audio.pause();
    if (a === 'prev') (P.audio.currentTime > 4 && !P.transcode) ? (P.audio.currentTime = 0) : step(-1);
    if (a === 'next') step(1);
    if (a === 'shuffle') { P.shuffle = !P.shuffle; e.target.closest('button').classList.toggle('on', P.shuffle); }
    if (a === 'repeat') { P.repeat = !P.repeat; e.target.closest('button').classList.toggle('on', P.repeat); }
    if (a === 'close') stopPlayer();
  };
  $('#p-vol').oninput = e => { P.audio.volume = +e.target.value; };
  $('#p-seek').onchange = e => { const v = +e.target.value; if (P.transcode) loadAudio(v); else P.audio.currentTime = v; };
  updatePlayer();
}
function updatePlayer() {
  const seek = $('#p-seek'); if (!seek) return;
  const cur = P.offset + (P.audio.currentTime || 0);
  seek.max = Math.max(1, Math.floor(P.dur));
  if (!seek.matches(':active')) seek.value = Math.floor(cur);
  $('#p-cur').textContent = clock(cur); $('#p-dur').textContent = clock(P.dur);
  const tg = $('#p-toggle'); if (tg) tg.innerHTML = icon(P.audio.paused ? 'play' : 'pause');
}
function stopPlayer() { if (P.queue.length) reportStopped(); P.audio.pause(); P.audio.removeAttribute('src'); P.queue = []; P.i = -1; const r = $('#player-root'); if (r) r.innerHTML = ''; document.body.classList.remove('has-player'); }

async function viewMusic(parts) {
  const lib = await api('api/media/library?kind=audio');
  const albums = new Map();
  lib.items.forEach(i => { const k = i.share + '\n' + i.folder; albums.has(k) || albums.set(k, []); albums.get(k).push(i); });
  const label = f => (f || '').split('/').pop() || 'Unsorted';
  const artist = f => (f || '').split('/').slice(-2, -1)[0] || '';
  if (parts.length >= 1 && parts[0]) {
    const share = parts[0], folder = parts.slice(1).join('/');
    const tracks = albums.get(share + '\n' + folder) || [];
    const cover = tracks.find(t => t.cover)?.cover;
    const total = tracks.reduce((a, t) => a + t.size, 0);
    view().innerHTML = `<div class="album-head"><div class="art">${cover ? `<img src="${thumbUrl(share, cover)}" data-hide alt="">` : icon('audio')}</div>
      <div><div class="crumb sub">ALBUM · ${esc(share)}</div><h1 class="title" style="font-size:28px">${esc(label(folder))}</h1>
      <div class="subtitle">${esc(artist(folder))}${artist(folder) ? ' · ' : ''}${tracks.length} tracks · ${bytes(total)}</div>
      <div class="toolbar" style="margin-top:12px"><button class="primary" data-a="play">${icon('play')} Play</button><button data-a="shuffle">${icon('shuffle')} Shuffle</button>
      <a href="#/music"><button>${icon('left')} All albums</button></a></div></div></div>
      <section class="panel"><div class="tracks">${tracks.map((t, i) => `<div class="tr" data-i="${i}" data-k="${esc(t.share)}\n${esc(t.path)}"><span class="n">${pad(i + 1)}</span>
       <span class="nm">${esc(trackTitle(t.name))}</span><span class="n">${esc(ext(t.name))} · ${bytes(t.size)}</span></div>`).join('') || '<div class="empty">album not found</div>'}</div></section>`;
    const q = tracks.map(t => ({...t}));
    $('.tracks').onclick = e => { const r = e.target.closest('[data-i]'); if (r) playQueue(q, +r.dataset.i); };
    $('[data-a="play"]').onclick = () => { P.shuffle = false; playQueue(q, 0); };
    $('[data-a="shuffle"]').onclick = () => { P.shuffle = true; playQueue(q, Math.floor(Math.random() * q.length)); };
    const cur = P.queue[P.i]; if (cur) $$('.tracks .tr').forEach(el => el.classList.toggle('now', el.dataset.k === cur.share + '\n' + cur.path));
    return;
  }
  const list = [...albums].sort((a, b) => label(a[1][0].folder).localeCompare(label(b[1][0].folder)));
  view().innerHTML = pageHead('media / music', 'Music', `${list.length} album(s) · ${lib.items.length} track(s)`,
    `<input type="search" id="m-q" placeholder="filter albums…" style="width:220px">`) + '<div class="tiles" id="m-body"></div>';
  const draw = q => {
    $('#m-body').innerHTML = list.filter(([k]) => !q || k.toLowerCase().includes(q)).map(([k, tr]) => {
      const cover = tr.find(t => t.cover)?.cover, f = tr[0].folder;
      return `<div class="tile square" data-k="${esc(k)}"><div class="art">${icon('audio')}${cover ? `<img loading="lazy" data-hide src="${thumbUrl(tr[0].share, cover)}" alt="">` : ''}
        <span class="play">${icon('play')}</span></div><div class="t">${esc(label(f))}</div><div class="s">${esc(artist(f) || tr[0].share)} · ${tr.length} tracks</div></div>`;
    }).join('') || `<div class="empty" style="grid-column:1/-1">${lib.scanning ? 'scanning library…' : 'No music yet. Put audio files in a media share, one folder per album (for example Media/Music/Artist/Album).'}</div>`;
  };
  $('#m-q').oninput = e => draw(e.target.value.trim().toLowerCase());
  $('#m-body').onclick = e => { const t = e.target.closest('[data-k]'); if (t) { const [s, f] = t.dataset.k.split('\n'); location.hash = route(['music', s, ...(f ? f.split('/') : [''])]); } };
  draw('');
}

// ---------------------------------------------------------------- photos
async function viewPhotos() {
  const lib = await api('api/media/library?kind=image');
  const groups = new Map();
  lib.items.forEach(i => { const k = `${i.share}/${i.folder}`.replace(/\/$/, ''); groups.has(k) || groups.set(k, []); groups.get(k).push(i); });
  const gl = [...groups];
  view().innerHTML = pageHead('media / photos', 'Photos', `${lib.items.length} photo(s) in ${gl.length} album(s)`) +
    (gl.map(([k, list], gi) => `<div class="section-h">${esc(k)} <span class="n">${list.length}</span></div>
      <div class="photos">${list.map((p, i) => `<div class="ph" data-g="${gi}" data-i="${i}"><img loading="lazy" data-hide src="${thumbUrl(p.share, p.path)}" alt="${esc(p.name)}"></div>`).join('')}</div>`).join('') ||
     `<div class="empty">${lib.scanning ? 'scanning library…' : 'No photos yet. Put pictures in a media share (for example Media/Photos).'}</div>`);
  view().onclick = e => { const t = e.target.closest('[data-g]'); if (t) lightbox(gl[+t.dataset.g][1], +t.dataset.i); };
  cleanup = () => { view().onclick = null; };
}

// ---------------------------------------------------------------- admin
async function viewAdmin() {
  if (!ME.user.admin) return viewDashboard();
  const [cfg, us] = await Promise.all([api('api/admin/config'), api('api/admin/users')]);
  let shares = cfg.shares.map(s => ({...s, allow: (s.allow || []).join(', ')}));
  view().innerHTML = pageHead('control / administration', 'Administration', `data directory <code>${esc(cfg.data_dir)}</code>`) + `<div class="grid">
    ${panel('Media engine', `<table class="kv"><tr><td>ffmpeg</td><td>${cfg.ffmpeg ? `<span class="pill good">online</span> ${esc(cfg.ffmpeg)}` : '<span class="pill warn">not installed</span>'}</td></tr>
      <tr><td>thumbnails</td><td>${cfg.ffmpeg ? 'enabled' : 'disabled'}</td></tr><tr><td>live transcoding</td><td>${cfg.ffmpeg ? 'enabled' : 'disabled'}</td></tr>
      <tr><td>hardware encoding</td><td>${cfg.hw && cfg.hw.nvenc ? '<span class="pill good">nvidia card</span>' : cfg.hw && cfg.hw.vaapi ? '<span class="pill good">intel quick sync</span>' : '<span class="pill warn">processor (no hardware)</span>'}</td></tr></table>
      <div class="sub" style="margin-top:8px">${esc(cfg.hw ? cfg.hw.status : '')}</div>
      <div class="toolbar" style="margin:12px 0 0"><button data-a="rescan">${icon('refresh')} Rescan media library</button></div>`, {cls: 'c4', tag: 'A1'})}
    ${panel('Users', '<div id="a-users"></div>', {cls: 'c8', tag: 'A2', flush: true})}
    ${panel('Shares', '<div id="a-shares"></div>', {cls: 'c12', tag: 'A3', flush: true, right: 'folders exposed over the web'})}
    ${panel('Movie information', '<div id="a-meta"></div>', {cls: 'c6', tag: 'B1', right: 'posters, descriptions, ratings'})}
    ${panel('Electricity price', '<div id="a-energy"></div>', {cls: 'c6', tag: 'A8', right: 'for the cost meter on Overview'})}
    ${panel('Network devices', '<div id="a-devices"></div>', {cls: 'c6', tag: 'A9', flush: true, right: 'alerts when something new joins'})}
    ${panel('Notifications', '<div id="a-notify"></div>', {cls: 'c6', tag: 'A6', right: 'push alerts to your phone'})}
    ${panel('Updates & power', '<div id="a-updates"></div>', {cls: 'c6', tag: 'A7'})}
    ${panel('Display panels', '<div id="a-panels"></div>', {cls: 'c12', tag: 'A5', flush: true, right: 'always-on stats screens, e.g. a tablet next to the server'})}
    ${panel('Monitored services', `<div class="form" style="max-width:none"><label>systemd units, comma separated<input type="text" id="a-svcs" value="${esc(cfg.services.join(', '))}" placeholder="ssh, smbd, docker, nginx"></label>
      <div><button class="primary" data-a="save">Save shares &amp; services</button></div></div>`, {cls: 'c12', tag: 'A4'})}
  </div>`;

  const drawUsers = users => {
    $('#a-users').innerHTML = `<table class="tbl"><tr><th>user</th><th>role</th><th>access</th><th></th></tr>${users.map(u => `<tr>
      <td class="mono">${icon('user')} ${esc(u.name)}${u.name === ME.user.name ? ' <span class="sub">(you)</span>' : ''}</td>
      <td><span class="pill ${u.admin ? 'good' : ''}">${u.admin ? 'admin' : 'user'}</span></td>
      <td><span class="pill ${u.readonly ? 'warn' : ''}">${u.readonly ? 'read-only' : 'read-write'}</span></td>
      <td style="text-align:right;white-space:nowrap">
       <button data-u="pw" data-n="${esc(u.name)}">Password</button>
       ${u.name !== ME.user.name ? `<button data-u="admin" data-n="${esc(u.name)}">${u.admin ? 'Revoke admin' : 'Make admin'}</button>` : ''}
       <button data-u="ro" data-n="${esc(u.name)}">${u.readonly ? 'Allow writes' : 'Read-only'}</button>
       ${u.name !== ME.user.name ? `<button class="danger" data-u="del" data-n="${esc(u.name)}">${icon('trash')}</button>` : ''}</td></tr>`).join('')}</table>
     <form class="toolbar" id="a-add" style="padding:12px 14px;margin:0;border-top:1px solid var(--line)">
      <input type="text" name="username" placeholder="new username" required style="width:150px">
      <input type="password" name="password" placeholder="password (8+ chars)" required minlength="8" style="width:170px" autocomplete="new-password">
      <label class="check"><input type="checkbox" name="admin"> admin</label><label class="check"><input type="checkbox" name="readonly"> read-only</label>
      <button class="primary" type="submit">${icon('plus')} Add user</button></form>`;
    $('#a-add').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      try { drawUsers((await api('api/admin/users', {method: 'POST', body: {action: 'add', username: f.get('username'), password: f.get('password'), admin: !!f.get('admin'), readonly: !!f.get('readonly')}})).users); toast('user created'); }
      catch (err) { fail(err); }
    };
  };
  $('#a-users').onclick = async e => {
    const b = e.target.closest('[data-u]'); if (!b) return;
    const name = b.dataset.n, u = (await api('api/admin/users')).users.find(x => x.name === name);
    let body;
    if (b.dataset.u === 'pw') { const pw = prompt(`New password for ${name} (8+ characters):`); if (!pw) return; body = {action: 'update', username: name, password: pw}; }
    if (b.dataset.u === 'admin') body = {action: 'update', username: name, admin: !u.admin};
    if (b.dataset.u === 'ro') body = {action: 'update', username: name, readonly: !u.readonly};
    if (b.dataset.u === 'del') { if (!confirm(`Delete user ${name}?`)) return; body = {action: 'delete', username: name}; }
    try { drawUsers((await api('api/admin/users', {method: 'POST', body})).users); toast('saved'); } catch (err) { fail(err); }
  };
  drawUsers(us.users);

  const drawShares = () => {
    $('#a-shares').innerHTML = `<table class="tbl"><tr><th style="width:16%">name</th><th>folder on server</th><th>read-only</th><th>media</th><th style="width:20%">allowed users (empty = all)</th><th></th></tr>
     ${shares.map((s, i) => `<tr data-i="${i}"><td><input type="text" data-f="name" value="${esc(s.name)}"></td><td><input type="text" data-f="path" value="${esc(s.path)}" placeholder="/srv/media"></td>
      <td><input type="checkbox" data-f="readonly" ${s.readonly ? 'checked' : ''}></td><td><input type="checkbox" data-f="media" ${s.media ? 'checked' : ''}></td>
      <td><input type="text" data-f="allow" value="${esc(s.allow)}" placeholder="${esc(cfg.users.join(', '))}"></td>
      <td><button class="danger" data-rm="${i}">${icon('trash')}</button></td></tr>`).join('')}</table>
     <div class="toolbar" style="padding:12px 14px;margin:0;border-top:1px solid var(--line)"><button data-add>${icon('plus')} Add share</button>
      <span class="sub">The server account must be able to read (and, for uploads, write) each folder.</span></div>`;
  };
  $('#a-shares').oninput = e => {
    const tr = e.target.closest('[data-i]'), f = e.target.dataset.f; if (!tr || !f) return;
    shares[+tr.dataset.i][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
  $('#a-shares').onclick = e => {
    if (e.target.closest('[data-add]')) { shares.push({name: '', path: '', readonly: false, media: false, allow: ''}); drawShares(); }
    const rm = e.target.closest('[data-rm]'); if (rm && confirm('Remove this share? Files on disk are not deleted.')) { shares.splice(+rm.dataset.rm, 1); drawShares(); }
  };
  drawShares();

  // ---- notifications
  const drawNotify = n => {
    $('#a-notify').innerHTML = `<form class="form" id="n-form" style="max-width:none">
      <div class="sub">Alerts go to the free <b>ntfy</b> app (Android, iPhone, or ntfy.sh in a browser). Install it, tap <b>+</b>, and subscribe to the topic below.
       Anyone who knows the topic name can read it, so keep the long random name.</div>
      <label class="check"><input type="checkbox" name="enabled" ${n.enabled ? 'checked' : ''}> Send push notifications</label>
      <label>ntfy server<input type="text" name="server" value="${esc(n.server)}"></label>
      <label>topic<div style="display:flex;gap:6px"><input type="text" name="topic" value="${esc(n.topic)}" style="flex:1" placeholder="press New">
        <button type="button" data-n="new">New</button></div></label>
      <label>notify me about<select name="min_severity">${[['info', 'everything, including "restart needed"'], ['warn', 'warnings and critical problems'], ['crit', 'critical problems only']]
        .map(([v, l]) => `<option value="${v}" ${n.min_severity === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="toolbar" style="margin:0"><button class="primary" type="submit">Save</button><button type="button" data-n="test">${icon('bell')} Send test</button></div></form>`;
  };
  drawNotify(await api('api/admin/notify'));
  $('#a-notify').addEventListener('click', async e => {
    const b = e.target.closest('[data-n]'); if (!b) return;
    if (b.dataset.n === 'new') {
      const r = crypto.getRandomValues(new Uint8Array(9));
      $('#n-form [name=topic]').value = 'stratum-' + [...r].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 16);
    }
    if (b.dataset.n === 'test') { try { await api('api/admin/notify/test', {method: 'POST', body: {}}); toast('test sent: check your phone'); } catch (err) { fail(err); } }
  });
  $('#a-notify').addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      drawNotify(await api('api/admin/notify', {method: 'POST', body: {enabled: !!f.get('enabled'), server: f.get('server'), topic: f.get('topic'), min_severity: f.get('min_severity')}}));
      toast('notification settings saved');
    } catch (err) { fail(err); }
  });

  // ---- updates & power
  const drawUpdates = H => {
    const u = (H.health && H.health.updates) || {};
    $('#a-updates').innerHTML = `<table class="kv">
      <tr><td>automatic security updates</td><td>${u.supported ? `<span class="pill ${u.auto ? 'good' : 'warn'}">${u.auto ? 'on' : 'off'}</span>` : 'not supported here'}</td></tr>
      <tr><td>updates available</td><td>${u.pending ?? '—'}${u.security ? ` (${u.security} security)` : ''}</td></tr>
      <tr><td>restart needed</td><td>${u.reboot_required ? '<span class="pill warn">yes</span>' : 'no'}</td></tr>
      <tr><td>last checked</td><td>${H.age != null ? uptime(H.age) + ' ago' : 'never'}</td></tr></table>
      <div class="toolbar" style="margin:12px 0 0">
       <button data-u="refresh">${icon('refresh')} Check now</button>
       <button class="primary" data-u="update" ${u.supported ? '' : 'disabled'}>${icon('shield')} Install updates now</button>
       <button class="danger" data-u="reboot">${icon('power')} Restart server</button></div>
      ${H.action_log ? `<pre class="mono sub" style="white-space:pre-wrap;max-height:180px;overflow:auto;margin-top:10px;background:var(--bg2);padding:8px;border-radius:4px">${esc(H.action_log)}</pre>` : ''}`;
  };
  drawUpdates(await api('api/health'));
  $('#a-updates').addEventListener('click', async e => {
    const b = e.target.closest('[data-u]'); if (!b) return;
    const a = b.dataset.u;
    if (a === 'reboot' && !confirm('Restart the server now? Stratum, streams and terminals will be unavailable for a minute or two.')) return;
    if (a === 'update' && !confirm('Install all available updates now? This can take several minutes.')) return;
    try {
      await api('api/admin/action', {method: 'POST', body: {action: a}});
      toast(a === 'reboot' ? 'restarting… reconnect in a minute or two' : a === 'update' ? 'installing updates in the background' : 'checking…');
      setTimeout(async () => { try { drawUpdates(await api('api/health')); } catch (e) {} }, a === 'update' ? 15000 : 4000);
    } catch (err) { fail(err); }
  });

  // ---- movie information
  const drawMeta = mset => {
    $('#a-meta').innerHTML = `<form class="form" id="mi-form" style="max-width:none">
      <label class="check"><input type="checkbox" name="enabled" ${mset.enabled ? 'checked' : ''}> fetch posters and movie information</label>
      <div class="sub">Without a key, Stratum uses Wikipedia (films and series, English). With a free <b>TMDB</b> key you get better posters,
        ratings and your language: sign up at themoviedb.org → Settings → API, and paste the <i>API key</i> or <i>Read access token</i>.</div>
      <label>TMDB key<input type="password" name="tmdb_key" placeholder="${mset.has_tmdb_key ? 'saved (leave empty to keep)' : 'optional'}" autocomplete="off"></label>
      <label>language<input type="text" name="language" value="${esc(mset.language)}" placeholder="en-US, nb-NO, sv-SE…"></label>
      <div class="toolbar" style="margin:0"><button class="primary" type="submit">Save</button>
       ${mset.has_tmdb_key ? '<button type="button" data-mi="clear" class="danger">Remove key</button>' : ''}</div></form>`;
  };
  drawMeta(await api('api/admin/meta'));
  $('#a-meta').addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { drawMeta(await api('api/admin/meta', {method: 'POST', body: {enabled: !!f.get('enabled'), tmdb_key: f.get('tmdb_key') || null, language: f.get('language')}}));
      toast('saved: missing posters will be looked up again'); } catch (err) { fail(err); }
  });
  $('#a-meta').addEventListener('click', async e => {
    if (!e.target.closest('[data-mi=clear]')) return;
    try { drawMeta(await api('api/admin/meta', {method: 'POST', body: {enabled: true, tmdb_key: '', language: $('#mi-form [name=language]').value}})); toast('key removed'); } catch (err) { fail(err); }
  });

  // ---- electricity price
  const drawEnergy = d => {
    const s = d.settings;
    $('#a-energy').innerHTML = `<form class="form" id="e-form" style="max-width:none">
      <label>price area<select name="area"><option value="fixed" ${s.area === 'fixed' ? 'selected' : ''}>Fixed price (I'll type it)</option>
        ${d.areas.map(a => `<option value="${a}" ${s.area === a ? 'selected' : ''}>${a.startsWith('NO') ? 'Norway' : 'Sweden'} ${a} · live spot price</option>`).join('')}</select></label>
      <div class="sub">Norway: NO1 east · NO2 south · NO3 middle · NO4 north · NO5 west. Sweden: SE1 north … SE4 south.</div>
      <div style="display:flex;gap:8px"><label style="flex:1">fixed price per kWh<input type="text" name="fixed_price" value="${s.fixed_price}"></label>
        <label style="width:110px">currency<input type="text" name="currency" value="${esc(s.currency)}"></label></div>
      <label>extra per kWh (grid fee, supplier markup)<input type="text" name="extra" value="${s.extra}"></label>
      <label class="check"><input type="checkbox" name="vat" ${s.vat ? 'checked' : ''}> add 25% VAT</label>
      <div style="display:flex;gap:8px"><label style="flex:1">watts for the rest of the PC<input type="text" name="other_watts" value="${s.other_watts}"></label>
        <label style="flex:1">estimate if CPU power can't be read<input type="text" name="fallback_watts" value="${s.fallback_watts}"></label></div>
      <div class="sub">The CPU's own use is measured. The rest (motherboard, disks, fans, power supply) is an allowance: a plug-in power meter shows the true total.</div>
      <div><button class="primary" type="submit">Save</button></div></form>`;
  };
  drawEnergy(await api('api/admin/energy'));
  $('#a-energy').addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    const num = k => parseFloat(String(f.get(k)).replace(',', '.'));
    try {
      drawEnergy(await api('api/admin/energy', {method: 'POST', body: {area: f.get('area'), fixed_price: num('fixed_price'), currency: f.get('currency'),
        extra: num('extra'), vat: !!f.get('vat'), other_watts: num('other_watts'), fallback_watts: num('fallback_watts')}}));
      toast('electricity settings saved');
    } catch (err) { fail(err); }
  });

  // ---- network devices
  const drawDevices = d => {
    const unknown = d.devices.filter(v => !v.known).length;
    $('#a-devices').innerHTML = `<div class="toolbar" style="padding:10px 14px;margin:0;border-bottom:1px solid var(--line)">
       <label class="check"><input type="checkbox" id="dv-on" ${d.enabled ? 'checked' : ''}> watch for new devices</label>
       <button data-dv="scan">${icon('refresh')} Scan now</button>${unknown ? `<button data-dv="all_known">Mark all ${unknown} as known</button>` : ''}
       <span class="sub" style="margin-left:auto">${d.devices.filter(v => v.online).length} online${d.last_scan ? ' · scanned ' + when(d.last_scan) : ''}</span></div>
      <div style="max-height:420px;overflow:auto"><table class="tbl"><tr><th></th><th>device</th><th>address</th><th></th></tr>${d.devices.map(v => `<tr>
       <td style="width:14px"><span class="led ${v.online ? '' : 'off'}"></span></td>
       <td><input type="text" data-label="${esc(v.mac)}" value="${esc(v.label)}" placeholder="${esc(v.name || 'name this device')}" style="width:100%">
         ${!v.known ? '<span class="pill warn" style="margin-top:4px">new</span>' : ''}${v.private_mac ? ' <span class="sub">private address (phone/tablet)</span>' : ''}</td>
       <td class="mono sub">${esc(v.ip)}<br>${esc(v.mac)}</td>
       <td style="text-align:right;white-space:nowrap">${v.known ? '' : `<button class="primary" data-dv="known" data-mac="${esc(v.mac)}">Known</button>`}
         <button class="icon" title="Forget" data-dv="forget" data-mac="${esc(v.mac)}">${icon('trash')}</button></td></tr>`).join('') ||
       '<tr><td colspan="4" class="sub">No devices seen yet. The first scan runs a minute after Stratum starts.</td></tr>'}</table></div>`;
  };
  drawDevices(await api('api/admin/devices'));
  const devAction = async body => { try { drawDevices(await api('api/admin/devices', {method: 'POST', body})); } catch (err) { fail(err); } };
  $('#a-devices').addEventListener('click', e => {
    const b = e.target.closest('[data-dv]'); if (!b) return;
    if (b.dataset.dv === 'scan') { devAction({action: 'scan'}); toast('scanning… refresh in a few seconds'); return; }
    if (b.dataset.dv === 'forget' && !confirm('Forget this device? If it comes back it will count as new.')) return;
    devAction({action: b.dataset.dv, mac: b.dataset.mac});
  });
  $('#a-devices').addEventListener('change', e => {
    if (e.target.id === 'dv-on') devAction({action: e.target.checked ? 'enable' : 'disable'});
    if (e.target.dataset.label) devAction({action: 'label', mac: e.target.dataset.label, label: e.target.value});
  });

  const panelUrl = location.origin + '/panel';
  const drawPanels = d => {
    $('#a-panels').innerHTML = `<div style="padding:12px 14px;border-bottom:1px solid var(--line)" class="sub">
       On the tablet, open <code>${esc(panelUrl)}</code>. It shows a 6-digit code: approve it below. A paired screen can only show stats.</div>
     ${d.pending.length ? `<table class="tbl"><tr><th>waiting to pair</th><th>from</th><th>name this screen</th><th></th></tr>${d.pending.map(p => `<tr>
       <td class="mono" style="font-size:18px;letter-spacing:.12em;color:var(--accent)">${esc(p.code.slice(0, 3))} ${esc(p.code.slice(3))}</td>
       <td class="sub">${esc(p.ip)}<br>${esc(p.agent.slice(0, 60))}</td>
       <td><input type="text" data-pn="${esc(p.code)}" placeholder="e.g. Tablet on the server" style="width:100%"></td>
       <td style="text-align:right"><button class="primary" data-approve="${esc(p.code)}">Approve</button></td></tr>`).join('')}</table>` : ''}
     <table class="tbl"><tr><th>paired screens</th><th>paired from</th><th>since</th><th></th></tr>
     ${d.panels.map(p => `<tr><td>${esc(p.name)}</td><td class="sub">${esc(p.ip)}</td><td class="sub">${when(p.created)}</td>
       <td style="text-align:right"><button class="danger" data-unpair="${esc(p.id)}">${icon('trash')} Unpair</button></td></tr>`).join('') ||
       '<tr><td colspan="4" class="sub">No screens paired yet.</td></tr>'}</table>`;
  };
  $('#a-panels').onclick = async e => {
    const ap = e.target.closest('[data-approve]'), un = e.target.closest('[data-unpair]');
    try {
      if (ap) {
        const name = ($(`[data-pn="${ap.dataset.approve}"]`)?.value || '').trim();
        drawPanels(await api('api/admin/panels', {method: 'POST', body: {action: 'approve', code: ap.dataset.approve, name}}));
        toast('screen paired');
      }
      if (un && confirm('Unpair this screen? It will ask for a new code.')) {
        drawPanels(await api('api/admin/panels', {method: 'POST', body: {action: 'delete', id: un.dataset.unpair}}));
        toast('screen unpaired');
      }
    } catch (err) { fail(err); }
  };
  let panelTimer;
  const refreshPanels = async () => {
    // keep polling for new codes, but don't wipe a name being typed
    if (!document.activeElement?.matches?.('[data-pn]')) { try { drawPanels(await api('api/admin/panels')); } catch (e) {} }
    panelTimer = setTimeout(refreshPanels, 3000);
  };
  refreshPanels();
  cleanup = () => clearTimeout(panelTimer);

  view().querySelector('.grid').addEventListener('click', async e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'rescan') { try { await api('api/media/rescan', {method: 'POST', body: {}}); toast('library rescan started'); } catch (err) { fail(err); } }
    if (a === 'save') {
      try {
        const res = await api('api/admin/config', {method: 'POST', body: {
          shares: shares.map(s => ({...s, allow: String(s.allow || '').split(',').map(x => x.trim()).filter(Boolean)})),
          services: $('#a-svcs').value.split(',').map(x => x.trim()).filter(Boolean)}});
        shares = res.shares.map(s => ({...s, allow: (s.allow || []).join(', ')})); drawShares(); toast('configuration saved');
      } catch (err) { fail(err); }
    }
  });
}

// ---------------------------------------------------------------- fans
// ---- status light: the CPU cooler's LED shows how the server is doing
async function lightPanel(host) {
  const NAMES = {ok: ['all good', 'green, breathing slowly', 'good'], warn: ['warning', 'yellow, solid', 'warn'], crit: ['critical', 'red, flashing fast', 'bad']};
  const draw = d => {
    const st = d.status || {}, s = d.settings, n = NAMES[d.state] || NAMES.ok;
    const dev = st.device ? `<span class="pill good">${esc(st.device)}</span>` : `<span class="pill warn">no light connected</span>`;
    host.innerHTML = `<div class="grid">${panel(`${icon('bell')} Status light`, `
      <div class="row" style="gap:12px;flex-wrap:wrap"><div>${dev}</div><div class="sub">showing now: <span class="pill ${n[2]}">${n[0]}</span> ${esc(n[1])}${d.testing ? ' (test)' : ''}</div></div>
      ${st.error ? `<div class="sub" style="color:var(--warn);margin-top:8px">${esc(st.error)}</div>` : ''}
      <div class="sub" style="margin-top:10px;line-height:1.6">The light on your CPU cooler shows how the server is doing: <b>green breathing</b> when all is well,
        <b>solid yellow</b> on a warning, <b>fast flashing red</b> when something is critical. Dismissed alerts count as seen (green).
        The cooler's own overheat warning always stays on.</div>
      ${ME.user.admin ? `<div class="row" style="gap:16px;flex-wrap:wrap;margin-top:12px;align-items:center">
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="lt-on" ${s.enabled ? 'checked' : ''}> Use the light for status</label>
        <label style="display:flex;gap:8px;align-items:center">During movie night
          <select id="lt-night">${[['dim', 'dim it'], ['off', 'turn it off'], ['normal', 'leave it']].map(([v, l]) => `<option value="${v}" ${s.night === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <span class="sub">Try it for 15 s:</span>
        ${Object.entries(NAMES).map(([k, v]) => `<button type="button" data-lt="${k}">${v[0]}</button>`).join('')}</div>` : ''}`, {cls: 'c12', right: 'CPU cooler LED'})}</div>`;
  };
  const load = async () => { if (!host.isConnected) return; try { draw(await api('api/lights')); } catch (e) {} setTimeout(load, 5000); };
  host.addEventListener('change', async e => {
    if (!e.target.matches('#lt-on,#lt-night')) return;
    try { draw(await api('api/admin/lights', {method: 'POST', body: {enabled: $('#lt-on').checked, night: $('#lt-night').value}})); toast('status light saved'); } catch (err) { fail(err); }
  });
  host.addEventListener('click', async e => {
    const b = e.target.closest('[data-lt]'); if (!b) return;
    try { draw(await api('api/admin/lights/test', {method: 'POST', body: {state: b.dataset.lt}})); toast('showing it for 15 seconds'); } catch (err) { fail(err); }
  });
  load();
}

// ---- Downloads (BitTorrent through Transmission, set up with: sudo stratum downloads)
async function viewDownloads() {
  if (!ME.user.admin) return viewDashboard();
  view().innerHTML = pageHead('media / downloads', 'Downloads', '<span id="dl-sub">loading…</span>',
    `<button id="dl-pauseall">${icon('pause')} Pause all</button><button id="dl-resumeall">${icon('play')} Resume all</button>`) +
    '<div id="dl-body"><div class="empty">loading…</div></div>';
  let data = null, timer = null, rulesDrawn = false;
  const hist = {down: [], up: []};
  const rate = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB/s' : b >= 1024 ? (b / 1024).toFixed(0) + ' KB/s' : b > 0 ? b + ' B/s' : '—';
  const eta = s => s < 0 ? '' : s < 60 ? s + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : s < 86400 ? (s / 3600).toFixed(1) + ' h' : Math.round(s / 86400) + ' days';
  const stCls = t => t.error ? 'bad' : t.status === 'downloading' ? 'good' : t.status === 'sharing' ? 'info' : t.status === 'done' ? 'good' : t.status === 'paused' ? 'warn' : '';
  const spark = (pts, color) => { const m = Math.max(...pts, 1); return `<svg viewBox="0 0 120 30" preserveAspectRatio="none" style="width:100%;height:34px;margin-top:6px"><polyline fill="none" stroke="${color}" stroke-width="1.6" points="${pts.map((v, i) => `${i * 120 / Math.max(pts.length - 1, 1)},${29 - v / m * 26}`).join(' ')}"/></svg>`; };
  const toggle = (key, on, label, sub) => `<label class="tr-rule"><input type="checkbox" data-rule="${key}" ${on ? 'checked' : ''} hidden><span class="tr-sw ${on ? 'on' : ''}"><i></i></span><span><b>${label}</b><span class="sub">${sub}</span></span></label>`;

  const drawSetup = () => {
    $('#dl-sub').textContent = 'not set up yet';
    $('#dl-body').innerHTML = `<div class="grid">${panel('Set up downloads', `
      <p>Downloads use <b>Transmission</b>, a well-known torrent program. Run this once in the terminal:</p>
      <pre class="code">sudo stratum downloads</pre>
      <p class="sub">It runs Transmission as Stratum's own user (so the files are yours to rename and delete), keeps its control port on
        this server only, and protects it with a random password. Take it away again with <code>sudo stratum downloads remove</code>;
        files you downloaded are kept.</p>
      <p class="sub">Only download things you're allowed to: Linux installers, open and public-domain films, your own files. Torrents
        also share what you download with others.</p>`, {cls: 'c12', tag: 'D0'})}</div>`;
  };

  const draw = () => {
    const d = data;
    if (!d.installed) return drawSetup();
    const ts = d.torrents || [];
    const n = k => ts.filter(t => t.status === k).length;
    $('#dl-sub').textContent = d.error ? 'Transmission is not answering' :
      `${n('downloading')} downloading · ${n('sharing')} sharing · ↓ ${rate(d.down)} · ↑ ${rate(d.up)}`;
    hist.down.push(d.down); hist.up.push(d.up); hist.down.splice(0, hist.down.length - 40); hist.up.splice(0, hist.up.length - 40);
    const s = d.settings, ratio = d.total_down ? d.total_up / d.total_down : 0;
    if (!$('#dl-add')) {
      $('#dl-body').innerHTML = `<div class="grid">
        ${panel('Add a download', `<div class="tr-add"><input type="text" id="dl-link" placeholder="Paste a magnet link or a .torrent web address…">
          <button id="dl-file-btn">${icon('upload')} .torrent file</button><input type="file" id="dl-file" accept=".torrent,application/x-bittorrent" hidden>
          <select id="dl-dest">${d.dests.map(x => `<option value="${esc(x.path)}">Save to: ${esc(x.label)}</option>`).join('')}</select>
          <button class="primary" id="dl-add">${icon('plus')} Add</button></div>
          <div class="sub" style="margin-top:8px">Or drop a .torrent file on this page. Films saved to a media share appear in <b>Videos</b> (with a poster) when they finish.</div>`, {cls: 'c12', tag: 'D1'})}
        ${panel('Download', '<div id="dl-down"></div>', {cls: 'c3', tag: 'D2'})}
        ${panel('Upload', '<div id="dl-up"></div>', {cls: 'c3', tag: 'D3'})}
        ${panel('Shared back', '<div id="dl-ratio"></div>', {cls: 'c3', tag: 'D4'})}
        ${panel('Space left', '<div id="dl-space"></div>', {cls: 'c3', tag: 'D5'})}
        ${panel('Transfers', '<div id="dl-list"></div>', {cls: 'c12', tag: 'D6', flush: true})}
        ${panel('Smart rules', '<div id="dl-rules"></div>', {cls: 'c6', tag: 'D7'})}
        ${panel("Today's schedule", '<div id="dl-sched"></div>', {cls: 'c6', tag: 'D8'})}
      </div>`;
      const pref = d.dests.find(x => x.media && /movie|film/i.test(x.label)) || d.dests.find(x => x.media) || d.dests[0];
      if (pref) $('#dl-dest').value = pref.path;
      wire();
    }
    $('#dl-down').innerHTML = `<div class="big">${rate(d.down).replace(/ (\S+)$/, '<small> $1</small>')}</div><div class="sub">limit: ${s.down_kbs ? (s.down_kbs / 1024).toFixed(1) + ' MB/s' : 'none'}</div>${spark(hist.down, 'var(--accent)')}`;
    $('#dl-up').innerHTML = `<div class="big">${rate(d.up).replace(/ (\S+)$/, '<small> $1</small>')}</div><div class="sub">limit: ${s.up_kbs ? (s.up_kbs / 1024).toFixed(1) + ' MB/s' : 'none'}</div>${spark(hist.up, 'var(--warn)')}`;
    $('#dl-ratio').innerHTML = `<div class="big">${ratio.toFixed(2)}<small> ratio</small></div><div class="sub">${bytes(d.total_down)} downloaded · ${bytes(d.total_up)} uploaded</div>
      <div class="meter" style="margin-top:8px"><i style="width:${Math.min(ratio / (s.ratio || 2) * 100, 100)}%;background:var(--ok)"></i></div>
      <div class="sub" style="margin-top:6px">${s.ratio_on ? `sharing stops at ${s.ratio}` : 'no sharing limit'}</div>`;
    $('#dl-space').innerHTML = d.free == null ? '<div class="sub">—</div>' : `<div class="big">${bytes(d.free).replace(/ (\S+)$/, '<small> $1</small>')}</div>
      <div class="sub">where downloads go · pauses below ${s.min_free_gb} GB</div>`;
    $('#dl-list').innerHTML = d.error ? `<div class="empty" style="color:var(--warn)">${esc(d.error)}</div>` : ts.length ? `<div class="tr-head"><span>name</span><span class="num">done</span><span>status</span><span>speed</span><span>peers · time left</span><span></span></div>` +
      ts.map(t => `<div class="tr-row">
        <div class="tr-name"><b>${esc(t.name)}</b><div class="sub">${t.size ? bytes(t.size) + ' · ' : ''}saving to ${esc(t.where || t.dir)}</div>
          <div class="meter" style="margin:6px 0 0"><i style="width:${(t.done * 100).toFixed(1)}%;background:${t.error ? 'var(--bad)' : t.status === 'paused' ? 'var(--warn)' : t.done >= 1 ? 'var(--ok)' : 'var(--accent)'}"></i></div></div>
        <div class="num"><b>${t.metadata < 1 ? '…' : (t.done * 100).toFixed(0) + '%'}</b></div>
        <div><span class="pill ${stCls(t)}">${t.error ? 'error' : esc(t.status)}</span>${t.paused_by ? `<div class="sub">${esc(t.paused_by)}</div>` : ''}${t.error ? `<div class="sub" style="color:var(--bad)">${esc(t.error)}</div>` : ''}</div>
        <div class="mono sub">↓ ${rate(t.down)}<br>↑ ${rate(t.up)}</div>
        <div class="sub">${t.metadata < 1 ? 'finding the file list…' : t.peers + ' peers'}<br>${t.done >= 1 ? 'ratio ' + (t.ratio > 0 ? t.ratio.toFixed(2) : '0') : eta(t.eta)}</div>
        <div class="tr-acts">${t.status === 'paused' || t.status === 'done' ? `<button class="icon" title="Resume" data-op="start" data-id="${t.id}">${icon('play')}</button>` : `<button class="icon" title="Pause" data-op="stop" data-id="${t.id}">${icon('pause')}</button>`}
          <button class="icon" title="Remove from the list (keep the files)" data-op="remove" data-id="${t.id}">${icon('x')}</button>
          <button class="icon" title="Remove and delete the files" data-op="delete" data-id="${t.id}">${icon('trash')}</button></div></div>`).join('')
      : '<div class="empty">No downloads yet. Paste a magnet link above.</div>';
    if (!rulesDrawn) {
      rulesDrawn = true;
      $('#dl-rules').innerHTML = toggle('night_pause', s.night_pause, 'Pause during movie night', 'So the films you watch never stutter.') +
        toggle('cheap_hours', s.cheap_hours, `Download only in the ${s.cheap_count} cheapest hours`, d.cheap_from_prices ? 'Uses today\'s spot price (green in the schedule). Finished files keep sharing.' : 'With a fixed price: at night (green in the schedule).') +
        toggle('ratio_on', s.ratio_on, `Stop sharing at ratio ${s.ratio}`, 'Give back about twice what you downloaded, then stop.') +
        `<div class="tr-limits"><label>Download limit, MB/s<input type="number" min="0" step="0.5" id="dl-dl" value="${s.down_kbs / 1024}"></label>
         <label>Upload limit, MB/s<input type="number" min="0" step="0.5" id="dl-ul" value="${s.up_kbs / 1024}"></label>
         <label>Pause below, GB free<input type="number" min="0" id="dl-free" value="${s.min_free_gb}"></label></div>
         <div class="sub" style="margin-top:6px">0 = no limit. A small upload limit (e.g. 2) keeps streaming and video calls smooth.</div>`;
    }
    const prices = d.prices_today || [], max = Math.max(...prices.filter(x => x != null), 0.01), hourNow = new Date().getHours();
    $('#dl-sched').innerHTML = `<div style="display:flex;align-items:flex-end;gap:3px;height:120px">${Array.from({length: 24}, (_, h) => {
        const p = prices[h], cheap = d.cheap_hours.includes(h);
        return `<div title="${String(h).padStart(2, '0')}:00${p != null ? ' · ' + p.toFixed(2) + ' kr/kWh' : ''}" style="flex:1;height:${p != null ? Math.max(p / max * 100, 6) : 40}%;border-radius:2px 2px 0 0;background:${h === hourNow ? 'var(--accent)' : cheap ? 'var(--ok)' : 'var(--line2)'}"></div>`; }).join('')}</div>
      <div style="display:flex;justify-content:space-between" class="sub mono"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
      <div class="sub" style="margin-top:10px"><span style="color:var(--ok)">■</span> cheapest hours ${String(d.cheap_hours[0]).padStart(2, '0')}–${String(d.cheap_hours[d.cheap_hours.length - 1] + 1).padStart(2, '0')}${s.cheap_hours ? ': downloads run here' : ' (rule off: downloads run any time)'} · <span style="color:var(--accent)">■</span> now</div>`;
  };

  const saveRules = async () => {
    const r = {};
    $$('[data-rule]').forEach(x => r[x.dataset.rule] = x.checked);
    r.down_kbs = Math.round(parseFloat($('#dl-dl').value || 0) * 1024); r.up_kbs = Math.round(parseFloat($('#dl-ul').value || 0) * 1024);
    r.min_free_gb = parseInt($('#dl-free').value || 0, 10);
    try { await api('api/downloads/settings', {method: 'POST', body: r}); toast('saved'); load(); } catch (e) { fail(e); }
  };
  const addTorrent = async (body) => {
    body.folder = $('#dl-dest').value;
    try { const r = await api('api/downloads/add', {method: 'POST', body}); toast(r.duplicate ? 'already in the list' : 'added' + (r.name ? ': ' + r.name : '')); $('#dl-link').value = ''; load(); }
    catch (e) { fail(e); }
  };
  const addFile = f => {
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => addTorrent({torrent: String(rd.result).split(',')[1]});
    rd.readAsDataURL(f);
  };
  const act = async (ids, op) => {
    if (op === 'delete' && !confirm('Remove this download and delete its files?')) return;
    try { await api('api/downloads/action', {method: 'POST', body: {ids, op}}); load(); } catch (e) { fail(e); }
  };
  const wire = () => {
    $('#dl-add').onclick = () => { const l = $('#dl-link').value.trim(); if (!l) return toast('paste a magnet link first', true); addTorrent({link: l}); };
    $('#dl-link').onkeydown = e => { if (e.key === 'Enter') $('#dl-add').click(); };
    $('#dl-file-btn').onclick = () => $('#dl-file').click();
    $('#dl-file').onchange = e => { addFile(e.target.files[0]); e.target.value = ''; };
    $('#dl-list').onclick = e => { const b = e.target.closest('[data-op]'); if (b) act([+b.dataset.id], b.dataset.op); };
    $('#dl-rules').onclick = e => {
      const l = e.target.closest('.tr-rule'); if (!l) return; e.preventDefault();
      const cb = l.querySelector('input'); cb.checked = !cb.checked; l.querySelector('.tr-sw').classList.toggle('on', cb.checked); saveRules();
    };
    $('#dl-rules').onchange = e => { if (e.target.matches('#dl-dl,#dl-ul,#dl-free')) saveRules(); };
  };
  $('#dl-pauseall').onclick = () => data && data.torrents && data.torrents.length && act(data.torrents.map(t => t.id), 'stop');
  $('#dl-resumeall').onclick = () => data && data.torrents && data.torrents.length && act(data.torrents.map(t => t.id), 'start');
  const pg = view();
  pg.ondragover = e => e.preventDefault();
  pg.ondrop = e => { e.preventDefault(); const f = [...e.dataTransfer.files].find(x => /\.torrent$/i.test(x.name)); if (f && $('#dl-dest')) addFile(f); };
  const load = async () => {
    clearTimeout(timer);
    if (!$('#dl-body')) return;
    try { data = await api('api/downloads'); draw(); } catch (e) { $('#dl-body').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    timer = setTimeout(load, 2000);
  };
  cleanup = () => { clearTimeout(timer); pg.ondragover = pg.ondrop = null; };
  load();
}

async function viewFans() {
  view().innerHTML = pageHead('system / fans', 'Fans', '<span id="fn-sub">reading sensors…</span>',
    ME.user.admin ? `<button id="fn-detect">${icon('refresh')} Detect fan sensors</button>` : '') +
    '<div id="fn-safety"></div><div class="grid" id="fn-grid"></div><div id="fn-control"></div><div id="fn-light" style="margin-top:16px"></div>';
  lightPanel($('#fn-light'));
  const hist = {}, N = 60;
  let timer, first = true, draft = null;
  const tempCol = t => t >= 85 ? 'var(--bad)' : t >= 70 ? 'var(--warn)' : 'var(--text)';
  const render = d => {
    const c = d.control || {};
    $('#fn-sub').innerHTML = `CPU ${d.cpu_temp != null ? `<b style="color:${tempCol(d.cpu_temp)}">${d.cpu_temp.toFixed(0)}°C</b>` : '—'} · ${d.fans.length} fan sensor(s) · control ${
      Object.keys(d.settings).length ? (c.running ? '<span class="pill good">active</span>' : '<span class="pill warn">not running</span>') : '<span class="pill">motherboard (automatic)</span>'}`;
    $('#fn-safety').innerHTML = c.running && c.safety ? `<div class="alert-box crit" style="margin-bottom:12px"><div class="al-icon">${icon('alert')}</div><div class="al-body">
      <div class="al-k">safety override</div><div class="al-t">${esc(c.safety)}</div></div></div>` : '';
    d.fans.forEach(f => { (hist[f.id] = hist[f.id] || []).push(f.rpm || 0); hist[f.id].splice(0, hist[f.id].length - N); });
    const maxRpm = Math.max(1500, ...d.fans.map(f => Math.max(...(hist[f.id] || [0]))));
    $('#fn-grid').innerHTML = (d.fans.length ? d.fans.map(f => {
      const st = f.rpm == null ? ['no reading', ''] : f.rpm > 0 ? ['spinning', 'good'] : ['stopped / not connected', 'warn'];
      return panel(`${icon('fan')} ${esc(f.label)}`, `<div class="row"><div class="big">${f.rpm ?? '—'}<small> rpm</small></div><span class="pill ${st[1]}">${st[0]}</span></div>
        <div class="chart"><span class="lbl">${maxRpm} rpm</span>${chart([{data: hist[f.id], color: 'var(--accent)'}], maxRpm)}</div>
        <div class="sub" style="margin-top:6px">${esc(f.chip)} · ${esc(f.id.split('/').pop())}</div>`, {cls: 'c4'});
    }).join('') : `<div class="c12">${panel('No fan sensors found', `<div class="sub" style="line-height:1.7">Linux can't see any fans yet. On many motherboards
      (Gigabyte especially) the sensor chip needs a driver loaded with a special option.${ME.user.admin ? ' Click <b>Detect fan sensors</b> above: it tries the usual drivers and keeps the one that works.' : ' Ask an admin to click Detect fan sensors.'}
      Some boards don't expose fans to Linux at all; then only the BIOS can control them.</div>`)}</div>`) +
      (d.temps.length ? `<div class="c12">${panel('Temperatures', `<table class="kv">${d.temps.map(t => `<tr><td>${esc(t.label)} <span class="sub">${esc(t.chip)}</span></td>
        <td style="color:${tempCol(t.celsius)}">${t.celsius.toFixed(1)}°C</td></tr>`).join('')}</table>`)}</div>` : '');
    if (ME.user.admin && d.pwms.length && (first || !draft)) drawControl(d);
    first = false;
  };
  const drawControl = d => {
    draft = JSON.parse(JSON.stringify(d.settings));
    const sensors = [['cpu', `CPU${d.cpu_temp != null ? ' (' + d.cpu_temp.toFixed(0) + '°C now)' : ''}`], ...d.temps.map(t => [t.id, `${t.label} (${t.chip})`])];
    const fanFor = p => d.fans.find(f => f.id === p.id.replace(/pwm(\d+)$/, 'fan$1'));
    $('#fn-control').innerHTML = panel('Fan control', `<div class="sub" style="padding:12px 14px;border-bottom:1px solid var(--line)">
       <b>Automatic</b> leaves the fan to the motherboard (as before). <b>Fixed</b> keeps one speed. <b>Curve</b> sets the speed from a temperature.
       Safety: never below ${d.floor}%, and every controlled fan runs at 100% if the CPU reaches ${d.hot}°C or a temperature can't be read.
       When Stratum's fan control stops, the motherboard takes over again.</div>
      <table class="tbl"><tr><th>control</th><th>now</th><th>mode</th><th>setting</th></tr>${d.pwms.map(p => {
        const cur = draft[p.id] || {mode: 'auto'}, f = fanFor(p), curve = cur.curve || [[40, 30], [60, 50], [75, 80], [85, 100]];
        return `<tr data-p="${esc(p.id)}"><td><b>${esc(f ? f.label : 'Fan control ' + p.n)}</b><div class="sub">${esc(p.chip)} · pwm${p.n}${p.writable ? '' : ' · read-only here'}</div></td>
          <td class="mono">${p.percent ?? '—'}%<div class="sub">${esc(p.mode)}</div></td>
          <td><select data-k="mode"><option value="auto" ${cur.mode === 'auto' ? 'selected' : ''}>Automatic</option>
            <option value="fixed" ${cur.mode === 'fixed' ? 'selected' : ''}>Fixed</option><option value="curve" ${cur.mode === 'curve' ? 'selected' : ''}>Curve</option></select></td>
          <td>${cur.mode === 'fixed' ? `<div style="display:flex;gap:10px;align-items:center"><input type="range" data-k="percent" min="${d.floor}" max="100" value="${cur.percent || 50}" style="flex:1">
              <b class="mono" data-show>${cur.percent || 50}%</b></div>`
            : cur.mode === 'curve' ? `<div class="sub">temperature from <select data-k="sensor">${sensors.map(([v, l]) => `<option value="${esc(v)}" ${cur.sensor === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
              <div class="curve">${curve.map(([t, pc], i) => `<span><input type="text" data-c="${i}" data-x="t" value="${t}">°C → <input type="text" data-c="${i}" data-x="p" value="${pc}">%</span>`).join('')}</div>`
            : (d.control.release_errors || {})[p.id] ? `<span class="pill bad">couldn't hand back</span><div class="sub" style="margin-top:4px">${esc(d.control.release_errors[p.id])}</div>`
            : '<span class="sub">the motherboard decides</span>'}</td></tr>`;
      }).join('')}</table>
      <div class="toolbar" style="padding:12px 14px;margin:0;border-top:1px solid var(--line)"><button class="primary" id="fn-save">Apply</button>
       <button id="fn-reset">Undo changes</button><span class="sub">Changes take effect within a few seconds.</span></div>`, {flush: true});
  };
  const readDraft = () => {
    $$('#fn-control tr[data-p]').forEach(tr => {
      const id = tr.dataset.p, mode = $('[data-k=mode]', tr).value;
      if (mode === 'auto') { delete draft[id]; return; }
      const cur = draft[id] = draft[id] && draft[id].mode === mode ? draft[id] : {mode};
      if (mode === 'fixed') cur.percent = +(($('[data-k=percent]', tr) || {}).value || cur.percent || 50);
      if (mode === 'curve') {
        cur.sensor = ($('[data-k=sensor]', tr) || {}).value || cur.sensor || 'cpu';
        const pts = [];
        $$('[data-c]', tr).forEach(inp => { const i = +inp.dataset.c; pts[i] = pts[i] || [0, 0]; pts[i][inp.dataset.x === 't' ? 0 : 1] = parseFloat(inp.value.replace(',', '.')) || 0; });
        cur.curve = pts.length ? pts : [[40, 30], [60, 50], [75, 80], [85, 100]];
      }
    });
  };
  $('#fn-control').addEventListener('change', e => {
    if (e.target.dataset.k === 'mode') { readDraft(); const d = lastFans; d.settings = draft; drawControl(d); }
  });
  $('#fn-control').addEventListener('input', e => {
    if (e.target.dataset.k === 'percent') e.target.closest('tr').querySelector('[data-show]').textContent = e.target.value + '%';
  });
  $('#fn-control').addEventListener('click', async e => {
    if (e.target.closest('#fn-reset')) { draft = null; first = true; return poll(); }
    if (!e.target.closest('#fn-save')) return;
    readDraft();
    try { lastFans = await api('api/admin/fans', {method: 'POST', body: {fans: draft}}); draft = null; first = true; render(lastFans); toast('fan settings applied'); }
    catch (err) { fail(err); }
  });
  if (ME.user.admin) $('#fn-detect').onclick = async () => {
    if (!confirm('Look for fan sensors? This loads motherboard sensor drivers and takes about 10 seconds.')) return;
    try { await api('api/admin/action', {method: 'POST', body: {action: 'fans-detect'}}); toast('looking for fan sensors…');
      setTimeout(async () => { try { const h = await api('api/health'); toast((h.action_log || '').trim().split('\n').pop() || 'done'); } catch (e) {} poll(); }, 12000); }
    catch (err) { fail(err); }
  };
  let lastFans = null;
  const poll = async () => {
    clearTimeout(timer);
    try { lastFans = await api('api/fans'); render(lastFans); } catch (e) {}
    timer = setTimeout(poll, 2000);
  };
  cleanup = () => clearTimeout(timer);
  await poll();
}

// ---------------------------------------------------------------- disks
function modal(html) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="modal-box">${html}</div>`;
  m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) m.remove(); });
  document.body.appendChild(m);
  return m;
}

async function viewDisks() {
  if (!ME.user.admin) return viewDashboard();
  view().innerHTML = pageHead('storage / disks', 'Disks', 'Set up new drives, attach drives that already have files, and detach drives safely.',
    `<button id="dk-perms" title="Let Stratum rename and delete every file in your shares">${icon('key')} Fix permissions</button>
     <button id="dk-refresh">${icon('refresh')} Look for disks</button>`) + '<div id="dk-status"></div><div id="dk-list"><div class="empty">loading…</div></div>';
  let data = null, pollTimer = null, wasBusy = false;
  const state = {system: ['System disk', '', 'Debian runs from this disk. Stratum never changes it.'],
    stratum: ['In use by Stratum', 'good', ''], mounted: ['In use', 'warn', 'Mounted by something else, so Stratum leaves it alone.'],
    empty: ['New / empty', 'info', 'Ready to set up.'], has_data: ['Has files', 'warn', 'You can use it and keep the files, or erase it.']};
  const kind = d => d.bus === 'usb' ? 'USB drive' : d.bus === 'nvme' ? 'NVMe SSD' : d.rotational ? 'Hard drive' : 'SSD';

  const draw = () => {
    const st = data.status, busy = st && (st.state === 'queued' || st.state === 'running');
    $('#dk-status').innerHTML = st && (busy || Date.now() / 1000 - st.time < 600) ? `<div class="alert-box ${st.state === 'failed' ? 'crit' : busy ? 'info' : 'ok'}" style="margin-bottom:12px">
       <div class="al-icon">${icon(st.state === 'failed' ? 'alert' : busy ? 'refresh' : 'disk')}</div><div class="al-body">
       <div class="al-k">${{queued: 'waiting to start', running: 'working…', done: 'finished', failed: 'failed'}[st.state]} · ${esc(st.op)}</div>
       <div class="al-m">${(st.log || []).map(esc).join('<br>') || (busy ? 'This can take a minute. You can leave this page.' : '')}</div></div></div>` : '';
    $('#dk-list').innerHTML = data.error ? `<div class="err">${esc(data.error)}</div>` : !data.disks.length ? `<div class="empty">No disks listed yet. Click <b>Look for disks</b>.</div>` :
      `<div class="share-cards">${data.disks.map((d, i) => {
        const [label, cls, note] = state[d.state] || [d.state, '', ''];
        const h = d.health;
        return `<section class="panel"><div class="ph">${icon('disk')} ${esc(d.name)}<span class="right"><span class="pill ${cls}">${label}</span></span></div><div class="pb">
          <div style="font-weight:600;font-size:15px">${esc(d.model)}</div>
          <div class="sub">${bytes(d.size)} · ${kind(d)}${d.serial ? ' · ' + esc(d.serial) : ''}</div>
          ${h ? `<div class="sub" style="margin-top:6px">health: <b style="color:${h.status === 'ok' ? 'var(--ok)' : h.status === 'fail' ? 'var(--bad)' : 'var(--warn)'}">${h.status === 'ok' ? 'healthy' : h.status}</b>${h.life_left != null ? ' · ' + h.life_left + '% life left' : ''}${h.temp != null ? ' · ' + h.temp + '°C' : ''}</div>` : ''}
          ${d.usage ? `<div class="meter" style="margin-top:10px"><i style="width:${d.usage.used / d.usage.total * 100}%;background:${col(d.usage.used / d.usage.total * 100)}"></i></div>
            <div class="sub">${bytes(d.usage.free)} free of ${bytes(d.usage.total)} · share${d.shares.length > 1 ? 's' : ''}: ${esc(d.shares.join(', ') || '—')}</div>` : ''}
          ${d.parts.length && d.state !== 'stratum' ? `<div class="sub" style="margin-top:8px">${d.parts.map(p => `${esc(p.name)}: ${esc(p.fstype || 'unknown')}${p.label ? ' “' + esc(p.label) + '”' : ''} · ${bytes(p.size)}`).join('<br>')}</div>` : ''}
          ${note ? `<div class="sub" style="margin-top:8px">${d.state === 'has_data' && !(d.attachable && d.attachable.length)
            ? "Its contents can't be attached (for example an installer stick or an unknown format). You can erase it." : note}</div>` : ''}
          <div class="toolbar" style="margin:12px 0 0">
           ${d.state === 'empty' ? `<button class="primary" data-op="format" data-i="${i}" ${busy ? 'disabled' : ''}>${icon('plus')} Set up this disk</button>` : ''}
           ${d.attachable && d.attachable.length ? `<button class="primary" data-op="attach" data-i="${i}" ${busy ? 'disabled' : ''}>Use it &amp; keep files</button>` : ''}
           ${d.state === 'has_data' ? `<button class="danger" data-op="format" data-i="${i}" ${busy ? 'disabled' : ''}>${icon('trash')} Erase &amp; set up</button>` : ''}
           ${d.state === 'stratum' && d.usage ? `<button data-op="detach" data-i="${i}" ${busy ? 'disabled' : ''}>Detach safely</button>
             <a href="${route(['files', d.shares[0] || ''])}"><button>${icon('folder')} Open</button></a>` : ''}
          </div></div></section>`; }).join('')}</div>
      <div class="sub" style="margin-top:12px">Disk list ${data.age != null ? 'checked ' + uptime(data.age) + ' ago' : 'not checked yet'}. New drives appear after <b>Look for disks</b>.</div>`;
    if (busy !== wasBusy || busy) { clearTimeout(pollTimer); pollTimer = setTimeout(load, busy ? 2000 : 0); }
    if (wasBusy && !busy && st) toast(st.state === 'done' ? 'disk operation finished' : 'disk operation failed', st.state !== 'done');
    wasBusy = busy;
  };
  const load = async () => { try { data = await api('api/admin/storage'); draw(); } catch (e) { fail(e); } };
  const send = async body => {
    try { await api('api/admin/storage', {method: 'POST', body}); toast('started'); wasBusy = true; setTimeout(load, 1500); return true; }
    catch (e) { fail(e); return false; }
  };
  $('#dk-refresh').onclick = async () => {
    try { await api('api/admin/action', {method: 'POST', body: {action: 'refresh'}}); toast('looking for disks…'); setTimeout(load, 5000); } catch (e) { fail(e); }
  };
  $('#dk-perms').onclick = async () => {
    if (!confirm('Hand every file and folder in your shares to Stratum, so it can rename and delete them?\n\n' +
                 'This fixes "no permission" errors for files copied in another way (terminal, another PC). ' +
                 'Only folders inside /srv/stratum are changed; system files are never touched.')) return;
    try { await api('api/admin/action', {method: 'POST', body: {action: 'fix-permissions'}});
          toast('fixing permissions… usually done within a minute (details: Administration → action log)'); } catch (e) { fail(e); }
  };
  $('#dk-list').onclick = e => {
    const b = e.target.closest('[data-op]'); if (!b) return;
    const d = data.disks[+b.dataset.i], base = {device: d.path, serial: d.serial, size: d.size};
    const suggested = d.size > 1.5e12 ? 'Storage' : 'Disk ' + d.name;
    if (b.dataset.op === 'detach') {
      if (confirm(`Detach ${d.model}? Its share (${d.shares.join(', ')}) disappears until you attach it again. Files on the disk are kept.`))
        send({op: 'detach', mount: d.usage.mount});
      return;
    }
    if (b.dataset.op === 'attach') {
      const m = modal(`<h3>Use ${esc(d.model)} and keep its files</h3>
        <form class="form" style="max-width:none"><div class="sub">Nothing is erased. The drive is attached at every start-up and appears as a share.</div>
        ${d.attachable.length > 1 ? `<label>partition<select name="part">${d.attachable.map(p => `<option value="${esc(p.path)}">${esc(p.name)} · ${esc(p.fstype)} · ${bytes(p.size)}${p.label ? ' · ' + esc(p.label) : ''}</option>`).join('')}</select></label>`
          : `<input type="hidden" name="part" value="${esc(d.attachable[0].path)}">`}
        <label>share name<input type="text" name="name" value="${esc(d.attachable[0].label || suggested)}" required maxlength="32"></label>
        <label class="check"><input type="checkbox" name="media"> it has movies, music or photos (show them in the media library)</label>
        <div class="toolbar" style="margin:0"><button class="primary" type="submit">Attach</button><button type="button" data-close>Cancel</button></div></form>`);
      m.querySelector('form').onsubmit = async ev => {
        ev.preventDefault(); const f = new FormData(ev.target);
        if (await send({...base, op: 'attach', part: f.get('part'), name: f.get('name'), media: !!f.get('media')})) m.remove();
      };
      return;
    }
    const m = modal(`<h3>Set up ${esc(d.model)}</h3>
      <form class="form" style="max-width:none">
      ${d.state === 'has_data' ? `<div class="alert-box crit" style="padding:10px 12px"><div class="al-body"><div class="al-k">this erases the disk</div>
        <div class="al-m">Everything on <b>${esc(d.model)}</b> (${bytes(d.size)}) will be deleted for good: ${d.parts.map(p => esc(p.fstype || 'unknown') + (p.label ? ' “' + esc(p.label) + '”' : '')).join(', ') || 'all data'}.</div></div></div>`
        : `<div class="sub">The disk is formatted as one ext4 partition, attached at every start-up, and added as a share.</div>`}
      <label>name<input type="text" name="name" value="${esc(suggested)}" required maxlength="32"></label>
      <label class="check"><input type="checkbox" name="media" checked> use for movies, music &amp; photos (creates Movies, TV, Music and Photos folders)</label>
      <div class="sub">To confirm, type the disk's name: <code>${esc(d.name)}</code></div>
      <input type="text" name="confirm" placeholder="${esc(d.name)}" autocomplete="off" autocapitalize="off" spellcheck="false" required>
      <label>your Stratum password<input type="password" name="password" autocomplete="current-password" required></label>
      <div class="toolbar" style="margin:0"><button class="danger" type="submit">${d.state === 'has_data' ? 'Erase and set up' : 'Format and set up'}</button><button type="button" data-close>Cancel</button></div></form>`);
    m.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = new FormData(ev.target);
      if (f.get('confirm').trim() !== d.name) return toast(`type ${d.name} exactly`, true);
      if (await send({...base, op: 'format', name: f.get('name'), media: !!f.get('media'), confirm: f.get('confirm').trim(), password: f.get('password')})) m.remove();
    };
  };
  cleanup = () => clearTimeout(pollTimer);
  await load();
  api('api/admin/action', {method: 'POST', body: {action: 'refresh'}}).then(() => setTimeout(load, 5000)).catch(() => {});
}

// ---------------------------------------------------------------- terminal
function viewTerminal() {
  if (!ME.user.admin || !ME.terminal) return viewDashboard();
  const last = localStorage.getItem('stratum.term.user') || '';
  view().innerHTML = pageHead('control / terminal', 'Terminal',
    'A login shell on this server over SSH. You sign in with your Linux account, and <code>sudo</code> works as usual.') +
    `<form class="toolbar" id="t-form"><input type="text" id="t-user" placeholder="Linux username" value="${esc(last)}" autocomplete="username"
      autocapitalize="off" spellcheck="false" style="width:200px" required>
      <button class="primary" type="submit">${icon('terminal')} Connect</button><button type="button" id="t-close" class="danger" style="display:none">Disconnect</button>
      <span class="sub">Your Linux password is asked for inside the terminal. Sessions close after 30 minutes without typing.</span></form>
    <div id="t-host" style="height:calc(100vh - 250px);min-height:320px"></div>`;
  let session = null;
  const stop = () => { if (session) { session.close(); session = null; } $('#t-close').style.display = 'none'; };
  $('#t-form').onsubmit = async e => {
    e.preventDefault();
    const user = $('#t-user').value.trim().toLowerCase();
    if (!/^[a-z_][a-z0-9_.-]{0,31}$/.test(user)) return toast('That is not a valid Linux username', true);
    localStorage.setItem('stratum.term.user', user);
    stop();
    try {
      const mine = session = await StratumTerm.open($('#t-host'), {user, onClose: () => { const b = $('#t-close'); if (b && session === mine) b.style.display = 'none'; }});
      $('#t-close').style.display = '';
    } catch (err) { fail(err); }
  };
  $('#t-close').onclick = stop;
  cleanup = stop;
  if (last) $('#t-user').focus();
}

// ---------------------------------------------------------------- account
function viewAccount() {
  view().innerHTML = pageHead('control / account', esc(ME.user.name), `${ME.user.admin ? 'administrator' : 'user'}${ME.user.readonly ? ' · read-only' : ''}`) +
    `<div class="grid">${panel('Theme', `<div class="theme-grid" id="themes"></div>
      <label class="check" style="margin-top:12px;display:flex;gap:8px;align-items:center"><input type="checkbox" id="theme-device"> Only on this device (the others keep the shared theme)</label>
      <div class="sub" id="theme-note" style="margin-top:6px"></div>`, {cls: 'c12', tag: 'K0'})}
      ${panel('Change password', `<form class="form" id="pw">
      <label>Current password<input type="password" name="old" required autocomplete="current-password"></label>
      <label>New password<input type="password" name="new" required minlength="8" autocomplete="new-password"></label>
      <label>Repeat new password<input type="password" name="new2" required minlength="8" autocomplete="new-password"></label>
      <div><button class="primary" type="submit">Update password</button></div>
      <div class="sub">Changing your password signs out your other devices.</div></form>`, {cls: 'c6', tag: 'K1'})}</div>`;
  const drawThemes = () => {
    if (!window.StratumThemes || !$('#themes')) return;
    const T = StratumThemes, cur = T.get(), name = id => (T.list.find(t => t.id === id) || {}).name || id;
    $('#themes').innerHTML = T.list.map(t => `
      <button type="button" class="theme-card${cur === t.id ? ' on' : ''}" data-theme-id="${t.id}" aria-pressed="${cur === t.id}">
        <span class="theme-sw">${t.swatch.map(c => `<i style="background:${c}"></i>`).join('')}</span>
        <b>${esc(t.name)}</b><span class="sub">${esc(t.about)}</span></button>`).join('');
    $('#theme-device').checked = T.deviceOnly();
    $('#theme-note').textContent = T.deviceOnly()
      ? `This device shows ${name(cur)}; all other devices use ${name(T.server())}.`
      : `All devices use ${name(T.server())}: computers, phones and the tablet switch at once.` +
        (ME.user.admin ? '' : ' Only an admin can change the shared theme; tick the box to pick one for this device.');
  };
  drawThemes();
  if (window.StratumThemes) StratumThemes.onChange(drawThemes);
  $('#themes').onclick = async e => {
    const b = e.target.closest('[data-theme-id]'); if (!b || !window.StratumThemes) return;
    const id = b.dataset.themeId, name = b.querySelector('b').textContent;
    try {
      if ($('#theme-device').checked || !ME.user.admin) { StratumThemes.setDevice(id); toast(`theme on this device: ${name}`); }
      else { await StratumThemes.setAll(id); toast(`theme for all devices: ${name}`); }
    } catch (err) { fail(err); }
  };
  $('#theme-device').onchange = e => {
    if (!e.target.checked) { StratumThemes.setDevice(''); toast('this device follows the shared theme again'); }
    else { StratumThemes.setDevice(StratumThemes.get()); drawThemes(); }
  };
  $('#pw').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    if (f.get('new') !== f.get('new2')) return toast('the new passwords do not match', true);
    try { await api('api/account/password', {method: 'POST', body: {old: f.get('old'), new: f.get('new')}}); e.target.reset(); toast('password updated'); }
    catch (err) { fail(err); }
  };
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && ME) pollStats(); });
boot();
