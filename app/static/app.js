'use strict';
/* Stratum's website: signing in, the frame around every page, moving between pages, and the Overview.
   The other pages live in files.js, media.js, pages.js, history.js, settings.js and hardware.js. */

// --------------------------------------------------------------------- state
let ME = null, STATS = null, HEALTH = null, PAGE = null, NIGHT = {on: false}, OFFLINE = false;
let statTimer = null, healthTimer = null, clockTimer = null;
const statListeners = new Set(), healthListeners = new Set();
const html = document.documentElement;
history.scrollRestoration = 'manual';
// The browser's own bar takes the colour of the theme.
const tintBar = () => { $('meta[name=theme-color]').content = getComputedStyle(html).backgroundColor; };
tintBar(); if (window.StratumThemes) StratumThemes.onChange(tintBar);

// "Now playing": players report in every 10 seconds so Overview and the tablet can show them.
const CLIENT = sessionStorage.getItem('stratum.client') || (() => {
  const c = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem('stratum.client', c); return c;
})();
const reportPlaying = item => post('api/media/playing', {client: CLIENT, ...item}).then(r => { NIGHT = r.movie_night || NIGHT; }).catch(() => {});
const reportStopped = () => post('api/media/stopped', {client: CLIENT}).catch(() => {});

// ---------------------------------------------------------------------- boot
async function boot() {
  clearTimeout(statTimer); clearTimeout(healthTimer); clearInterval(clockTimer);
  let me;
  try { me = await api('api/me'); } catch (e) {
    if (e.status === 0) { $('#app').innerHTML = `<div class="login">${empty('wifi', "Can’t reach the server", 'Check that it is on and that you are on the same network. This page tries again by itself.')}</div>`; setTimeout(boot, 4000); return; }
    me = {user: null};
  }
  const first = !ME;
  ME = me.user ? me : null;
  if (!ME) { if (PAGE) PAGE.close(); PAGE = null; window.onhashchange = null; return showLogin(me.setup_needed); }
  STATS = HEALTH = null;
  shell(); window.onhashchange = navigate; navigate(); pollStats(); pollHealth();
  if (first && boot.signed) anim($('.shell'), [{opacity: 0, transform: 'scale(.975)'}, {opacity: 1, transform: 'none'}], 'smooth');
  boot.signed = false;
}

