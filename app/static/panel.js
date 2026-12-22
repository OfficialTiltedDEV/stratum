'use strict';
/* Stratum display panel: an always-on stats screen for a tablet next to the server. */

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; n = +n || 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return [i ? n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0) : String(n), u[i]];
}
const B = n => bytes(n).join(' ');
const R = n => { const [v, u] = bytes(n); return `${v}<small>${u}/s</small>`; };
function uptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return (d ? d + 'd ' : '') + (d || h ? h + 'h ' : '') + m + 'm';
}
const lvl = p => p >= 90 ? 'bad' : p >= 75 ? 'warn' : 'ok';
const col = (p, base = 'var(--accent)') => p >= 90 ? 'var(--bad)' : p >= 75 ? 'var(--warn)' : base;
const MARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 21 7.5 12 12 3 7.5z" fill="currentColor" fill-opacity=".25"/><path d="m3 12 9 4.5 9-4.5" stroke-linecap="round"/><path d="m3 16.5 9 4.5 9-4.5" stroke-linecap="round" opacity=".55"/></svg>';
const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

const TERM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m6 9 3 3-3 3M12 15h5"/></svg>';
const TOKEN_KEY = 'stratum.panel.token', PREF_KEY = 'stratum.panel.prefs';
// A Stratum TV (Raspberry Pi) opens /panel#tv=TOKEN: keep the token, then hide it from the address bar.
if (/^#tv=/.test(location.hash)) { localStorage.setItem(TOKEN_KEY, decodeURIComponent(location.hash.slice(4))); history.replaceState(null, '', location.pathname); }
let token = localStorage.getItem(TOKEN_KEY) || '';
let prefs = Object.assign({night: 'dim', speak: false}, JSON.parse(localStorage.getItem(PREF_KEY) || '{}'));
if (typeof prefs.dim === 'boolean') { prefs.night = prefs.dim ? 'dim' : 'off'; delete prefs.dim; }  // older setting
const FILM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><path d="M7 3v18M17 3v18M2 8h5M2 13h5M2 18h5M17 8h5M17 13h5M17 18h5"/></svg>';
const savePrefs = () => localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
let mode = '', lastOk = 0, lastData = null, timer = null;

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
}

// ------------------------------------------------------------------ pairing
async function pair() {
  mode = 'pair';
  clearTimeout(timer);
  let code, secret;
  try {
    const r = await fetch('api/panel/pair', {method: 'POST', headers: {'X-Stratum': '1', 'Content-Type': 'application/json'}, body: '{}'});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'pairing failed');
    ({code, secret} = d);
  } catch (e) {
    $('#root').innerHTML = `<div class="pair"><div class="brand">${MARK}STRATUM</div><h1>Can't reach the server</h1><p>${esc(e.message)}</p><p class="small">retrying…</p></div>`;
    timer = setTimeout(pair, 8000);
    return;
  }
  $('#root').innerHTML = `<div class="pair"><div class="brand">${MARK}STRATUM DISPLAY</div>
    <h1>Pair this screen</h1><div class="code">${code.slice(0, 3)} ${code.slice(3)}</div>
    <p>On another device, open Stratum and go to <b>Administration → Display panels</b>. Approve the code above.</p>
    <p class="small">This screen will only be able to show stats. The code expires in 10 minutes.</p></div>`;
  const started = Date.now();
  const check = async () => {
    if (mode !== 'pair') return;
    try {
      const d = await (await fetch('api/panel/pair-status?secret=' + encodeURIComponent(secret), {cache: 'no-store'})).json();
      if (d.status === 'approved' && d.token) { token = d.token; localStorage.setItem(TOKEN_KEY, token); toast('Paired'); return start(); }
      if (d.status === 'expired' || Date.now() - started > 600000) return pair();
    } catch (e) {}
    timer = setTimeout(check, 2000);
  };
  timer = setTimeout(check, 2000);
}

// ---------------------------------------------------------------- dashboard
function skeleton() {
  mode = 'dash';
  $('#root').innerHTML = `<div class="dash" id="dash">
   <header class="top">
    <div class="brand">${MARK}STRATUM</div>
    <div class="host"><span class="led" id="led"></span><span id="host">—</span><span class="state" id="state">ONLINE</span><span class="alert-pill" id="alert-pill"></span></div>
    <div class="meta" id="meta"></div>
    <div class="grow"></div>
    <div class="clock"><div class="t" id="time">--:--</div><div class="d" id="date"></div></div>
    <button class="gear" id="night-btn" aria-label="Movie night">${FILM_ICON}</button>
    <button class="gear" id="term-btn" aria-label="Terminal">${TERM_ICON}</button>
    <button class="gear" id="gear" aria-label="Settings">${GEAR}</button>
   </header>
   <main class="grid">
    <section class="tile t-cpu"><h2>Processor<span class="r" id="cpu-model"></span></h2>
     <div class="gauge"><div class="ring">${ring('cpu')}<div class="c"><b id="cpu-v">–</b><span>CPU</span></div></div>
      <div class="facts"><div class="fact"><div class="k">load 1 · 5 · 15m</div><div class="v" id="load">–</div></div>
       <div class="fact"><div class="k">temperature</div><div class="v" id="temp">–</div></div>
       <div class="fact" id="pwr-f"><div class="k">power</div><div class="v" id="pwr">–</div></div></div></div>
     <div class="cores" id="cores"></div></section>
    <section class="tile t-mem"><h2>Memory<span class="r" id="mem-total"></span></h2>
     <div class="gauge"><div class="ring">${ring('mem')}<div class="c"><b id="mem-v">–</b><span>RAM</span></div></div>
      <div class="facts"><div class="fact"><div class="k">used</div><div class="v" id="mem-used">–</div></div>
       <div class="fact"><div class="k">available</div><div class="v" id="mem-free">–</div></div>
       <div class="fact"><div class="k">swap</div><div class="v" id="swap">–</div></div></div></div></section>
    <section class="tile t-net"><h2>Network<span class="r" id="ifaces"></span></h2>
     <div class="rates"><div class="rate down"><div class="k">↓ DOWNLOAD</div><div class="v" id="rx">–</div></div>
      <div class="rate up"><div class="k">UPLOAD ↑</div><div class="v" id="tx">–</div></div></div>
     <div class="chart" id="net-chart"></div></section>
    <section class="tile t-sto"><h2>Storage<span class="r" id="sto-sum"></span></h2><div class="vols" id="vols"></div></section>
    <section class="tile t-sys"><h2>System</h2>
     <div class="status"><div class="svc-row"><div class="sub-h">services</div><div id="svcs"></div></div>
      <div><div class="sub-h">disks &amp; sensors</div><div class="list" id="temps"></div></div></div>
     <div class="lib" id="lib"></div></section>
   </main>
   <footer class="foot"><span id="foot-l"></span><span id="foot-r"></span></footer></div>`;
  $('#gear').onclick = menu;
  $('#term-btn').onclick = terminalOverlay;
  $('#night-btn').onclick = async () => {
    const on = !(lastData && lastData.movie_night && lastData.movie_night.on);
    try {
      const r = await fetch('api/panel/movienight', {method: 'POST', body: JSON.stringify({on, hours: 4}),
        headers: {'X-Stratum': '1', 'X-Stratum-Panel': token, 'Content-Type': 'application/json'}});
      if (r.ok) { if (lastData) lastData.movie_night = await r.json(); toast(on ? 'Movie night on for 4 hours' : 'Movie night off'); poll(); }
    } catch (e) {}
  };
}
function ring(id) {
  return `<svg viewBox="0 0 120 120"><circle class="trk" cx="60" cy="60" r="52" stroke-width="10"/>
    <circle class="val" id="${id}-ring" cx="60" cy="60" r="52" stroke-width="10" stroke-dasharray="326.7" stroke-dashoffset="326.7"/></svg>`;
}
function setRing(id, p) {
  const el = $('#' + id + '-ring'); if (!el) return;
  el.style.strokeDashoffset = 326.7 * (1 - Math.min(Math.max(p, 0), 100) / 100);
  el.style.stroke = col(p);
}
function chart(series, max, n = 60) {
  const m = max || Math.max(1, ...series.flatMap(s => s.data));
  let out = '';
  series.forEach(s => {
    const d = s.data.slice(-n); if (!d.length) return;
    const x = i => ((n - d.length + i) / (n - 1) * 100).toFixed(2), y = v => (40 - Math.min(v / m, 1) * 37).toFixed(2);
    const pts = d.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    out += `<polygon points="${x(0)},40 ${pts} 100,40" fill="${s.color}" fill-opacity=".14"/>
            <polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  });
  return `<svg viewBox="0 0 100 40" preserveAspectRatio="none">${out}</svg>`;
}
function cpuTemp(temps) {
  const t = temps.find(x => /package|x86_pkg|tctl|tdie|cpu/i.test(x.label)) || temps[0];
  return t ? t.celsius : null;
}

function render(s) {
  const h = s.host, m = s.memory;
  $('#host').textContent = h.hostname;
  $('#meta').innerHTML = `<b>${esc(h.os)}</b><br>up ${uptime(h.uptime_seconds)} · ${esc(h.ips.join(' ') || '')}`;
  $('#cpu-model').textContent = `${h.cores} cores`;
  setRing('cpu', s.cpu.percent);
  $('#cpu-v').innerHTML = `${Math.round(s.cpu.percent)}<small>%</small>`;
  $('#load').innerHTML = `${s.cpu.load[0].toFixed(2)}<small> ${s.cpu.load[1].toFixed(2)} ${s.cpu.load[2].toFixed(2)}</small>`;
  const t = cpuTemp(s.temperatures);
  $('#temp').innerHTML = t == null ? '<small>no sensor</small>' : `<span style="color:${t >= 80 ? 'var(--bad)' : t >= 65 ? 'var(--warn)' : 'inherit'}">${t.toFixed(0)}<small>°C</small></span>`;
  $('#pwr-f').style.display = s.cpu.power_w == null ? 'none' : '';
  if (s.cpu.power_w != null) $('#pwr').innerHTML = `${s.cpu.power_w.toFixed(1)}<small> W</small>`;
  $('#cores').innerHTML = s.cpu.per_core.map(p => `<i><b style="height:${Math.max(p, 2)}%;background:${col(p)}"></b></i>`).join('');

  setRing('mem', m.percent);
  $('#mem-v').innerHTML = `${Math.round(m.percent)}<small>%</small>`;
  $('#mem-total').textContent = B(m.total);
  $('#mem-used').textContent = B(m.used);
  $('#mem-free').textContent = B(m.available);
  $('#swap').innerHTML = m.swap_total ? `${B(m.swap_used)} <small>/ ${B(m.swap_total)}</small>` : '<small>off</small>';

  const rx = s.network.reduce((a, n) => a + n.rx_rate, 0), tx = s.network.reduce((a, n) => a + n.tx_rate, 0);
  $('#rx').innerHTML = R(rx); $('#tx').innerHTML = R(tx);
  $('#ifaces').textContent = s.network.map(n => n.iface).join(' · ');
  const peak = Math.max(1, ...s.history.rx, ...s.history.tx);
  $('#net-chart').innerHTML = chart([{data: s.history.rx, color: 'var(--accent)'}, {data: s.history.tx, color: 'var(--warn)'}], peak) +
    `<span class="peak">peak ${B(peak)}/s</span>`;

  // storage: shares first (what you use), then physical disks not already covered
  const vols = s.shares.filter(x => !x.missing).map(x => ({n: x.name, sub: 'share', ...x}));
  const seen = new Set(vols.map(v => v.total + ':' + v.used));
  s.disks.forEach(d => { if (!seen.has(d.total + ':' + d.used)) vols.push({n: d.mount, sub: d.device.replace('/dev/', ''), ...d}); });
  $('#sto-sum').textContent = `${s.disks.length} volume(s)`;
  // fullest first, so a disk running out of space is always on the first page
  vols.sort((x, y) => (y.percent >= 85) - (x.percent >= 85));
  pageList($('#vols'), vols.map(v => `<div class="vol"><div class="row"><span class="n">${esc(v.n)}<small>${esc(v.sub)}</small></span>
     <span class="p" style="color:${col(v.percent, 'var(--text)')}">${Math.round(v.percent)}%</span></div>
     <div class="bar"><b style="width:${v.percent}%;background:${col(v.percent)}"></b></div>
     <div class="s">${B(v.free)} free of ${B(v.total)}</div></div>`), '<div class="none">no volumes</div>', $('#sto-sum'));

  // services: a compact row of pills, problems first
  $('#svcs').innerHTML = s.services.length ? [...s.services].sort((x, y) => (y.state !== 'active') - (x.state !== 'active')).map(v =>
    `<span class="svc ${v.state === 'active' ? '' : v.state === 'failed' ? 'bad' : 'off'}"><span class="led ${v.state === 'active' ? '' : v.state === 'failed' ? 'bad' : 'off'}"></span>${esc(v.name)}${v.state === 'active' ? '' : ' · ' + esc(v.state)}</span>`).join('')
    : '<span class="none">no services monitored</span>';
  const raid = s.raid.map(r => `<div class="it"><span class="led ${r.degraded ? 'bad' : ''}"></span><span>${esc(r.name)} ${esc(r.level)}</span><b>${r.degraded ? 'DEGRADED' : 'ok'}</b></div>`).join('');
  const disks = (s.disk_health || []).map(d => `<div class="it"><span class="led ${d.status === 'fail' ? 'bad' : d.status === 'warn' ? 'warn' : d.status === 'ok' ? '' : 'off'}"></span>
     <span>${esc(d.model)}</span><b>${d.life_left != null ? d.life_left + '%' : d.status}</b></div>`).join('');
  const al = s.alerts || [], crit = al.some(a => a.severity === 'crit'), warn = al.some(a => a.severity === 'warn');
  const pill = $('#alert-pill');
  pill.textContent = al.length ? `${al.length} ALERT${al.length > 1 ? 'S' : ''}` : '';
  pill.className = 'alert-pill' + (crit ? ' crit' : warn ? ' warn' : al.length ? ' info' : '');
  const fanRows = (s.fans || []).filter(f => f.rpm > 0 || (s.fans || []).length <= 3).slice(0, 3).map(f => `<div class="it">
     <span class="led ${f.rpm > 0 ? '' : 'bad'}"></span><span>${esc(f.label)}</span><b>${f.rpm} rpm</b></div>`).join('');
  // Problems first, then disks, fans and temperatures. If they don't all fit, show one page at a time.
  const tempRows = s.temperatures.slice(0, 6).map(x => `<div class="it"><span>${esc(x.label)}</span>
     <b style="color:${x.celsius >= 80 ? 'var(--bad)' : x.celsius >= 65 ? 'var(--warn)' : 'inherit'}">${x.celsius.toFixed(0)}°C</b></div>`).join('');
  const split = h => h.split(/(?=<div class="it">)/).filter(x => x.trim());
  const gpuRows = (s.gpus || []).map(g => `<div class="it"><span class="led ${g.temp >= 85 ? 'bad' : g.temp >= 75 ? 'warn' : ''}"></span>
     <span>${esc(g.name)}</span><b>${g.temp != null ? g.temp.toFixed(0) + '°C' : '—'} · ${g.power_estimated ? '≈' : ''}${g.power != null ? g.power.toFixed(0) : '—'} W</b></div>`).join('');
  let rows = [...split(raid), ...split(gpuRows), ...split(disks), ...split(fanRows), ...split(tempRows)];
  const isBad = r => /led (bad|warn)/.test(r) || /var\(--(bad|warn)\)/.test(r);
  rows = [...rows.filter(isBad), ...rows.filter(r => !isBad(r))];
  pageList($('#temps'), rows, '<div class="none">no sensors</div>');
  // bottom of the System tile: what's playing, or cost / price / devices
  const kr = c => (c || '').toLowerCase() === 'nok' || (c || '').toLowerCase() === 'sek' ? 'kr' : (c || '');
  const now = s.now || [], e = s.energy, dv = s.devices;
  const libEl = $('#lib');
  if (now.length) {
    const n = now[0], pct = n.dur ? Math.min(n.pos / n.dur * 100, 100) : 0;
    libEl.className = 'lib playing';
    libEl.innerHTML = `<div class="np"><div class="poster"><img src="api/panel/thumb?i=0&t=${encodeURIComponent(n.name)}" alt="" data-hide></div>
      <div class="np-txt"><div class="k">${n.paused ? 'PAUSED' : 'NOW PLAYING'}${now.length > 1 ? ` · +${now.length - 1} more` : ''}</div>
      <div class="t">${esc(n.meta && n.meta.title ? n.meta.title : n.name.replace(/\.[^.]+$/, '').replace(/^\d{1,3}[\s.\-_]+(?=\S)/, ''))}</div>
      <div class="s">${esc([n.user, n.device].filter(Boolean).join(' · '))}</div>
      <div class="bar"><b style="width:${pct}%"></b></div></div></div>`;
  } else {
    libEl.className = 'lib';
    libEl.innerHTML = `<div><b>${e && e.today ? e.today.cost.toFixed(2) : '–'}</b><span>${e ? kr(e.currency) + ' today' : 'cost today'}</span></div>
      <div><b>${e && e.price_now != null ? e.price_now.toFixed(2) : '–'}</b><span>${e ? kr(e.currency) + '/kWh now' : 'price now'}</span></div>
      <div><b>${dv ? dv.online : '–'}</b><span>${dv && dv.unknown ? `<span style="color:var(--warn)">${dv.unknown} new</span>` : 'devices online'}</span></div>`;
  }
  const mn = s.movie_night && s.movie_night.on;
  $('#night-btn').classList.toggle('on', !!mn);
  nowFull(now);
  speakNew(s.alerts || []);
  ambient(s);
  document.body.classList.toggle('alert-crit', crit);
  document.body.classList.toggle('alert-warn', !crit && warn);
  const top = al[0];
  $('#foot-l').innerHTML = top ? `<span class="warnline ${top.severity}"><b>${top.severity === 'crit' ? 'CRITICAL' : top.severity === 'warn' ? 'WARNING' : 'NOTICE'}</b>
      ⚠ ${esc(top.title)}${al.length > 1 ? ` <i>+${al.length - 1} more</i>` : ''}</span>`
    : esc(`${h.cpu_model} · ${h.arch} · kernel ${h.kernel}`);
  $('#foot-r').textContent = `stratum v${s.version} · updated ${new Date().toLocaleTimeString([], {hour12: false})}`;
}

function setOnline(ok) {
  const dash = $('#dash'); if (!dash) return;
  dash.classList.toggle('offline', !ok);
  $('#led').className = 'led' + (ok ? '' : ' bad');
  $('#state').className = 'state' + (ok ? '' : ' bad');
  $('#state').textContent = ok ? 'ONLINE' : `OFFLINE · last seen ${lastOk ? new Date(lastOk).toLocaleTimeString([], {hour12: false}) : 'never'}`;
}

async function poll() {
  clearTimeout(timer);
  if (mode !== 'dash') return;
  try {
    const r = await fetch('api/panel', {headers: {'X-Stratum-Panel': token}, cache: 'no-store'});
    if (r.status === 401) { localStorage.removeItem(TOKEN_KEY); token = ''; return pair(); }
    if (!r.ok) throw new Error(r.status);
    lastData = await r.json(); lastOk = Date.now();
    render(lastData); setOnline(true);
    timer = setTimeout(poll, 2000);
  } catch (e) {
    setOnline(false);
    timer = setTimeout(poll, 5000);
  }
}
function start() { skeleton(); poll(); }

// ------------------------------------------------- clock, dimming, burn-in, wake lock
// Thumbnails that fail to load are hidden (inline handlers are blocked by the page's security policy).
document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && 'hide' in e.target.dataset) e.target.remove(); }, true);

// ------------------------------------------------- lists that page when they don't fit
// A list gets the rows that fit in its box; extra rows are shown on the next page every 6 seconds.
const pages = new WeakMap();
function pageList(el, rows, empty, labelEl) {
  if (!el) return;
  if (!rows.length) { el.innerHTML = empty; return; }
  el.innerHTML = rows[0];
  const rowH = (el.firstElementChild && el.firstElementChild.getBoundingClientRect().height) || 20;
  const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
  const cols = (getComputedStyle(el).gridTemplateColumns || 'x').split(' ').length;
  const fit = Math.max(1, Math.floor((el.clientHeight + gap) / (rowH + gap))) * cols;
  const n = Math.ceil(rows.length / fit);
  const st = pages.get(el) || {page: 0, at: Date.now()};
  if (Date.now() - st.at > 6000) { st.page++; st.at = Date.now(); }
  st.page %= n;
  pages.set(el, st);
  el.innerHTML = rows.slice(st.page * fit, st.page * fit + fit).join('');
  const label = labelEl || (el.previousElementSibling && el.previousElementSibling.classList.contains('sub-h') ? el.previousElementSibling : el);
  if (n > 1) label.setAttribute('data-page', `${st.page + 1}/${n}`); else label.removeAttribute('data-page');
}

// ----------------------------------------------------- full-screen now playing
// When something starts playing anywhere (Stratum, VLC on the network drive, the TV's media player),
// the tablet can show it big: poster, title, device, progress and when it ends. Off unless turned on in the menu.
let nowSnooze = 0, nowKey = '';
function nowFull(now) {
  let el = $('#nowfull');
  const n = now && now[0];
  if (!n || prefs.nowfull !== true || Date.now() < nowSnooze) { if (el) el.remove(); nowKey = ''; return; }
  const m = n.meta || {}, title = m.title || n.name.replace(/\.[^.]+$/, '');
  const key = n.name + '|' + (n.device || '');
  if (!el || key !== nowKey) {
    nowKey = key;
    if (!el) { el = document.createElement('div'); el.id = 'nowfull'; el.className = 'nowfull'; document.body.appendChild(el);
      el.onclick = () => { nowSnooze = Date.now() + 10 * 60000; el.remove(); nowKey = ''; }; }
    const poster = `api/panel/thumb?i=0&k=${encodeURIComponent(key)}`;
    el.innerHTML = `<div class="nf-bg" style="background-image:url('${poster}')"></div>
      <div class="nf-inner"><div class="nf-poster"><img src="${poster}" alt="" data-hide></div>
       <div class="nf-text"><div class="nf-k"><span class="nf-dot"></span><span id="nf-state">NOW PLAYING</span> · ${esc(n.device || '')}</div>
        <div class="nf-title">${esc(title)}${m.year ? ` <span>${m.year}</span>` : ''}</div>
        <div class="nf-meta">${[m.episode, m.rating ? '★ ' + m.rating : '', n.kind === 'audio' ? 'music' : ''].filter(Boolean).map(esc).join(' · ')}</div>
        ${m.overview ? `<p class="nf-overview">${esc(m.overview)}</p>` : ''}
        <div class="nf-bar"><b id="nf-bar"></b></div><div class="nf-time" id="nf-time"></div></div></div>
      <div class="nf-foot"><span id="nf-clock"></span><span>tap to show the server stats</span></div>`;
  }
  const pct = n.dur ? Math.min(n.pos / n.dur * 100, 100) : 0;
  const d = new Date(), endsAt = n.dur ? new Date(Date.now() + Math.max(n.dur - n.pos, 0) * 1000) : null;
  const hm = t => `${pad(t.getHours())}:${pad(t.getMinutes())}`;
  const clk = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60; return (h ? h + ':' + pad(mm) : mm) + ':' + pad(ss); };
  $('#nf-bar').style.width = pct + '%';
  $('#nf-state').textContent = n.paused ? 'PAUSED' : 'NOW PLAYING';
  $('#nf-time').textContent = n.dur ? `${clk(n.pos)} / ${clk(n.dur)}${n.paused || !endsAt ? '' : ' · ends at ' + hm(endsAt)}` : '';
  $('#nf-clock').textContent = hm(d);
  el.classList.toggle('paused', !!n.paused);
}

// ------------------------------------------------------------ spoken alerts
let spokenKeys = null;
function speakNew(alerts) {
  const keys = new Set(alerts.map(a => a.title));
  if (spokenKeys && prefs.speak && 'speechSynthesis' in window) {
    const night = isNight();
    alerts.filter(a => !spokenKeys.has(a.title) && (!night || a.severity === 'crit')).forEach(a => {
      const u = new SpeechSynthesisUtterance(`Server alert. ${a.title}`);
      u.rate = 0.95; speechSynthesis.speak(u);
    });
  }
  spokenKeys = keys;
}

// ------------------------------------------------------------- status light
// At night (or on request) the whole screen becomes a soft glow: green = fine, amber = warning, red = problem.
let lightForced = false, lightSnoozeUntil = 0;
const isNight = () => { const h = new Date().getHours(); return h >= 23 || h < 7; };
function ambient(s) {
  let el = $('#glow');
  const want = lastOk && (lightForced || (prefs.night === 'light' && isNight())) && Date.now() > lightSnoozeUntil;
  if (!want) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'glow';
    el.onclick = () => { lightForced = false; lightSnoozeUntil = Date.now() + 120000; el.remove(); };
    document.body.appendChild(el);
  }
  const al = (s && s.alerts) || [], offline = Date.now() - lastOk > 15000;
  const level = offline || al.some(a => a.severity === 'crit') ? 'bad' : al.some(a => a.severity === 'warn') ? 'warn' : 'ok';
  const d = new Date();
  el.className = 'glow ' + level;
  el.innerHTML = `<div class="g-time">${pad(d.getHours())}:${pad(d.getMinutes())}</div>
    <div class="g-msg">${offline ? 'Server offline' : level === 'ok' ? 'All good' : esc(al[0].title)}</div>
    <div class="g-hint">tap to show stats</div>`;
}

function tick() {
  const d = new Date();
  if ($('#time')) {
    $('#time').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    $('#date').textContent = d.toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'});
  }
  const night = d.getHours() >= 23 || d.getHours() < 7;
  if ($('#dim')) $('#dim').style.opacity = prefs.night === 'dim' && night ? '.6' : '0';
  if (mode === 'dash') ambient(lastData);
}
setInterval(tick, 1000);
// move everything a few pixels every 3 minutes so nothing sits in one spot for days
setInterval(() => {
  const x = Math.round(Math.random() * 8 - 4), y = Math.round(Math.random() * 8 - 4);
  $('#root').style.transform = `translate(${x}px,${y}px)`;
}, 180000);

let wake = null;
async function keepAwake() {
  if (!('wakeLock' in navigator)) return false;
  try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); return true; }
  catch (e) { return false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { keepAwake(); if (mode === 'dash') poll(); } });
document.addEventListener('click', () => { if (!wake) keepAwake(); }, {once: true});

function menu() {
  const box = document.createElement('div');
  box.className = 'menu';
  const fsOK = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  const awake = !!wake, canWake = 'wakeLock' in navigator;
  box.innerHTML = `<div class="box"><h3>Display settings</h3>
    ${fsOK ? `<button data-a="fs">Full screen <span>⤢</span></button>` : ''}
    <button data-a="night">At night (23–07) <span>${{dim: 'dim the screen', light: 'status light', off: 'normal'}[prefs.night]}</span></button>
    <button data-a="light">Show status light now <span>tap it to come back</span></button>
    <button data-a="speak">Speak new alerts <span>${prefs.speak ? 'ON' : 'OFF'}</span></button>
    <button data-a="theme">Theme <span>${window.StratumThemes ? esc((StratumThemes.deviceOnly() ? '' : 'same as all devices: ') + ((StratumThemes.list.find(t => t.id === StratumThemes.get()) || {}).name || '')) : ''}</span></button>
    <button data-a="nowfull">Show what's playing full screen <span>${prefs.nowfull === true ? 'ON' : 'OFF'}</span></button>
    <button data-a="wake">Keep screen on <span>${awake ? 'ON' : canWake ? 'tap to enable' : 'not available'}</span></button>
    ${canWake ? '' : `<div class="note">This browser can't keep the screen on for a plain http address. On the tablet, set
      <b>Settings → Display → Screen timeout</b> to the longest value, or on Android turn on
      <b>Developer options → Stay awake</b> (while charging).</div>`}
    <button data-a="unpair" class="danger">Unpair this screen</button>
    <button data-a="close" class="primary">Close</button></div>`;
  box.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (e.target === box || a === 'close') return box.remove();
    if (a === 'fs') { const el = document.documentElement; (el.requestFullscreen || el.webkitRequestFullscreen).call(el); box.remove(); }
    if (a === 'night') { prefs.night = {dim: 'light', light: 'off', off: 'dim'}[prefs.night]; savePrefs(); tick(); box.remove(); menu(); }
    if (a === 'light') { lightForced = true; lightSnoozeUntil = 0; box.remove(); ambient(lastData); }
    if (a === 'theme' && window.StratumThemes) {
      // cycle: same as all devices -> each theme for this tablet only -> back to same as all devices
      const T = StratumThemes, ids = T.list.map(t => t.id);
      if (!T.deviceOnly()) T.setDevice(ids[0]);
      else { const i = ids.indexOf(T.get()); T.setDevice(i + 1 < ids.length ? ids[i + 1] : ''); }
      box.remove(); menu(); return;
    }
    if (a === 'nowfull') { prefs.nowfull = prefs.nowfull !== true; savePrefs(); nowSnooze = 0; box.remove(); menu(); if (lastData) nowFull(lastData.now); }
    if (a === 'speak') {
      prefs.speak = !prefs.speak; savePrefs();
      if (prefs.speak && 'speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance('Alerts will be spoken.'));
      box.remove(); menu();
    }
    if (a === 'wake') { toast(await keepAwake() ? 'Screen will stay on' : 'Not available in this browser'); box.remove(); }
    if (a === 'unpair' && confirm('Unpair this screen? You will need to approve a new code to use it again.')) {
      localStorage.removeItem(TOKEN_KEY); token = ''; box.remove(); pair();
    }
  };
  document.body.appendChild(box);
}

// ---------------------------------------------------------------- terminal
// The pairing key only shows stats. The terminal needs a Stratum admin sign-in every time it is
// opened on the tablet, and signs out again when it is closed.
async function terminalOverlay() {
  const box = document.createElement('div');
  box.className = 'menu term-overlay';
  document.body.appendChild(box);
  let session = null, signedInHere = false;
  const close = async () => {
    if (session) session.close();
    if (signedInHere) { try { await fetch('api/logout', {method: 'POST', headers: {'X-Stratum': '1', 'Content-Type': 'application/json'}, body: '{}'}); } catch (e) {} }
    box.remove();
  };
  const api = async (url, body) => {
    const r = await fetch(url, {method: 'POST', headers: {'X-Stratum': '1', 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'failed');
    return d;
  };
  const signIn = () => {
    box.innerHTML = `<form class="box" id="t-login"><h3>Terminal</h3>
      <div class="note">Sign in with a Stratum <b>admin</b> account. You'll be signed out again when you close the terminal.</div>
      <input name="u" placeholder="Stratum username" autocomplete="username" autocapitalize="off" required>
      <input name="p" type="password" placeholder="Password" autocomplete="current-password" required>
      <div class="note" id="t-err" style="color:var(--bad)"></div>
      <button class="primary" type="submit">Sign in</button><button type="button" data-x>Cancel</button></form>`;
    box.querySelector('[data-x]').onclick = close;
    box.querySelector('#t-login').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      try {
        const d = await api('api/login', {username: f.get('u'), password: f.get('p')});
        signedInHere = true;
        if (!d.user.admin) { $('#t-err').textContent = 'That account is not an admin.'; return; }
        askUser();
      } catch (err) { $('#t-err').textContent = err.message; }
    };
  };
  const askUser = () => {
    const last = localStorage.getItem('stratum.term.user') || '';
    box.innerHTML = `<form class="box" id="t-user"><h3>Terminal</h3>
      <div class="note">Connects to this server over SSH. Enter your <b>Linux</b> username; the terminal asks for its password.</div>
      <input name="u" placeholder="Linux username" value="${esc(last)}" autocapitalize="off" spellcheck="false" required>
      <button class="primary" type="submit">Connect</button><button type="button" data-x>Cancel</button></form>`;
    box.querySelector('[data-x]').onclick = close;
    box.querySelector('#t-user').onsubmit = async e => {
      e.preventDefault();
      const user = new FormData(e.target).get('u').trim().toLowerCase();
      if (!/^[a-z_][a-z0-9_.-]{0,31}$/.test(user)) return toast('Not a valid Linux username');
      localStorage.setItem('stratum.term.user', user);
      box.innerHTML = `<div class="term-full"><div class="term-bar"><b>Terminal</b><span>${esc(user)}@server</span>
        <button type="button" data-x>Close</button></div><div class="term-host"></div></div>`;
      box.querySelector('[data-x]').onclick = close;
      try { session = await StratumTerm.open(box.querySelector('.term-host'), {user}); }
      catch (err) { toast(err.message); close(); }
    };
  };
  try {
    const me = await (await fetch('api/me', {cache: 'no-store'})).json();
    if (me.user && me.user.admin) { if (!me.terminal) { toast('The terminal is turned off on this server'); return close(); } askUser(); }
    else signIn();
  } catch (e) { toast("Can't reach the server"); close(); }
}

tick();
start();