function showLogin(setup) {
  stopPlayer(); forgetLibrary();
  $$('dialog').forEach(d => d.remove());
  html.dataset.page = 'login'; html.classList.remove('titled', 'scrolled'); document.title = 'Sign in – Stratum';
  $('#app').innerHTML = `<div class="login"><form class="login-box" id="login-form">
    <div class="appicon login-mark">${MARK}</div>
    <h1>Sign in to Stratum</h1>
    ${setup ? `<div class="alert info"><div class="al-b"><b>Make the first account</b><p>Nobody has one yet. Type this on the server, with your own name:</p><p><code>sudo stratum adduser NAME --admin</code></p></div></div>` : ''}
    <div class="login-f"><label><span class="sr">Name</span><input type="text" name="username" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Name" required autofocus></label>
      <label><span class="sr">Password</span><input type="password" name="password" autocomplete="current-password" placeholder="Password" required></label></div>
    <p id="login-err" role="alert"></p>
    <button class="primary big-b" type="submit">Sign in</button>
  </form></div>`;
  // The one little show: Stratum's three layers settle into place.
  const L = $$('.login-mark path'), d = i => ({delay: 90 + i * 95});
  anim($('.login-mark'), [{opacity: 0, transform: 'scale(.7)'}, {opacity: 1, transform: 'none'}], 'bouncy');
  L.forEach((p, i) => anim(p, [{opacity: 0, transform: 'translateY(-9px)'}, {opacity: getComputedStyle(p).opacity, transform: 'none'}], 'bouncy', d(i)));
  anim($('.login h1'), [{opacity: 0}, {opacity: 1}], {duration: 500, easing: 'ease-out'}, {delay: 300});
  const f = $('#login-form'), b = $('button', f);
  f.onsubmit = async e => {
    e.preventDefault();
    const v = new FormData(f);
    b.classList.add('busy'); b.disabled = true;
    try {
      await post('api/login', {username: v.get('username').trim(), password: v.get('password')});
      await anim($('.login-box'), [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(1.06)'}], {duration: 220, easing: 'ease-in'}, {fill: 'forwards'});
      boot.signed = true; boot();
    } catch (err) {
      b.classList.remove('busy'); b.disabled = false;
      $('#login-err').textContent = err.status === 401 ? 'That name and password don’t match. Try again.' : err.message;
      shake($('.login-f')); f.password.select();
    }
  };
}

// --------------------------------------------------------------------- frame
const PAGES = () => {
  const a = ME.user.admin;
  return [
    ['Server', [['dashboard', 'dash', 'Overview'], ['history', 'chart', 'History'], ['fans', 'fan', 'Fans']]],
    ['Storage', [['files', 'folder', 'Files'], a && ['disks', 'disk', 'Disks'], a && ['cleaner', 'broom', 'Cleaner']]],
    ['Media', [['videos', 'film', 'Videos'], ['music', 'audio', 'Music'], ['photos', 'image', 'Photos']]],
    ['Manage', [a && ['apps', 'apps', 'Apps'], a && ['security', 'shield', 'Security'], a && ['admin', 'gear', 'Settings'],
      a && ME.terminal && ['terminal', 'terminal', 'Terminal'], ['account', 'user', 'Account']]],
  ].map(([g, l]) => [g, l.filter(Boolean)]);
};
const TABS = ['dashboard', 'files', 'videos', 'music'];

function shell() {
  const link = ([r, ic, label]) => `<a href="#/${r}" data-r="${r}">${icon(ic)}<span>${label}</span></a>`;
  const all = PAGES(), flat = all.flatMap(g => g[1]);
  $('#app').innerHTML = `<div class="shell">
   <aside class="rail">
    <a class="rail-top" href="#/dashboard"><span class="appicon">${MARK}</span><span class="grow"><b class="cut" id="host">Stratum</b><small><i class="led" id="conn"></i><span id="conn-t">Connected</span></small></span></a>
    <nav aria-label="Pages"><i class="rail-on"></i>${all.map(([g, l]) => `<h3>${g}</h3>${l.map(link).join('')}`).join('')}</nav>
    <div class="me"><span class="face">${esc(ME.user.name[0] || '?')}</span><span class="grow"><b class="cut">${esc(ME.user.name)}</b><small>${ME.user.admin ? 'Admin' : ME.user.readonly ? 'Can only view' : 'User'}</small></span>
      <button class="ib clear" data-out aria-label="Sign out" data-tip="Sign out">${icon('logout')}</button></div>
   </aside>
   <div class="main">
    <header class="bar" id="bar"><button class="back" id="back" hidden>${icon('left')}<span></span></button><div class="bar-t cut" id="bar-t"></div>
     <div class="vitals"><span>Processor <b id="v-cpu">–</b></span><span>Memory <b id="v-mem">–</b></span><span data-tip="Download and upload, right now">Network <b id="v-rx">–</b> <span class="faint">down</span> <b id="v-tx">–</b> <span class="faint">up</span></span></div>
     <a class="bar-al" id="v-al" href="#/dashboard" hidden></a>
     <time id="v-time"></time></header>
    <main class="view" id="view" tabindex="-1"></main>
   </div>
   <nav class="tabs" aria-label="Pages"><i class="tabs-on"></i>${TABS.map(r => link(flat.find(p => p[0] === r))).join('')}<button type="button" id="more" aria-haspopup="dialog">${icon('more')}<span>More</span></button></nav>
   <div id="player-root"></div>
  </div>`;
  $('#more').onclick = moreSheet;
  $('#back').onclick = () => { const b = PAGE && PAGE.back; if (b) goBack(b[1]); };
  $$('.shell [data-out]').forEach(b => b.onclick = signOut);
  $$('.rail a, .tabs a').forEach(a => a.addEventListener('click', e => {  // the page you're on: back to its top
    if (location.hash === a.getAttribute('href')) { e.preventDefault(); scrollTo({top: 0, behavior: calm.matches ? 'auto' : 'smooth'}); }
  }));
  const tick = () => {
    const d = new Date(), t = `<span>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}</span>${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const el = $('#v-time'); if (el && el._t !== t) { el._t = t; el.innerHTML = t; }
  };
  tick(); clockTimer = setInterval(tick, 1000);
}
async function signOut() { try { await post('api/logout'); } catch (e) {} ME = null; boot(); }

function moreSheet() {
  const rest = PAGES().flatMap(g => g[1]).filter(p => !TABS.includes(p[0]));
  const d = modal(`<div class="more-g">${rest.map(([r, ic, l]) => `<a href="#/${r}" class="${PAGE && PAGE.nav === r ? 'on' : ''}">${icon(ic)}<span>${l}</span></a>`).join('')}</div>
    <div class="more-me"><span class="face">${esc(ME.user.name[0] || '?')}</span><span class="grow"><b class="cut">${esc(ME.user.name)}</b><small class="dim">on ${esc(STATS ? STATS.host.hostname : location.hostname)}, Stratum ${esc(ME.version)}</small></span><button type="button" data-out>Sign out</button></div>`, {cls: 'more'});
  d.setAttribute('aria-label', 'More pages');
  d.addEventListener('click', e => { if (e.target.closest('a')) d.done(); if (e.target.closest('[data-out]')) { d.done(); signOut(); } });
}

// The lit-up entry glides from page to page.
function markNav(name) {
  $$('.rail nav a, .tabs a').forEach(a => { const on = a.dataset.r === name; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const r = $('.rail nav a.on'), ro = $('.rail-on');
  if (r) { if (!ro._on) ro.style.transition = 'none'; ro.style.transform = `translateY(${r.offsetTop}px)`; ro.style.opacity = 1; if (!ro._on) { ro.offsetWidth; ro.style.transition = ''; ro._on = 1; }
    const n = r.parentElement; if (r.offsetTop < n.scrollTop || r.offsetTop + 60 > n.scrollTop + n.clientHeight) n.scrollTop = r.offsetTop - n.clientHeight / 2; } else ro.style.opacity = 0;
  const more = $('#more'), t = $('.tabs a.on') || more, to = $('.tabs-on');
  more.classList.toggle('on', t === more);
  if (!to._on) to.style.transition = 'none';
  to.style.width = t.offsetWidth + 'px'; to.style.transform = `translateX(${t.offsetLeft}px)`;
  if (!to._on) { to.offsetWidth; to.style.transition = ''; to._on = 1; }
}
window.addEventListener('resize', () => { if (PAGE && $('.tabs')) { const t = $('.tabs-on'); t._on = 0; markNav(PAGE.nav); } });

// -------------------------------------------------------------------- pages
/* Every visit to a page gets its own Page. When you leave, it is closed: its timers stop, and answers that
   arrive late have nowhere to land. */
class Page {
  constructor(name, nav, parts) { this.name = name; this.nav = nav; this.parts = parts; this.open = true; this.offs = []; this.back = null; this.el = document.createElement('div'); this.el.className = 'page pg-' + name; }
  $(s) { return $(s, this.el); }
  $$(s) { return $$(s, this.el); }
  draw(h) { if (this.open) { this.el.innerHTML = h; if (this.shown) anim(this.el, [{opacity: 0}, {opacity: 1}], {duration: 160, easing: 'ease-out'}); this.shown = true; } return this.open; }
  bones(kind) { this.el.innerHTML = bones[kind](); }
  title(t, back = null) {
    if (!this.open) return;
    this.back = back; document.title = `${t} – ${STATS ? STATS.host.hostname : 'Stratum'}`; this.name_ = t;
    $('#bar-t').textContent = t;
    const b = $('#back'); b.hidden = !back; if (back) $('span:last-child', b).textContent = back[0];
    html.classList.toggle('sub', !!back);
  }
  leave(f) { if (this.open) this.offs.push(f); else f(); }
  stats(f) { statListeners.add(f); this.leave(() => statListeners.delete(f)); if (STATS) f(STATS); }
  health(f) { healthListeners.add(f); this.leave(() => healthListeners.delete(f)); if (HEALTH) f(HEALTH); }
  every(ms, f) {  // now, and again and again while the page is open and visible
    let t; const run = async () => { if (!document.hidden) try { await f(); } catch (e) {} if (this.open) t = setTimeout(run, ms); };
    this.leave(() => clearTimeout(t)); return run();
  }
  close() { this.open = false; this.offs.splice(0).forEach(f => { try { f(); } catch (e) {} }); }
}
const VIEWS = () => ({dashboard: viewDashboard, files: viewFiles, videos: viewVideos, watch: viewWatch, music: viewMusic, photos: viewPhotos,
  admin: viewAdmin, account: viewAccount, terminal: viewTerminal, disks: viewDisks, fans: viewFans, history: viewHistory, apps: viewApps, security: viewSecurity, cleaner: viewCleaner});
const SCROLL = new Map();
const again = () => navigate(true);  // draw the open page anew, right where it is
function goBack(to) { if (history.state && history.state.from === to) history.back(); else location.hash = to; }

function navigate(stay) {
  stay = stay === true;
  const old = PAGE, views = VIEWS();
  if (!stay) $$('dialog[open]').forEach(d => (d.done ? d.done(null) : d.close()));  // Back also closes a window that was left open
  let st = history.state && history.state.i ? history.state : null;
  const fresh = !st;
  if (fresh) { st = {i: Date.now(), from: old ? old.hash : ''}; history.replaceState(st, ''); }
  let parts; try { parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent); } catch (e) { parts = ['dashboard']; }
  const name = views[parts[0]] ? parts[0] : 'dashboard', rest = name === parts[0] ? parts.slice(1) : [];
  // Moving about inside one page (Settings): the page does it itself.
  if (!stay && old && old.open && old.name === name && old.inside && old.inside(rest)) { old.hash = location.hash; old.i = st.i; old.parts = rest; return; }
  const page = new Page(name, name === 'watch' ? 'videos' : name, rest);
  page.hash = location.hash || '#/dashboard'; page.i = st.i;
  const y = stay ? scrollY : fresh ? 0 : SCROLL.get(st.i) || 0;
  let work;
  const swap = () => {
    if (old) old.close();
    PAGE = page; html.dataset.page = name; html.classList.remove('sub');
    $('#back').hidden = true; $('#bar-t').textContent = '';
    $('#view').replaceChildren(page.el); DRAWN = performance.now();
    try { work = Promise.resolve(views[name](rest, page)); } catch (e) { work = Promise.reject(e); }
    scrollTo(0, y); onScroll();
    if (!stay) markNav(page.nav);
  };
  // A poster or cover that is on both pages travels from one to the other.
  const key = pageKey(page) || pageKey(old), a = !stay && key && old && old.hero && seen(old.hero(key));
  if (a && document.startViewTransition && !calm.matches) {
    a.style.viewTransitionName = 'hero';
    let b; const vt = document.startViewTransition(() => { swap(); b = page.hero && seen(page.hero(key)); if (b) b.style.viewTransitionName = 'hero'; });
    vt.finished.catch(() => {}).then(() => { if (b) b.style.viewTransitionName = ''; });
    vt.ready.catch(() => {});
  } else {
    swap();
    // Going deeper on a phone comes in from the side, like everything else there.
    const deeper = fresh && page.back && old && old.name === name && phone.matches;
    if (!stay && old) anim(page.el, [{opacity: 0, transform: deeper ? 'translateX(44px)' : 'none'}, {opacity: 1, transform: 'none'}], deeper ? 'snappy' : {duration: 200, easing: 'ease-out'});
  }
  if (!stay && old) setTimeout(() => { if (page.open) $('#view').focus({preventScroll: true}); }, 0);
  const settle = () => { work.then(() => { if (page.open && y && Math.abs(scrollY - y) > 4 && !page.moved) scrollTo(0, y); page.shown = true; })
    .catch(e => { if (e.status !== 401 && page.open) { page.draw(`<div class="err-page">${empty('alert', 'This page didn’t open', esc(said(e)), '<button data-again>Try again</button>')}</div>`); page.$('[data-again]').onclick = again; } }); };
  if (work) settle(); else setTimeout(function wait() { if (work) settle(); else setTimeout(wait, 10); }, 10);
}
const pageKey = p => (p && ((p.name === 'watch') || (p.name === 'music' && p.parts[0])) ? p.name + ':' + p.parts.join('/') : '');
const seen = el => { if (!el) return null; const r = el.getBoundingClientRect(); return r.bottom > 40 && r.top < innerHeight - 40 && r.width ? el : null; };

function onScroll() {
  const y = scrollY;
  if (PAGE) SCROLL.set(PAGE.i, y);
  html.classList.toggle('scrolled', y > 12);
  const h = PAGE && PAGE.$('h1'), bar = $('#bar');
  html.classList.toggle('titled', !!h && !!bar && h.getBoundingClientRect().bottom < bar.offsetHeight - 6);
}
addEventListener('scroll', onScroll, {passive: true});
['wheel', 'touchmove', 'keydown'].forEach(t => addEventListener(t, () => { if (PAGE) PAGE.moved = true; }, {passive: true}));
addEventListener('keydown', e => {  // "/" jumps to the page's search box
  if (e.key !== '/' || e.ctrlKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || $('dialog[open]')) return;
  const f = PAGE && PAGE.$('.find input'); if (f) { e.preventDefault(); f.focus(); f.select(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && ME) { pollStats(); pollHealth(); } });

// -------------------------------------------------------- measurements, alerts
async function pollStats() {
  clearTimeout(statTimer);
  if (!ME) return;
  if (!document.hidden) {
    try {
      const s = await api('api/stats');
      if (!ME) return;
      const first = !STATS; STATS = s;
      if (OFFLINE) online();
      if (first) { $('#host').textContent = s.host.hostname; if (PAGE && PAGE.name_) document.title = `${PAGE.name_} – ${s.host.hostname}`; }
      const rx = s.network.reduce((a, n) => a + n.rx_rate, 0), tx = s.network.reduce((a, n) => a + n.tx_rate, 0), pc = v => Math.round(v) + '%';
      if (!phone.matches) { num($('#v-cpu'), s.cpu.percent, pc); num($('#v-mem'), s.memory.percent, pc); num($('#v-rx'), rx, rate); num($('#v-tx'), tx, rate); }   // a phone has no side bar
      statListeners.forEach(f => { try { f(s); } catch (e) { console.error(e); } });
    } catch (e) { if (e.status !== 401 && ME) offline(); }
  }
  if (ME) statTimer = setTimeout(pollStats, 2000);
}
let RESTARTING = 0;  // when you asked for a restart
function offline() {
  pollStats.miss = (pollStats.miss || 0) + 1;
  if (OFFLINE || pollStats.miss < 2) return;
  OFFLINE = true; html.classList.add('lost'); $('#conn').className = 'led bad'; $('#conn-t').textContent = 'Not connected';
  html.dataset.state = 'crit';
  const b = document.createElement('div'); b.id = 'off'; b.className = 'offline'; b.setAttribute('role', 'alert');
  b.innerHTML = `${SPIN}<span>${Date.now() - RESTARTING < 3e5 ? 'The server is restarting. This page comes back by itself.' : 'Can’t reach the server. Trying again…'}</span>`; document.body.append(b);
  if (HEALTH) healthListeners.forEach(f => f(HEALTH));
  anim(b, [{opacity: 0, transform: `translateY(${phone.matches ? 20 : -20}px)`}, {opacity: 1, transform: 'none'}], 'snappy');
}
async function online() {
  OFFLINE = false; pollStats.miss = 0; html.classList.remove('lost'); $('#conn').className = 'led'; $('#conn-t').textContent = 'Connected';
  const b = $('#off'); if (b) b.remove();
  if (RESTARTING) { RESTARTING = 0; toast('The server is back'); }
  if (HEALTH) healthListeners.forEach(f => f(HEALTH));
  // It was away because it was updated? Then this page is the old one.
  try {
    const me = await api('api/me');
    if (me.version !== ME.version) { if ((window.busyNow && busyNow()) || $('dialog[open]')) toast(`Stratum was updated to ${me.version}. Reload the page when you’re done.`); else return location.reload(); }
  } catch (e) {}
  if (PAGE && PAGE.el.textContent.includes(LOST) && !$('dialog[open]')) again();  // what couldn't load before, loads now
}

async function pollHealth() {
  clearTimeout(healthTimer);
  if (!ME) return;
  if (!document.hidden) {
    try {
      const h = await api('api/health');
      if (!ME) return;
      h.hidden = h.alerts.filter(a => a.dismissed); h.alerts = h.alerts.filter(a => !a.dismissed);
      HEALTH = h; showAlertCount();
      healthListeners.forEach(f => f(h));
    } catch (e) {}
  }
  if (ME) healthTimer = setTimeout(pollHealth, 30000);
}
// Six new devices are one thing to look at, not six.
const alertThings = l => l.filter(a => !a.key.startsWith('device:')).length + (l.some(a => a.key.startsWith('device:')) ? 1 : 0);
function showAlertCount() {
  const el = $('#v-al'), l = HEALTH.alerts, n = alertThings(l), crit = l.some(a => a.severity === 'crit'), warn = l.some(a => a.severity === 'warn');
  if (!el) return;
  el.hidden = !n; el.className = 'bar-al ' + (crit ? 'crit' : warn ? 'warn' : 'info');
  el.innerHTML = `${icon(crit || warn ? 'alert' : 'bell')}<span>${crit || warn ? plural(n, 'alert') : plural(n, 'notice')}</span>`;
}

// ------------------------------------------------------------------ overview

function viewDashboard(_, page) {
  const admin = ME.user.admin;
  page.title('Overview');
  page.draw(`<header class="head hello"><div class="head-t"><h1><i class="lamp off" id="d-lamp"></i><span id="d-say">Checking on the server</span></h1><p class="lead" id="d-sub">&nbsp;</p></div>
     <div class="acts"><button id="d-night" ${admin ? '' : 'hidden'}>${icon('moon')}<span>Movie night</span></button></div></header>
   <div class="alerts" id="d-alerts"></div><div id="d-now"></div>
   <div class="grid bento">
    <section class="card c6 r2 b-cpu" aria-label="Processor"><div class="card-h"><h2>Processor</h2><div class="right cut" id="cpu-name"></div></div>
      <div class="b-top"><div class="big"><span id="cpu-n">–</span><small>%</small></div><div class="cores" id="cpu-cores" aria-hidden="true"></div></div>
      <p class="cap" id="cpu-cap">&nbsp;</p><div class="b-live" id="cpu-live"></div></section>
    <section class="card c3 b-sq" aria-label="Memory"><div class="card-h"><h2>Memory</h2></div>
      <div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42"/><circle class="on" id="mem-ring" cx="50" cy="50" r="42" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/></svg><div class="big s"><span id="mem-n">–</span><small>%</small></div></div>
      <p class="cap" id="mem-cap">&nbsp;</p></section>
    <section class="card c3 b-sq" id="b-temp" aria-label="Temperature"><div class="card-h"><h2>Temperature</h2></div>
      <div class="big m"><span id="tmp-n">–</span><small>°C</small></div><p class="cap" id="tmp-word">&nbsp;</p><div class="scale" id="tmp-scale"><i></i></div><div class="scale-l"><span>20</span><span>60</span><span>100</span></div></section>
    <section class="card c6 b-net" aria-label="Network"><div class="card-h"><h2>Network</h2></div>
      <div class="b-two"><div><p class="cap"><i class="dot" style="background:var(--s1)"></i>Download</p><div class="big s" id="net-rx">–</div></div><div><p class="cap"><i class="dot" style="background:var(--s2)"></i>Upload</p><div class="big s" id="net-tx">–</div></div></div>
      <div class="b-live" id="net-live"></div></section>
    <div class="grid" id="d-gpus" hidden></div>
    <div class="c7 col">${card('Storage', '<div class="vols" id="d-vols"></div>')}<div id="d-raid" hidden></div>${card('Disk health', '<div class="list" id="d-smart"></div>', {right: '<span id="smart-age"></span>'})}</div>
    <div class="c5 col">${card('Power and cost', '<div id="d-energy" class="b-fill"></div>')}${card('Updates', '<div id="d-updates" class="b-fill"></div>')}</div>
    ${card('Using the most memory', '<div class="procs" id="d-procs"></div>', {cls: 'c6'})}
    ${card('Services', '<div class="list tight" id="d-svcs"></div>', {cls: 'c3'})}
    ${card('All temperatures', '<div class="temps" id="d-temps"></div>', {cls: 'c3'})}
    ${card('About this server', '<div class="about" id="d-sys"></div>', {cls: 'c12'})}
   </div>`);
  const q = s => page.$(s);

  // ---- what the page says first
  const say = () => {
    const l = HEALTH ? HEALTH.alerts : [], crit = l.filter(a => a.severity === 'crit').length, warn = l.filter(a => a.severity === 'warn').length;
    const st = OFFLINE ? 'crit' : crit ? 'crit' : warn ? 'warn' : HEALTH ? 'ok' : 'off', n = crit || warn;
    const w = OFFLINE ? 'Can’t reach the server' : !HEALTH ? 'Checking on the server' : crit ? (n === 1 ? 'One problem needs you now' : `${NUMBER[n] || n} problems need you now`)
      : warn ? (n === 1 ? 'One thing needs a look' : `${NUMBER[n] || n} things need a look`) : 'Everything is running well';
    q('#d-lamp').className = 'lamp ' + st; html.dataset.state = st;
    const s = q('#d-say'); if (s.textContent !== w) { s.textContent = w; anim(s, [{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'}); }
  };

  // ---- every two seconds
  const cpuLive = live(q('#cpu-live'), {colors: ['var(--s1)'], max: 100}), netLive = live(q('#net-live'), {colors: ['var(--s1)', 'var(--s2)'], floor: 50000});
  page.stats(s => {
    const h = s.host, m = s.memory, seq = s.history.seq || Math.floor(s.time / 2);
    q('#d-sub').innerHTML = `<b>${esc(h.hostname)}</b> has been up for ${span(h.uptime_seconds)}.`;
    num(q('#cpu-n'), s.history.cpu.length > 1 ? s.history.cpu[s.history.cpu.length - 2] : s.cpu.percent);  // the value the graph is drawing
    q('#cpu-name').textContent = shortCpu(h.cpu_model);
    const cores = q('#cpu-cores'); if (!cores._eye) { cores._eye = true; [cores, q('.ring')].forEach(e => onSight(e, on => e.classList.toggle('unseen', !on))); }
    if (cores.children.length !== s.cpu.per_core.length) cores.innerHTML = '<span><i></i></span>'.repeat(s.cpu.per_core.length);
    s.cpu.per_core.forEach((p, i) => { cores.children[i].firstChild.style.transform = `scaleY(${Math.max(p, 3) / 100})`; });
    q('#cpu-cap').textContent = `${s.cpu.per_core.length} threads, load ${s.cpu.load[0].toFixed(1)}${s.cpu.power_w != null ? `, using ${Math.round(s.cpu.power_w)} W` : ''}`;
    cpuLive.set([s.history.cpu], seq); netLive.set([s.history.rx, s.history.tx], seq);
    num(q('#mem-n'), m.percent); q('#mem-ring').style.strokeDashoffset = RING * (1 - m.percent / 100); q('#mem-ring').setAttribute('class', 'on ' + lvl(m.percent));
    q('#mem-cap').textContent = `${bytes(m.used)} of ${bytes(m.total)}`;
    num(q('#net-rx'), s.network.reduce((a, n) => a + n.rx_rate, 0), rate); num(q('#net-tx'), s.network.reduce((a, n) => a + n.tx_rate, 0), rate);
    // temperature: the processor's own sensor
    const T = s.temperatures, cpu = T.find(t => /package|pkg|tctl|tdie/i.test(t.label)) || T[0];
    q('#b-temp').classList.toggle('none', !cpu);
    num(q('#tmp-n'), cpu ? cpu.celsius : null); q('#tmp-word').textContent = cpu ? `Processor, ${tempWord(cpu.celsius).toLowerCase()}` : 'This computer reports no temperatures.';
    q('#tmp-scale i').style.left = clamp(((cpu ? cpu.celsius : 20) - 20) / 80 * 100, 0, 100) + '%';
    morph(q('#d-temps'), T.map(t => `<div data-key="${esc(t.label)}"><span class="cut">${esc(t.label)}</span>${coolScale(t.celsius)}<b class="${heat(t.celsius)}">${Math.round(t.celsius)}°</b></div>`).join('') || empty('info', '', 'This computer reports no temperatures.'));
    // graphics cards
    const G = s.gpus || [], box = q('#d-gpus'); box.hidden = !G.length;
    if (G.length) morph(box, G.map((g, i) => {
      const busy = g.encoder || g.decoder, f = (l, v, u, c = '', tip = '') => `<div ${tip ? `data-tip="${tip}"` : ''}><p class="cap">${l}</p><div class="big s ${c}">${v}<small>${u}</small></div></div>`;
      return `<section class="card ${G.length > 1 ? 'c6' : 'c12'} b-gpu" data-key="gpu${i}"><div class="card-h"><h2 class="cut">${esc(shortGpu(g.name))}</h2><div class="right">${busy ? pill('Converting a video', 'blue') : g.load > 5 ? 'Working' : 'Resting'}</div></div>
        <div class="b-four">${f('Load', g.load != null ? Math.round(g.load) : '–', '%')}${f('Temperature', g.temp != null ? Math.round(g.temp) : '–', '°C', heat(g.temp))}
        ${f('Power', (g.power_estimated ? '<span class="about-n">about</span> ' : '') + (g.power != null ? Math.round(g.power) : '–'), 'W', '', g.power_estimated ? 'This card doesn’t measure its power, so this is worked out from its load.' : g.limit ? `At most ${Math.round(g.limit)} W` : '')}
        ${f('Memory', g.mem_used != null ? (g.mem_used / 1024).toFixed(1) : '–', g.mem_total ? `of ${(g.mem_total / 1024).toFixed(0)} GB` : 'GB')}</div>
        ${g.mem_total ? meter(g.mem_used / g.mem_total * 100, '') : ''}<p class="cap b-foot"><span>${g.fan == null ? '' : g.fan ? `Fan at ${Math.round(g.fan)}%` : 'Fan off, it’s cool enough'}</span><span>${g.clock != null ? `${Math.round(g.clock)} MHz` : ''}</span></p></section>`;
    }).join(''));
    // storage: one bar per disk, with the shared folders on it
    const vols = volumes(s);
    morph(q('#d-vols'), vols.map(v => (v.missing ? `<div class="vol" data-key="${esc(v.key)}"><div class="row between"><b>${esc(v.name)}</b>${pill('Folder missing', 'bad')}</div><p class="cap">Is a disk unplugged?</p></div>`
      : `<div class="vol" data-key="${esc(v.key)}"><div class="row between"><b class="cut">${v.names.map(esc).join(' and ')}</b><span class="dim nowrap">${bytes(v.free)} free of ${bytes(v.total)}</span></div>${meter(v.percent, lvl(v.percent), 'data-thick')}
         ${v.disk ? `<p class="cap">${Math.round(v.percent)}% full${v.sys ? ', Debian and Stratum live here' : ''}</p>` : ''}</div>`)).join('') || empty('disk', 'No disks yet'));
    const top = s.processes.top, mx = Math.max(1, ...top.map(p => p.rss));
    morph(q('#d-procs'), top.map(p => `<div data-key="${p.pid}"><span class="cut">${esc(p.name)}</span><div class="meter thin"><i style="width:${(p.rss / mx * 100).toFixed(1)}%"></i></div><b class="num">${bytes(p.rss)}</b></div>`).join(''));
    morph(q('#d-svcs'), s.services.map(v => { const up = v.state === 'active'; return `<div class="li" data-key="${esc(v.name)}"><i class="led ${up ? '' : v.state === 'failed' ? 'bad' : 'off'}"></i><div class="t"><b>${esc(v.name)}</b></div><span class="v ${v.state === 'failed' ? 'bad' : ''}">${up ? 'Running' : v.state === 'failed' ? 'Failed' : 'Stopped'}</span></div>`; }).join('')
      || `<p class="cap">Stratum can keep an eye on programs here, and tell you if one stops.</p>${admin ? '<div class="acts"><a class="btn sm" href="#/admin">Choose services</a></div>' : ''}`);
    morph(q('#d-sys'), [['Name', h.hostname], ['System', h.os.replace('GNU/Linux ', '')], ['Kernel', h.kernel], ['Processor', shortCpu(h.cpu_model) + `, ${h.cores} threads`], ['Address', h.ips.join(', ') || '–'],
      ['Swap', m.swap_total ? `${bytes(m.swap_used)} of ${bytes(m.swap_total)}` : 'Off'], ['Programs running', s.processes.count], ['Stratum', ME.version]].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join(''));
    const R = q('#d-raid'); R.hidden = !s.raid.length;
    if (s.raid.length) morph(R, card('RAID', `<div class="list">${s.raid.map(r => `<div class="li" data-key="${esc(r.name)}"><i class="led ${r.degraded ? 'bad' : ''}"></i><div class="t"><b>${esc(r.name)}, ${esc(r.level)}</b><small>${esc(r.devices.join(', '))}</small></div>${r.sync ? pill(esc(r.sync), 'warn') : ''}${pill(r.degraded ? 'Missing a disk' : 'Healthy', r.degraded ? 'bad' : 'ok')}</div>`).join('')}</div>`));
  });

  // ---- alerts, disk health and updates
  page.health(H => {
    say(); drawAlerts(q('#d-alerts'), H);
    const h = H.health, sm = (h && h.smart) || {}, u = (h && h.updates) || {};
    q('#smart-age').textContent = H.age != null && sm.disks && sm.disks.length ? `Checked ${agoS(H.age)}` : '';
    const word = {ok: ['Healthy', 'ok'], warn: ['Keep an eye on it', 'warn'], fail: ['Failing', 'bad']};
    morph(q('#d-smart'), !h ? '<p class="cap">The first check runs within half an hour of installing Stratum. Nothing here after that? Run <code>sudo stratum update</code> on the server.</p>'
      : sm.disks && sm.disks.length ? sm.disks.map(d => `<div class="li" data-key="${esc(d.device)}"><i class="led ${d.status === 'ok' ? '' : d.status === 'fail' ? 'bad' : d.status === 'warn' ? 'warn' : 'off'}"></i><div class="t"><b>${esc(d.model)}</b>
        <small>${[d.capacity ? bytes(d.capacity) + ' ' + d.type.toLowerCase().replace('ssd', 'SSD').replace('nvme', 'NVMe') : d.type, d.temp != null ? d.temp + '°C' : '', d.hours != null ? `on for ${plural(Math.round(d.hours / 24), 'day')}` : '', d.life_left != null ? d.life_left + '% life left' : ''].filter(Boolean).map(esc).join(', ')}</small>
        ${d.reasons.length ? `<small class="${d.status === 'fail' ? 'bad' : 'warn'}">${esc(d.reasons.join('. '))}</small>` : ''}</div>${pill((word[d.status] || ['No data'])[0], (word[d.status] || ['', ''])[1])}</div>`).join('')
      : `<p class="cap">${esc(sm.reason || 'No disk here reports its health.')}</p>`);
    const n = u.pending || 0;
    morph(q('#d-updates'), !h ? '<p class="cap">Not checked yet.</p>' : !u.supported ? '<p class="cap">This works on Debian and Ubuntu.</p>'
      : `<div class="b-say">${icon(u.reboot_required ? 'refresh' : n ? 'download' : 'check', n || u.reboot_required ? '' : 'ok')}<div><b>${u.reboot_required ? 'A restart is needed' : n ? `${plural(n, 'update')} ready to install` : 'Up to date'}</b>
        <p class="cap">${u.security ? `<span class="warn">${plural(u.security, 'security update')} waiting.</span> ` : ''}${u.auto ? 'Security updates install by themselves.' : '<span class="warn">Automatic security updates are off.</span>'}</p></div></div>
        ${kv([['Last installed', u.last_install ? when(u.last_install) : '–'], ['Last automatic check', u.last_auto_run ? when(u.last_auto_run) : 'Not yet']])}
        ${admin && (n || u.reboot_required || !u.auto) ? `<div class="acts b-end"><a class="btn" href="#/admin">${u.reboot_required ? 'Restart…' : n ? 'Install updates…' : 'Turn on…'}</a></div>` : ''}`);
  });
  if (!HEALTH) say();
  if (OFFLINE) say();

  // ---- movie night, what is playing, power
  const night = () => { const b = q('#d-night'); b.classList.toggle('primary', !!NIGHT.on); $('span:last-child', b).textContent = NIGHT.on ? `Movie night until ${hm(NIGHT.until)}` : 'Movie night'; b.setAttribute('aria-pressed', !!NIGHT.on); };
  night();
  q('#d-night').dataset.tip = 'Background jobs wait and only serious alerts reach your phone';
  q('#d-night').onclick = async () => {
    try { NIGHT = await post('api/movienight', {on: !NIGHT.on, hours: 4}); night(); toast(NIGHT.on ? 'Movie night is on. Only serious alerts reach your phone.' : 'Movie night is off'); } catch (e) { fail(e); }
  };
  page.every(10000, async () => {
    const d = await api('api/now'); if (!page.open) return;
    NIGHT = d.movie_night; night(); drawNow(q('#d-now'), d.now);
  });
  page.every(10000, async () => { const e = await api('api/energy'); if (page.open) morph(q('#d-energy'), energyHtml(e)); });
}

function drawNow(box, now) {
  const had = !!box.children.length;
  morph(box, now.length ? `<div class="nows">${now.map(n => {
    const m = n.meta || {}, title = m.title ? m.title + (m.episode ? ', ' + m.episode : '') : trackTitle(n.name), src = m.poster ? posterUrl(n) : n.cover ? thumbUrl(n.share, n.cover) : n.kind === 'video' && n.share ? thumbUrl(n.share, n.path) : '';
    return `<div class="now-c" data-key="${esc(n.user + n.device + n.path)}"><div class="pic ${m.poster ? 'tall' : ''}">${icon(n.kind === 'audio' ? 'audio' : 'film')}${src ? `<img data-hide src="${src}" alt="">` : ''}</div>
      <div class="grow"><p class="cap">${n.paused ? 'Paused' : n.kind === 'audio' ? 'Listening' : 'Watching'} on ${esc(n.device || 'a device')}</p><b class="cut">${esc(title)}</b><p class="cap cut">${esc(n.user || '')}</p>
      ${n.dur ? `<div class="row"><span class="cap num">${clock(n.pos)}</span><div class="meter thin grow"><i style="width:${Math.min(n.pos / n.dur * 100, 100).toFixed(1)}%"></i></div><span class="cap num">${clock(n.dur)}</span></div>` : ''}</div></div>`;
  }).join('')}</div>` : '');
  if (!had && now.length && PAGE.shown) anim(box, [{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'});
}

function energyHtml(e) {
  const cur = e.currency, day = e.prices_today, max = Math.max(...day.filter(x => x != null), .01), c = e.cheapest;
  const inCheap = h => { if (!c) return false; const d = new Date(); d.setHours(h, 30, 0, 0); const t = d.getTime() / 1000; return t >= c.start && t < c.end; };
  const spot = e.area !== 'fixed';
  return `<div class="b-two"><div><div class="big m">${Math.round(e.watts)}<small>W</small></div><p class="cap">${e.measured ? 'Right now' : 'Estimated'}</p></div>
    <div><div class="big m">${e.price_now == null ? '–' : e.price_now.toFixed(2)}<small>${/^(nok|sek|dkk)$/i.test(cur) ? 'kr' : esc(cur)}</small></div><p class="cap">Per kWh${spot ? `, ${esc(e.area)}` : ', fixed price'}</p></div></div>
   ${e.price_error ? `<p class="cap warn">${esc(e.price_error)}</p>` : ''}
   ${day.some(x => x != null) && spot || new Set(day).size > 1 ? `<div class="hours" role="img" aria-label="Price for each hour today">${day.map((p, h) => `<i class="${h === e.hour_now ? 'on' : inCheap(h) ? 'low' : h < e.hour_now ? 'past' : ''}" style="height:${p == null ? 4 : Math.max(p / max * 100, 5).toFixed(0)}%" data-tip="${pad(h)}:00–${pad((h + 1) % 24)}:00\n${p == null ? 'No price yet' : p.toFixed(2) + ' ' + esc(cur) + ' per kWh'}"></i>`).join('')}</div>
     <div class="scale-l"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>${c ? `<p class="cap b-low"><i class="dot" style="background:var(--ok)"></i>Cheapest from ${hm(c.start)} to ${hm(c.end)}</p>` : ''}` : ''}
   ${kv([['Today', `${money(e.today.cost, cur)} <span class="dim">for ${e.today.kwh.toFixed(1)} kWh</span>`], ['Yesterday', money(e.yesterday.cost, cur)],
     ['This month', money(e.month.cost, cur) + (e.month.estimate != null ? ` <span class="dim">of about ${money(e.month.estimate, cur)}</span>` : '')]])}`;
}

// ------------------------------------------------------------------- alerts
/* Each alert says what is wrong and offers the next step. New devices on the network share one card. */
const FIX = [[/^smart:/, 'disks', 'Open Disks'], [/^full:/, 'cleaner', 'Free up space'], [/^(fan|cpu|gpu)/, 'fans', 'Open Fans'], [/^blocked:/, 'security', 'Open Security'],
  [/^svc:/, 'admin/services', 'Open Settings'], [/^share:/, 'disks', 'Open Disks'], [/^(reboot|security|collector)/, 'admin/updates', 'Open Settings']];
const DEV_ICON = {phone: 'phone', tablet: 'tablet', computer: 'computer', tv: 'tv', printer: 'printer', speaker: 'speaker', console: 'console', watch: 'watch', home: 'home', router: 'router', server: 'server'};
let DEV_ALL = false;
function drawAlerts(box, H) {
  const admin = ME.user.admin, dev = H.alerts.filter(a => a.key.startsWith('device:')), rest = H.alerts.filter(a => !a.key.startsWith('device:')), hid = H.hidden || [];
  const x = k => (admin ? `<button class="ib sm x" type="button" data-dismiss="${esc(k)}" aria-label="Dismiss" data-tip="Hide until something changes">${icon('x')}</button>` : '');
  const at = (t, pre = '') => `<span class="al-t">${pre}${whenL(t, Date.now() / 1000 - t < 864e2 * 2)}</span>`, since = t => at(t, 'since ');
  const one = a => { const f = admin && FIX.find(r => r[0].test(a.key));
    return `<div class="alert ${a.severity}" data-key="${esc(a.key)}" role="${a.severity === 'crit' ? 'alert' : 'status'}"><div class="al-i">${icon(a.severity === 'info' ? 'bell' : 'alert')}</div>
      <div class="al-b"><b>${esc(a.title)}</b> ${since(a.since)}<p>${esc(a.message)}</p></div>${f ? `<div class="al-a"><a class="btn sm" href="#/${f[1]}">${f[2]}</a></div>` : ''}${x(a.key)}</div>`; };
  const names = dev.map(a => { const k = (a.device || {}).kind_name; return !k || k === 'Unknown device' ? 'one Stratum doesn’t recognise' : k.replace(/^An? /, w => w.toLowerCase()); }), kinds = [...new Set(names)];
  const some = kinds.length > 3 ? kinds.slice(0, 2).join(', ') + ` and ${names.length - 2} more` : kinds.join(', ').replace(/, ([^,]*)$/, ' and $1') + (names.length > kinds.length ? ', among others' : '');
  const row = a => { const v = a.device || {};
    return `<div class="li" data-key="${esc(a.key)}"><span class="sq">${icon(DEV_ICON[v.kind] || 'wifi')}</span><div class="t"><b>${esc(v.kind_name || 'Unknown device')}</b><small>${esc([v.name, v.ip].filter(Boolean).join(', '))}${v.first_seen ? `, first seen ${whenL(v.first_seen)}` : ''}</small></div>
      ${admin ? `<button class="sm" type="button" data-mine="${esc(v.mac || a.key.slice(7))}">It’s mine</button>${x(a.key)}` : ''}</div>`; };
  const d0 = dev[0] && (dev[0].device || {});
  const devs = !dev.length ? '' : dev.length === 1 ? `<div class="alert info" data-key="devices" role="status"><div class="al-i">${icon('wifi')}</div>
      <div class="al-b"><b>${esc(dev[0].title)}</b> ${at(d0.first_seen || dev[0].since)}<p>${d0.name || d0.ip ? `It’s called ${esc([d0.name && `“${d0.name}”`, d0.ip && `with the address ${d0.ip}`].filter(Boolean).join(', ').replace(/^with/, 'nothing, with'))}. ` : ''}${d0.again ? 'You already know a device with that name, so it’s probably the same one with a new address. If it isn’t yours,' : 'If it’s yours, nothing is wrong. If nobody at home got a new device,'} change your <span class="nowrap">Wi-Fi</span> password.</p></div>
      ${admin ? `<div class="al-a"><button class="sm" type="button" data-mine="${esc(d0.mac || dev[0].key.slice(7))}">It’s mine</button></div>${x(dev[0].key)}` : ''}</div>`
    : `<div class="alert info devs" data-key="devices" role="status"><div class="al-i">${icon('wifi')}</div><div class="al-b"><b>${NUMBER[dev.length] || dev.length} new devices joined your network</b>
      <p>${esc(cap1(some))}. If nobody at home got new devices, change your <span class="nowrap">Wi-Fi</span> password.</p>${DEV_ALL ? `<div class="list">${dev.map(row).join('')}</div>` : ''}</div>
      <div class="al-a"><button class="sm" type="button" data-all aria-expanded="${DEV_ALL}">${DEV_ALL ? 'Show less' : 'Show them'}</button>${admin ? '<button class="sm" type="button" data-mine-all>They’re all mine</button>' : ''}</div></div>`;
  morph(box, rest.map(one).join('') + devs + (hid.length ? `<p class="al-hid" data-key="hidden">${plural(hid.length, 'alert')} hidden: ${hid.map(a => `<button class="link" type="button" data-undismiss="${esc(a.key)}" data-tip="Show it again">${esc(a.title)}</button>`).join(', ')}</p>` : ''));
  box.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    try {
      if ('all' in d) { DEV_ALL = !DEV_ALL; drawAlerts(box, H); return DEV_ALL && anim($('.devs .list', box), [{height: 0, opacity: 0, marginTop: 0}, {height: $('.devs .list', box).offsetHeight + 'px', opacity: 1}], 'smooth'); }
      const gone = b.closest('.li') || b.closest('.alert');
      if (d.dismiss) { await post('api/alerts/dismiss', {key: d.dismiss}); await collapse(gone); toast('Hidden. It comes back if something changes.'); }
      else if (d.undismiss) await post('api/alerts/dismiss', {key: d.undismiss, undo: true});
      else if (d.mine) { await post('api/admin/devices', {action: 'known', mac: d.mine}); await collapse(gone); toast('Marked as yours'); }
      else if ('mineAll' in d) { await post('api/admin/devices', {action: 'all_known'}); await collapse(b.closest('.alert')); toast('Marked as yours'); }
      box._html = null; pollHealth();
    } catch (err) { fail(err); }
  };
}

document.addEventListener('DOMContentLoaded', boot);
