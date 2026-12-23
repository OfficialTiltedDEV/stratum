'use strict';
/* Stratum TV: your films, an overview of the server, and its files, made for a TV remote. The Raspberry Pi hears the remote
   and passes every press on through the server; a keyboard works too. OK on a film asks the server to play it here, and the
   Pi's player covers this page until the film ends. Uses ui.js and board.js.

   A press must be answered at once: moving never builds anything new, it only shifts what is already there. */

const html = document.documentElement, ROOT = $('#root'), KEY = 'stratum.tv.token';
if (/^#tv=/.test(location.hash)) { localStorage.setItem(KEY, decodeURIComponent(location.hash.slice(4))); history.replaceState(null, '', location.pathname); }
const token = localStorage.getItem(KEY) || '';
let mode = 'home';     // home, film, more (a window), going (a film is starting), viewer, saver
let tab = 'films', zone = 'content', lastKey = Date.now();
let DATA = null, OFF = false, HERE = false, NAME = '', VER = '', PI = '';
function boot() {}     // ui.js calls this when a sign-in has ended; a TV has none

async function call(path, body) {
  let r;
  try { r = await fetch(path, {cache: 'no-store', method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: {'X-Stratum': '1', 'X-Stratum-TV': token, 'X-Stratum-Panel': token, ...(body ? {'Content-Type': 'application/json'} : {})}}); }
  catch (e) { throw new ApiError('Can’t reach the server. Is it on?', 0); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(d.error || r.statusText, r.status);
  return d;
}
// Pictures can't send this TV's key along, so it is in their address. v: the browser keeps a picture until this changes.
const art = (x, want, v) => 'api/tv/art?' + qs({share: x.share, path: x.path, want, tv: token, v: v || x.mtime || 1});
const poster = i => ((i.meta || {}).poster ? art(i, 'poster', i.meta.poster) : art(i, 'thumb'));
const rem = () => parseFloat(getComputedStyle(html).fontSize);

// -------------------------------------------------------------------- films
/* Rows of films. The row you are in always stands at the same height; the ones above it are out of sight. The picture and
   the text on top belong to the film you are on. */
let ROWS = [], R = 0, SIG = '';
const FIT = {p: 7, w: 4}, STEP = {p: 12.1, w: 21.3};   // whole cards on the screen, and the width of one with its gap in rem
const row = () => ROWS[R], item = () => { const r = row(); return r && r.list[r.c]; };

function makeRows(items) {
  const rows = [], add = (key, title, list, o) => list.length && rows.push({key, title, list, c: 0, x: 0, ...o}), of = i => i.share + '\n' + ((i.meta || {}).title || i.folder);
  nameVideos(items);
  // what you were in the middle of; and when you finished an episode, the one after it
  const go = items.filter(half), series = new Map();
  items.forEach(i => { if (i.epn) { if (!series.has(of(i))) series.set(of(i), []); series.get(of(i)).push(i); } });
  series.forEach(l => {
    l.sort((a, b) => (a.meta.episode < b.meta.episode ? -1 : 1));
    const at = l.reduce((m, i, n) => (i.t && (m < 0 || i.t > l[m].t) ? n : m), -1), last = l[at], nx = l[at + 1];
    if (last && nx && last.dur && last.pos >= last.dur * .93 && !half(nx)) { nx.next = last.t; go.push(nx); }
  });
  add('go', 'Continue watching', go.sort((a, b) => (b.next || b.t) - (a.next || a.t)).slice(0, 12), {wide: true, go: true});
  const seen = new Set(), fresh = [...items].sort((a, b) => b.mtime - a.mtime).filter(i => { const k = i.epn ? of(i) : keyOf(i); return !seen.has(k) && seen.add(k); });
  if (items.length > 8) add('new', 'Recently added', fresh.slice(0, 14), {});
  shelves(items).forEach(s => add(s.key, s.name, s.list, {wide: s.wide, tv: s.rank === 1}));
  return rows;
}
function filmCard(i, r) {
  const m = i.meta || {}, h = half(i), left = h ? `${runtime(i.dur - i.pos)} left` : '';
  const small = r.go ? (h ? left : `Next: ${i.epn.toLowerCase()}`) : left || (r.tv ? (i.dur && i.pos >= i.dur * .93 ? 'Watched' : '') : when(i.mtime, false));
  return `<div class="t-c${r.wide ? ' w' : ''}"><div class="pic">${icon('film')}<img data-hide alt="" data-src="${esc(r.wide ? art(i, 'thumb') : poster(i))}">${!r.wide && !m.poster ? `<span class="made">${esc(i.title)}</span>` : ''}${h ? `<i class="prog"><i style="width:${(i.pos / i.dur * 100).toFixed(1)}%"></i></i>` : ''}</div>${r.wide ? `<b class="cut">${esc(r.tv ? i.epn : i.title)}</b><small class="cut">${esc(small)}</small>` : ''}</div>`;
}
function drawRows(rows) {
  const sig = JSON.stringify(rows.map(r => [r.key, r.title, r.list.map(i => [i.share, i.path, i.title, i.pos, i.dur, (i.meta || {}).poster])]));
  if (sig === SIG) return; SIG = sig;
  const was = new Map(ROWS.map(r => [r.key, r])), on = row() && row().key;
  rows.forEach(r => { const o = was.get(r.key); if (!o) return; const k = o.list[o.c] && keyOf(o.list[o.c]), n = r.list.findIndex(i => keyOf(i) === k); r.c = n >= 0 ? n : Math.min(o.c, r.list.length - 1); r.x = o.x; });
  ROWS = rows; R = Math.max(0, rows.findIndex(r => r.key === on)); DRAWN = performance.now();
  const box = $('#rows');
  box.innerHTML = rows.map(r => `<section class="t-r"><h2>${esc(r.title)}</h2><div class="t-s">${r.list.map(i => filmCard(i, r)).join('')}</div></section>`).join('');
  [...box.children].forEach((e, n) => { const r = ROWS[n]; r.el = e; r.strip = e.lastElementChild; r.cards = [...r.strip.children]; });
  measure(); place(true);
}
function measure() { ROWS.forEach(r => { r.y = r.el.offsetTop; }); }
const name = i => `<h1${i.title.length > 17 ? ' class="long"' : ''}>${esc(i.title)}</h1>`;
// Put everything where it belongs for the film you are on.
function place(jump) {
  const r = row(); if (!r) return;
  const n = r.wide ? FIT.w : FIT.p, box = $('#rows'), end = Math.max(0, r.list.length - n);
  r.x = clamp(clamp(r.x, r.c - n + 2, r.c - 1), 0, end);
  if (jump) box.classList.add('still');   // only these rows: everything else on the page may be moving
  r.strip.style.transform = `translateX(${-r.x * (r.wide ? STEP.w : STEP.p)}rem)`;
  box.style.transform = `translateY(${-r.y}px)`;
  ROWS.forEach((o, i) => { o.el.classList.toggle('past', i < R); o.el.classList.toggle('off', i > R + 2 || i < R - 1); });
  ROWS.slice(Math.max(0, R - 1), R + 3).forEach(o => { const m = o.wide ? 5 : 8; o.cards.slice(Math.max(0, o.x - 3), o.x + m + 3).forEach(c => { const g = $('img[data-src]', c); if (g) { g.src = g.dataset.src; g.removeAttribute('data-src'); } }); });
  mark(); about(r.list[r.c]);
  if (jump) { void box.offsetHeight; box.classList.remove('still'); }
}
let HIT = null;
function mark() {
  const r = row(), c = tab === 'films' && zone === 'content' && r ? r.cards[r.c] : null;
  if (HIT === c) return; if (HIT) HIT.classList.remove('on'); HIT = c; if (c) c.classList.add('on');
}
const facts = (i, more = []) => { const m = i.meta || {}; return [i.ep || (!m.year && esc(baseOf(i.folder || '') || i.share)), m.year, m.rating && `<span class="star">${m.rating.toFixed(1)}</span>`, ...more, !m.year && !i.ep && `Added ${whenL(i.mtime, false)}`].filter(Boolean).map(x => `<span>${x}</span>`).join(''); };
let ABOUT = '';
function about(i) {
  const k = i ? keyOf(i) + i.pos : ''; if (k === ABOUT) return; ABOUT = k; if (FLY) FLY();
  const box = $('#hero'), old = box.lastElementChild, el = document.createElement('div');
  while (box.children.length > 1) box.firstElementChild.remove();
  if (i) {
    el.innerHTML = `${name(i)}<div class="t-m">${facts(i, [half(i) ? '' : i.dur ? runtime(i.dur) : ''])}</div>${(i.meta || {}).overview ? `<p class="t-o">${esc(i.meta.overview)}</p>` : ''}${half(i) ? `<div class="t-left"><div class="meter"><i style="width:${(i.pos / i.dur * 100).toFixed(1)}%"></i></div><span>${runtime(i.dur - i.pos)} left</span></div>` : ''}`;
    box.append(el); anim(el, [{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'});
  }
  if (old) anim(old, [{opacity: 1}, {opacity: 0}], {duration: 110, easing: 'linear'}, {fill: 'both'}).then(() => old.remove());
  picture(i);
}
// The large picture follows when you rest on a film, so it never slows a press down.
const ART = {key: '', t: 0, img: null};
function picture(i, wait = 210) {
  const k = i ? keyOf(i) : ''; if (k === ART.key) return; ART.key = k; clearTimeout(ART.t);
  if (ART.img) { ART.img.onload = ART.img.onerror = null; ART.img.src = ''; ART.img = null; }   // stop loading the one you left
  const box = $('#art'), show = img => {
    const old = [...box.children]; if (img) { box.append(img); anim(img, [{opacity: 0}, {opacity: 1}], {duration: 620, easing: 'ease-out'}); }
    if (old.length) setTimeout(() => old.forEach(o => (img ? o.remove() : anim(o, [{opacity: 1}, {opacity: 0}], {duration: 400}, {fill: 'both'}).then(() => o.remove()))), img ? 640 : 0);
  };
  if (!i) return show(null);
  ART.t = setTimeout(() => {
    const img = ART.img = new Image(); img.alt = '';
    img.onload = async () => { try { await img.decode(); } catch (e) {} if (ART.img === img) { ART.img = null; show(img); } };
    img.onerror = () => { if (ART.img === img) { ART.img = null; show(null); } };
    img.src = art(i, 'still', i.mtime);
  }, wait);
}
async function loadFilms() {
  try {
    const d = await call('api/tv/library'); NAME = d.tv; const rows = makeRows(d.items);
    if (rows.length) return drawRows(rows);
    ROWS = []; SIG = ''; about(null); $('#rows').innerHTML = '';
    $('#hero').innerHTML = `<div><h1>${d.scanning ? 'Looking for films' : 'No films yet'}</h1><p class="t-o">${d.scanning ? 'Stratum is looking through your folders. They show up here in a moment.' : 'On your computer, open Stratum, go to Videos and press Upload. They show up here by themselves.'}</p></div>`;
    if (d.scanning) setTimeout(loadFilms, 4000);
  } catch (e) { if (!ROWS.length) { $('#hero').innerHTML = `<div><h1>No films right now</h1><p class="t-o">${esc(said(e))}</p></div>`; setTimeout(loadFilms, 6000); } }
}
function filmKey(k) {
  const r = row(); if (!r) { if (k === 'up' || k === 'back') toTabs(); return; }
  if (k === 'enter') return openFilm(item());
  if (k === 'back') return R || r.c ? (R = 0, row().c = 0, place()) : toTabs();   // first to the top, then to the tabs
  if (k === 'up') { if (!R) return toTabs(); R--; }
  else if (k === 'down') { if (R === ROWS.length - 1) return; R++; }
  else { const c = clamp(r.c + (k === 'left' ? -1 : 1), 0, r.list.length - 1); if (c === r.c) return nudge(r.cards[c], k === 'left' ? -1 : 1); r.c = c; }
  place();
}
// Nothing more on that side: a small push back, so you know the press was heard.
const nudge = (el, d, axis = 'X') => anim(el, [{translate: '0'}, {translate: axis === 'X' ? `${d * .7}rem 0` : `0 ${d * .7}rem`}, {translate: '0'}], {duration: 260, easing: 'ease-out'});

// ------------------------------------------------------------ one film
/* The same picture grows over the whole screen, the title moves with it, and the buttons come. */
let FILM = null;
function openFilm(i) {
  if (!i) return; if (FLY) FLY();
  mode = 'film'; const h = half(i), box = $('#film'), from = $('#hero h1'), a = from && from.getBoundingClientRect();
  FILM = {i, b: 0, info: null};
  box.innerHTML = `${name(i)}<div class="t-m" id="f-m">${facts(i)}</div>${(i.meta || {}).overview ? `<p class="t-o">${esc(i.meta.overview)}</p>` : ''}
    <div class="t-btns">${[h && ['resume', 'play', 'Resume', `${runtime(i.dur - i.pos)} left`], ['start', h ? 'refresh' : 'play', h ? 'Start over' : 'Play'], ['back', 'left', 'Back']].filter(Boolean).map(([k, ic, t, s]) => `<span class="t-btn" data-a="${k}">${icon(ic)}<b>${t}</b>${s ? `<small>${s}</small>` : ''}</span>`).join('')}</div><p class="t-ends" id="f-e"></p>`;
  box.hidden = false; html.classList.add('in-film'); picture(i, 0); button();
  const t = $('h1', box), b = t.getBoundingClientRect();
  if (a && a.width) anim(t, travel({transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${(a.width / b.width).toFixed(4)})`}, {transform: 'none'}, from, t), 'smooth', {duration: 720});
  [...box.children].slice(1).forEach((e, n) => anim(e, [{opacity: 0, transform: 'translateY(1.4rem)'}, {opacity: 1, transform: 'none'}], 'smooth', {delay: 140 + n * 55, duration: 620}));
  call('api/tv/info?' + qs({share: i.share, path: i.path})).then(d => {
    if (!FILM || FILM.i !== i) return; FILM.info = d; const l = [...new Set(d.subtitles.map(s => s.label.split('.')[0]))].slice(0, 3);
    const m = $('#f-m'); m.innerHTML = facts(i, [d.duration ? runtime(d.duration) : '', quality(d) && `<i class="t-q">${quality(d)}</i>`, l.length && `<i class="t-q">Subtitles</i>`]);
    ends();
  }).catch(() => {});
}
// A title's way from one place to the other. In the light looks its colour changes too, as a film's page is dark.
const travel = (a, b, from, to) => { const x = getComputedStyle(from).color, y = getComputedStyle(to).color; return x === y ? [a, b] : [{...a, color: x}, {...b, color: y}]; };
function button() { $$('.t-btn').forEach((e, n) => e.classList.toggle('on', n === FILM.b)); ends(); }
function ends() {   // "Ends at 23:41": from where the button you are on starts
  const e = $('#f-e'), on = $('.t-btn.on'), d = (FILM.info || {}).duration || FILM.i.dur; if (!e || !on) return;
  e.textContent = d && on.dataset.a !== 'back' ? `Ends at ${hm(Date.now() / 1000 + d - (on.dataset.a === 'resume' ? FILM.i.pos : 0))} if you start now` : ' ';
}
// The same way back: the title returns to its place on top of the rows.
let FLY = null;
function closeFilm() {
  if (!FILM) return; FILM = null; mode = 'home';
  const box = $('#film'), t = $('h1', box), to = $('#hero h1'), now = getComputedStyle(t).transform; html.classList.remove('in-film'); t.getAnimations().forEach(a => a.cancel());
  const a = to && to.getBoundingClientRect(), b = t.getBoundingClientRect();
  [...box.children].slice(1).forEach(e => { const o = getComputedStyle(e).opacity; anim(e, [{opacity: o}, {opacity: 0}], {duration: 110, easing: 'linear'}, {fill: 'both'}); });
  if (to) to.style.visibility = 'hidden';
  FLY = () => { FLY = null; if (to) to.style.visibility = ''; if (!FILM) { box.hidden = true; box.innerHTML = ''; } };
  const me = FLY; anim(t, a && a.width ? travel({transform: now}, {transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${(a.width / b.width).toFixed(4)})`}, t, to) : [{opacity: 1}, {opacity: 0}], 'smooth', {duration: 560, fill: 'both'}).then(() => { if (FLY === me) me(); });
}
function pageKey(k) {
  const l = $$('.t-btn');
  if (k === 'back' || k === 'up') return closeFilm();
  if (k === 'left' || k === 'right') { const b = clamp(FILM.b + (k === 'left' ? -1 : 1), 0, l.length - 1); if (b === FILM.b) return nudge(l[b], k === 'left' ? -1 : 1); FILM.b = b; return button(); }
  if (k === 'enter') { const a = l[FILM.b].dataset.a; anim(l[FILM.b], [{scale: '1'}, {scale: '.94'}, {scale: '1'}], {duration: 240, easing: 'ease-out'}); return a === 'back' ? closeFilm() : play(FILM.i, a === 'resume' ? FILM.i.pos : 0); }
}
// The Pi's player takes a moment to open. Until then: a calm dark screen that says what is going on.
async function play(i, pos) {
  const was = mode, g = $('#going'); mode = 'going';
  g.innerHTML = `<div>${SPIN}<b>Starting ${esc(i.title)}</b></div>`; g.hidden = false; anim(g, [{opacity: 0}, {opacity: 1}], {duration: 380, easing: 'ease-out'});
  const end = bad => { if (mode !== 'going') return; mode = was; anim(g, [{opacity: 1}, {opacity: 0}], {duration: 260}, {fill: 'both'}).then(() => { if (mode !== 'going') g.hidden = true; g.getAnimations().forEach(a => a.cancel()); }); if (bad) toast(bad, true); };
  try { await call('api/tv/play', {share: i.share, path: i.path, resume: pos}); } catch (e) { return end(e.status === 409 ? 'The player on the Raspberry Pi isn’t answering. Turn the Pi off and on, then try again.' : said(e)); }
  for (let n = 0; n < 26 && mode === 'going'; n++) { await sleep(700); await stats(); if (HERE) { await sleep(900); end(); if (was === 'film') closeFilm(); return; } }
  end('The film didn’t start. Try again. If it happens every time, turn the Raspberry Pi off and on.');
}

// ------------------------------------------------------------------ overview
let CPU = null, NET = null, AT = '', MORE = null;
const box = (id, title, body, right = '') => `<section class="card v-${id}" data-v="${id}"><div class="card-h"><h2>${title}</h2><div class="right cut">${right}</div></div><div class="card-b">${body}</div></section>`;
const figure = (id, unit, cap, cls = 'm') => `<div class="v-f"><div class="big ${cls}"><span id="${id}">–</span><small>${unit}</small></div><p class="cap" id="${id}-c">${cap}</p></div>`;
function buildOver() {
  $('#over').innerHTML = `<div class="v-al" id="v-al"></div><div class="v">
    ${box('cpu', 'Processor', `<div class="v-top">${figure('v-cpu', '%', '&nbsp;', '')}<div class="cores" id="v-cores"></div>${figure('v-tmp', '°C', '')}${figure('v-cw', 'W', 'Power')}</div><div class="b-live" id="v-live"></div>`, '<span class="v-k"><i class="dot" style="background:var(--s1)"></i>Processor</span><span class="v-k"><i class="dot" style="background:var(--s3)"></i>Memory</span><span id="v-min">2 minutes</span>')}
    ${box('gpu', '<span id="v-gt">Graphics</span>', '<div class="v-g" id="v-g"></div>')}
    ${box('pow', 'Power and cost', '<div class="v-p" id="v-p"></div><div class="hours" id="v-h"></div><div class="scale-l" id="v-hl"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>')}
    ${box('mem', 'Memory', `<div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42"/><circle class="on" id="v-ring" cx="50" cy="50" r="42" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/></svg><div class="big s"><span id="v-mem">0</span><small>%</small></div></div><p class="cap" id="v-mc"></p>`)}
    ${box('net', 'Network', '<div class="b-two"><div><p class="cap"><i class="dot" style="background:var(--s1)"></i>Download</p><div class="big s" id="v-rx"><span>–</span><small class="u"></small></div></div><div><p class="cap"><i class="dot" style="background:var(--s2)"></i>Upload</p><div class="big s" id="v-tx"><span>–</span><small class="u"></small></div></div></div><div class="b-live" id="v-nl"></div>', '<span id="v-ip"></span>')}
    ${box('sto', 'Storage', '<div class="pg" id="v-s"></div>', '<span class="pg-d" id="v-sd"></span>')}
    ${box('hw', 'System', '<div class="pg" id="v-hw"></div>', '<span class="pg-d" id="v-hd"></span>')}</div>`;
  CPU = live($('#v-live'), {colors: ['var(--s1)', 'var(--s3)'], max: 100}); NET = live($('#v-nl'), {colors: ['var(--s1)', 'var(--s2)'], floor: 50000}); PG.clear();
}
const gauge = (name, v) => `<div class="v-m"><span>${name}</span>${meter(v || 0, 'thin')}<b>${v == null ? '–' : Math.round(v) + '%'}</b></div>`;
function drawOver() {
  const s = DATA; if (!s || tab !== 'over') return; if (!CPU) buildOver();
  const H = s.history, seq = H.seq || Math.floor(s.time / 2), m = s.memory, T = s.temperatures, t = T.find(x => /package|pkg|tctl|tdie/i.test(x.label)) || T[0], h = s.host, e = s.energy, G = s.gpus || [];
  // what needs a look comes first, in the colour of a warning
  const al = things(s.alerts), show = al.slice(0, 2), cut = a => { const i = a.title.indexOf(': '); return i > 0 ? [a.title.slice(0, i), `${a.title.slice(i + 2)}. ${a.message || ''}`] : [a.title, a.message || '']; };
  morph($('#v-al'), show.map(a => `<div class="v-a ${a.severity}" data-key="${esc(a.key || a.title)}">${icon(a.severity === 'info' ? 'bell' : 'alert')}<div><b>${esc(cut(a)[0])}</b><p>${esc(cut(a)[1])}</p></div></div>`).join('') + (al.length > 2 ? `<div class="v-a more" data-key="more"><b>and ${al.length - 2} more</b></div>` : ''));
  $('#over').classList.toggle('al', !!show.length);
  // processor and memory
  num($('#v-cpu'), H.cpu.length > 1 ? H.cpu[H.cpu.length - 2] : s.cpu.percent); $('#v-cpu-c').textContent = `Load ${s.cpu.load.map(x => x.toFixed(1)).join('  ')}`;
  const cores = $('#v-cores'), P = s.cpu.per_core; if (cores.children.length !== P.length) cores.innerHTML = '<span><i></i></span>'.repeat(P.length); cores.hidden = P.length > 24;
  P.forEach((p, i) => { const c = cores.children[i]; c.firstChild.style.transform = `scaleY(${Math.max(p, 4) / 100})`; c.className = p >= 92 ? 'hot' : ''; });
  num($('#v-tmp'), t && t.celsius); $('#v-tmp-c').textContent = t ? tempWord(t.celsius) : ''; $('#v-tmp').closest('.v-f').className = 'v-f ' + heat(t && t.celsius); $('#v-tmp').closest('.v-f').hidden = !t;
  num($('#v-cw'), s.cpu.power_w); $('#v-cw').closest('.v-f').hidden = s.cpu.power_w == null;
  CPU.set([H.cpu, H.mem], seq);
  num($('#v-mem'), m.percent); $('#v-ring').style.strokeDashoffset = RING * (1 - m.percent / 100); $('#v-ring').setAttribute('class', 'on ' + lvl(m.percent));
  $('#v-mc').innerHTML = `${bytes(m.used)} of ${round(bytes(m.total))}`.replace(/ (\wB) of (\S+ \1)/, ' of $2') + (m.swap_total ? `<i>Swap ${bytes(m.swap_used)}</i>` : '');
  // network
  speed($('#v-rx'), s.network.reduce((a, n) => a + n.rx_rate, 0)); speed($('#v-tx'), s.network.reduce((a, n) => a + n.tx_rate, 0)); NET.set([H.rx, H.tx], seq); $('#v-ip').textContent = (h.ips || [])[0] || '';
  // graphics cards; without one, facts about this computer
  $('#v-gt').textContent = G.length > 1 ? 'Graphics cards' : G.length ? 'Graphics card' : 'This server';
  morph($('#v-g'), G.length ? G.slice(0, 2).map((g, i) => `<div class="v-gc" data-key="g${i}"><div class="v-gn"><b class="cut">${esc(shortGpu(g.name))}</b><span>${g.power != null ? Math.round(g.power) + ' W' : ''}</span></div><div class="v-gb"><div class="big s ${heat(g.temp)}">${g.temp != null ? Math.round(g.temp) : '–'}<small>°C</small></div><div>${gauge('Load', g.load)}${gauge('Video', g.encoder == null ? null : Math.max(g.encoder, g.decoder || 0))}</div></div></div>`).join('')
    : kv([['Name', esc(h.hostname)], ['Processor', esc(shortCpu(h.cpu_model))], ['System', esc(h.os.replace('GNU/Linux ', '').replace(/ \(.*/, ''))], ['On for', span(h.uptime_seconds)]]));
  $('#v-g').classList.toggle('one', G.length === 1);
  // power
  $('.v-pow').hidden = !e; $('.v-gpu').style.gridColumn = e ? '' : 'span 6';
  if (e) {
    const b = hours(e), c = kr(e.currency), d = v => v.toFixed(v < 100 ? 2 : 0);
    morph($('#v-p'), [[Math.round(e.watts), 'W', e.measured ? 'Right now' : 'About, now'], [e.today ? d(e.today.cost) : '–', c, 'Today'], [e.month ? d(e.month.cost) : '–', c, 'This month'], [e.price_now != null ? e.price_now.toFixed(2) : '–', c, 'Per kWh now']].map(([v, u, l]) => `<div class="v-f"><div class="big s">${v}<small>${u}</small></div><p class="cap">${l}</p></div>`).join(''));
    morph($('#v-h'), b); $('#v-hl').hidden = $('#v-h').hidden = !b;
  }
  // storage: a full disk first
  const vols = volumes(s).map((v, i) => [v.missing ? 0 : v.percent >= 85 ? 1 : 2, i, v]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
  pages($('#v-s'), vols.map(v => `<div class="vol" data-key="${esc(v.key)}"><div class="row between"><b class="cut">${v.names.map(esc).join(' and ')}</b>${v.missing ? '<span class="bad nowrap">Folder missing</span>' : `<span class="dim nowrap">${bytes(v.free)} free</span>`}</div>${meter(v.missing ? 0 : v.percent)}</div>`), $('#v-sd'), '<p class="cap">No disks yet</p>');
  // everything else, problems first
  const up = s.services.filter(v => v.state === 'active').length, down = s.services.filter(v => !['active', 'unknown'].includes(v.state)), u = s.updates || {}, dv = s.devices, now = (s.now || []).filter(n => !mine(n))[0];
  const fact = (k, ic, name, v, st = '') => ({st, h: `<div class="hw ${st}" data-key="x${k}">${icon(ic)}<span class="cut">${esc(name)}</span><b class="cut">${v}</b></div>`});
  const l = [now && fact('now', 'play', (now.meta || {}).title || trackTitle(now.name), esc(now.device || 'Playing')),
    s.services.length && fact('srv', 'gear', 'Services', down.length ? `${esc(down[0].name)} ${down[0].state === 'failed' ? 'has failed' : 'is stopped'}` : `${up} running`, down.length ? 'warn' : ''),
    dv && fact('dev', 'wifi', 'Devices at home', `${dv.online} online`), u.pending != null && fact('upd', 'download', 'Updates', u.reboot_required ? 'Restart needed' : u.pending ? `${u.pending} ready` : 'Up to date'), fact('up', 'power', 'On for', span(h.uptime_seconds, true)),
    ...hardware(s).filter(r => !/data-key="g\d/.test(r.h))].filter(Boolean);
  const w = {bad: 0, warn: 1}; pages($('#v-hw'), l.map((r, i) => [w[r.st] ?? 2, i, r.h]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]), $('#v-hd')); spin($('#v-hw'));
  if (MORE) { const b = $('.v-more', MORE.d); if (b) { morph(b, DETAIL[MORE.kind](s)); spin(b); } }
}
const tiles = () => $$('#over .v>.card').filter(e => !e.hidden);
function pick(id) { AT = id; $$('#over .card').forEach(e => e.classList.toggle('on', zone === 'content' && e.dataset.v === id)); }
function overKey(k) {
  const all = tiles(), me = all.find(e => e.dataset.v === AT);
  if (k === 'back') return toTabs(); if (!me) return all.length ? pick(all[0].dataset.v) : k === 'up' ? toTabs() : undefined;
  if (k === 'enter') return more(AT === 'gpu' && !(DATA.gpus || []).length ? 'cpu' : AT === 'gpu' ? 'hw' : AT, me);
  const a = me.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2], [x, y] = mid(a);
  const best = all.filter(e => e !== me).map(e => { const r = e.getBoundingClientRect(), [u, v] = mid(r); return {e, r, dx: u - x, dy: v - y}; })
    .filter(o => (k === 'left' ? o.dx < 0 && Math.abs(o.dy) < a.height / 2 : k === 'right' ? o.dx > 0 && Math.abs(o.dy) < a.height / 2 : k === 'up' ? o.dy < -a.height / 2 : o.dy > a.height / 2)).sort((p, q) => Math.abs(p.dx) + Math.abs(p.dy) - Math.abs(q.dx) - Math.abs(q.dy))[0];
  if (!best) return k === 'up' ? toTabs() : nudge(me, k === 'left' ? -1 : 1, k === 'down' ? 'Y' : 'X');
  pick(best.e.dataset.v);
}
const TITLES = {cpu: 'Processor', mem: 'Memory', net: 'Network', sto: 'Storage', hw: 'Hardware', pow: 'Power and cost'};
function more(kind, from) {
  if (MORE || !DETAIL[kind] || !DATA) return; mode = 'more';
  MORE = {kind, d: modal(`<h2>${TITLES[kind]}</h2><div class="v-more">${DETAIL[kind](DATA)}</div>`, {from, onClose: () => { MORE = null; if (mode === 'more') mode = 'home'; }})}; spin(MORE.d);
  const d = MORE.d, b = $('.dlg-in', d), f = () => d.classList.toggle('dn', b.scrollTop + b.clientHeight < b.scrollHeight - 6); b.addEventListener('scroll', f, {passive: true}); f();   // more below: the last line fades
}
function moreKey(k) {
  const b = $('.dlg-in', MORE.d);
  if (k === 'up' || k === 'down') b.scrollBy({top: (k === 'up' ? -1 : 1) * b.clientHeight * .55, behavior: calm.matches ? 'auto' : 'smooth'}); else MORE.d.done();
}

// --------------------------------------------------------------------- files
/* A long list only has the rows near you in the page. The mark glides; near the middle of the screen it stands still and the
   list moves under it. */
const FM = {share: '', path: '', list: null, i: 0, s: 0, els: new Map(), t: 0, busy: false}, SEE = 9, LINE = 4.4;
const full = e => joinPath(FM.path, e.name);
const readDir = async (share, path) => { const d = await call('api/tv/files?' + qs({share, path})); return {path: d.path || '', list: share ? d.entries : d.shares.map(x => ({name: x.name, dir: true, top: true, free: x.free, total: x.total}))}; };
const listBox = () => (FM.list.length ? '<i class="fm-on"></i><div class="fm-in"></div>' : `<div class="fm-e">${icon('folder')}<b>This folder is empty</b></div>`);
// This page is open for weeks. When you come back to a folder it is read again, so what was added since is there.
async function again() {
  const {share, path} = FM; let d; if (FM.busy) return; try { d = await readDir(share, path); } catch (e) { return; }
  if (FM.busy || FM.share !== share || FM.path !== path || JSON.stringify(d.list) === JSON.stringify(FM.list)) return;
  const on = (FM.list[FM.i] || {}).name, n = d.list.findIndex(x => x.name === on), i = clamp(n < 0 ? FM.i : n, 0, Math.max(0, d.list.length - 1));
  Object.assign(FM, {list: d.list, i, els: new Map()}); $('.fm-l').innerHTML = listBox(); rowsHere(true);
}
async function openDir(share, path, name = '', way = 1) {
  if (FM.busy) return; FM.busy = true;
  const slow = setTimeout(() => $('#files').classList.add('slow'), 350);
  try {
    Object.assign(FM, {share, ...(await readDir(share, path)), els: new Map()});
    FM.i = Math.max(0, name ? FM.list.findIndex(x => x.name === name) : 0);
    const f = $('#files'), at = [share && 'Files', ...(FM.path ? [share, ...FM.path.split('/')] : [share])].filter(Boolean), title = at.pop() || 'Files';
    f.innerHTML = `<header class="fm-h"><p class="cut">${at.map(esc).join(icon('right'))}&nbsp;</p><h1 class="cut">${esc(title)}</h1></header><div class="fm-l">${listBox()}</div><aside class="fm-p" id="fm-p"></aside>`;
    rowsHere(true);
    if (way) [$('.fm-h', f), $('.fm-l', f)].forEach(e => anim(e, [{opacity: 0, transform: `translateX(${way * 5}rem)`}, {opacity: 1, transform: 'none'}], 'smooth', {duration: 520}));
  } catch (e) { toast(said(e), true); if (!FM.list) $('#files').innerHTML = `<header class="fm-h"><p>&nbsp;</p><h1>Files</h1></header>`; }
  clearTimeout(slow); $('#files').classList.remove('slow'); FM.busy = false;
}
function rowsHere(jump) {
  if (!FM.list) return; const n = FM.list.length, inn = $('.fm-in'), on = $('.fm-on'); if (!inn) return preview();
  const s = FM.s = clamp(FM.i - 4, 0, Math.max(0, n - SEE));
  for (let i = Math.max(0, s - 10); i < Math.min(n, s + SEE + 14); i++) if (!FM.els.has(i)) {
    const x = FM.list[i], e = document.createElement('div'); e.className = 'fm-r'; e.style.top = i * LINE + 'rem';
    e.innerHTML = `${x.dir ? FOLD : x.kind === 'file' || !x.kind || x.kind === 'subtitle' ? docIcon(x.name) : `<span class="fm-k ${x.kind}">${icon(kindIcon(x.kind))}</span>`}<b class="cut">${esc(x.name)}</b><small>${x.top ? `${bytes(x.free)} free` : x.dir ? '' : bytes(x.size)}</small>${x.dir ? icon('right') : ''}`;
    FM.els.set(i, e); inn.append(e);
  }
  FM.els.forEach((e, i) => { if (i < s - 40 || i > s + SEE + 40) { e.remove(); FM.els.delete(i); } else e.classList.toggle('on', i === FM.i && zone === 'content'); });
  const box = $('.fm-l'); if (jump) box.classList.add('still');
  inn.style.transform = `translateY(${-s * LINE}rem)`; on.style.transform = `translateY(${(FM.i - s) * LINE}rem)`; on.classList.toggle('on', zone === 'content');
  if (jump) { void inn.offsetHeight; box.classList.remove('still'); }
  box.classList.toggle('up', s > 0); box.classList.toggle('dn', s + SEE < n);
  preview();
}
function preview() {
  clearTimeout(FM.t); const x = FM.list && FM.list[FM.i];
  FM.t = setTimeout(() => {
    const p = $('#fm-p'); if (!p || !x) return; const k = x.name + x.kind; if (p.dataset.k === k) return; p.dataset.k = k;
    const pic = x.kind === 'video' || x.kind === 'image', me = {share: FM.share, path: full(x), mtime: x.mtime};
    p.innerHTML = `<div>${pic ? `<div class="pic">${icon(kindIcon(x.kind))}<img data-hide alt="" src="${esc(art(me, 'thumb'))}"></div>` : `<div class="fm-b">${x.dir ? FOLD : x.kind === 'audio' ? `<span class="fm-k audio">${icon('audio')}</span>` : docIcon(x.name)}</div>`}<h2>${esc(x.name)}</h2><p class="cap">${x.top ? `${bytes(x.free)} free of ${bytes(x.total)}` : x.dir ? `Changed ${whenL(x.mtime, false)}` : `${bytes(x.size)}, from ${whenL(x.mtime, false)}`}</p><p class="fm-do">${x.dir ? 'Press OK to open' : {video: 'Press OK to play', audio: 'Press OK to play', image: 'Press OK to look at it'}[x.kind] || 'This kind of file opens on your computer or phone'}</p></div>`;
    anim(p.firstElementChild, [{opacity: 0}, {opacity: 1}], {duration: 240, easing: 'ease-out'});
  }, 200);
}
function fileKey(k) {
  const n = (FM.list || []).length, x = FM.list && FM.list[FM.i];
  if (k === 'up') { if (!FM.i) return toTabs(); FM.i--; return rowsHere(); }
  if (k === 'down') { if (FM.i >= n - 1) return x && nudge(FM.els.get(FM.i), 1, 'Y'); FM.i++; return rowsHere(); }
  if (k === 'back' || k === 'left') { if (!FM.share) return toTabs(); return FM.path ? openDir(FM.share, parentOf(FM.path), baseOf(FM.path), -1) : openDir('', '', FM.share, -1); }
  if (!x) return;
  if (x.dir) return x.top ? openDir(x.name, '') : openDir(FM.share, full(x));
  if (k === 'right') return;
  if (x.kind === 'video' || x.kind === 'audio') return play({share: FM.share, path: full(x), title: stem(x.name)}, 0);
  if (x.kind === 'image') { const l = FM.list.filter(e => e.kind === 'image'); return look(l, l.indexOf(x)); }
  nudge(FM.els.get(FM.i), 1); anim($('.fm-do'), [{opacity: 1}, {opacity: .2}, {opacity: 1}], {duration: 420, easing: 'ease-in-out'});   // the line at the right says why
}

// ------------------------------------------------------------------- pictures
const VW = {l: [], i: 0, t: 0, run: 0};
const raw = x => 'api/tv/raw?' + qs({share: FM.share, path: full(x), tv: token, v: x.mtime || 1});
function look(l, i) {
  mode = 'viewer'; Object.assign(VW, {l, i, run: 0}); const v = $('#viewer'); v.innerHTML = `<div class="vw-p"></div><div class="vw-c"><b class="cut"></b><span></span><small>OK plays them one after another</small></div>`; v.hidden = false;
  anim(v, [{opacity: 0}, {opacity: 1}], {duration: 240, easing: 'ease-out'}); see(0);
}
function see(way) {
  const x = VW.l[VW.i], box = $('.vw-p'), g = new Image(), n = VW.l.length; g.alt = ''; VW.g = g;
  $('.vw-c b').textContent = stem(x.name); $('.vw-c span').textContent = n > 1 ? `${VW.i + 1} of ${n}` : ''; hint();
  const show = async () => {
    try { await g.decode(); } catch (e) {} if (VW.g !== g || mode !== 'viewer') return;
    const old = [...box.children]; box.append(g);
    anim(g, [{opacity: 0, transform: way && !VW.run ? `translateX(${way * 4}rem)` : 'none'}, {opacity: 1, transform: 'none'}], 'smooth', {duration: VW.run ? 1200 : 460});
    if (VW.run) anim(g, [{scale: '1'}, {scale: '1.06'}], {duration: 9000, easing: 'linear'}, {fill: 'both'});
    old.forEach(o => anim(o, [{opacity: 1}, {opacity: 0}], {duration: VW.run ? 1200 : 260}, {fill: 'both'}).then(() => o.remove()));
    if (n > 1) new Image().src = raw(VW.l[(VW.i + 1) % n]);   // have the next one ready
    clearTimeout(VW.run); if (VW.run) VW.run = setTimeout(() => { VW.i = (VW.i + 1) % n; see(1); }, 7000);
  };
  g.onload = show; g.onerror = () => { if (VW.g === g) { toast('This picture can’t be shown', true); if (VW.run) show(); } }; g.src = raw(x);
}
function hint() { const c = $('.vw-c'); c.classList.add('on'); clearTimeout(VW.t); VW.t = setTimeout(() => c.classList.remove('on'), 2800); }
function lookKey(k) {
  const n = VW.l.length;
  if (k === 'left' || k === 'right') { if (n < 2) return hint(); VW.i = (VW.i + (k === 'left' ? n - 1 : 1)) % n; return see(k === 'left' ? -1 : 1); }
  if (k === 'enter') { if (n < 2) return hint(); clearTimeout(VW.run); if (VW.run) { VW.run = 0; toast('Stopped'); } else { VW.run = 1; VW.i = (VW.i + 1) % n; see(1); } return; }
  clearTimeout(VW.run); VW.run = 0; VW.g = null; mode = 'home'; const v = $('#viewer');
  const at = FM.list.indexOf(VW.l[VW.i]); if (at >= 0) { FM.i = at; rowsHere(true); }   // back to the picture you ended on
  anim(v, [{opacity: 1}, {opacity: 0}], {duration: 200}, {fill: 'both'}).then(() => { if (mode !== 'viewer') { v.hidden = true; v.innerHTML = ''; } v.getAnimations().forEach(a => a.cancel()); });
}

// ---------------------------------------------------------------- tabs and bar
const TABS = ['films', 'over', 'files'];
function drawTabs(jump) {
  const t = $('#tabs'); if (!t) return; const on = $(`[data-tab=${tab}]`, t), i = $('i', t);
  if (jump) t.classList.add('still');
  $$('span', t).forEach(s => s.classList.toggle('on', s === on)); t.classList.toggle('on', zone === 'tabs');
  i.style.transform = `translateX(${on.offsetLeft}px)`; i.style.width = on.offsetWidth + 'px';
  if (jump) { void t.offsetHeight; t.classList.remove('still'); }
}
/* From one page to the next. The page you leave goes at once, so a press is answered at once. The page that comes is first drawn
   where nobody sees it: a Raspberry Pi needs a moment for all the covers. Then it moves in, so nothing of the movement is lost. */
const PARTS = {films: ['#hero', '.t-rows'], over: ['#v-al', '.v'], files: ['.fm-h', '.fm-l', '.fm-p']};
const parts = t => PARTS[t].map(s => $(s, $('#' + t))).filter(Boolean);
const drawn = () => Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), sleep(600)]);
const away = t => {
  const e = $('#' + t); if (!e) return; e.hidden = true;
  [e, ...parts(t)].forEach(x => x.getAnimations().forEach(a => { if (!(window.CSSTransition && a instanceof CSSTransition)) a.cancel(); }));
};
let TURN = 0;
async function show(t) {
  const was = tab, way = Math.sign(TABS.indexOf(t) - TABS.indexOf(was)), me = ++TURN; if (!way) return;
  tab = t; html.dataset.tab = t; TABS.forEach(x => { if (x !== was) away(x); }); drawTabs(); mark();
  anim($('#' + was), [{opacity: 1, translate: '0 0'}, {opacity: 0, translate: `${-way * 4}rem 0`}], {duration: 150, easing: 'linear'}, {fill: 'both'}).then(() => { if (tab !== was) away(was); });
  if (t === 'films') anim($('#art'), {translate: [`${way * 4}rem 0`, '0 0']}, 'smooth', {duration: 900});   // the large picture comes along, a little slower
  await drawn(); if (me !== TURN) return;
  $('#' + t).hidden = false;
  if (t === 'films') { measure(); place(true); }
  if (t === 'over') { drawOver(); if (CPU) pick(AT || (zone === 'content' ? 'cpu' : '')); stats(); }
  if (t === 'files') { if (FM.list) { rowsHere(true); again(); } else { FM.first = FM.first || openDir('', '', '', 0); await FM.first; FM.first = null; } }
  if (me !== TURN) return;
  const run = parts(t).map((e, n) => anim(e, [{opacity: .01, translate: `${way * (6 + n * 3)}rem 0`}, {opacity: 1, translate: '0 0'}], 'smooth', {delay: n * 45, duration: 640}).animation).filter(Boolean);
  run.forEach(a => a.pause()); await drawn(); if (me === TURN) run.forEach(a => a.play());
}
function toTabs() { zone = 'tabs'; drawTabs(); mark(); if (tab === 'files') rowsHere(); if (tab === 'over') pick(AT); }
function toPage() { zone = 'content'; drawTabs(); mark(); if (tab === 'files' && FM.list) rowsHere(); if (tab === 'over' && DATA) pick(AT || 'cpu'); }
const cpuTemp = s => s.temperatures.find(x => /package|pkg|tctl|tdie/i.test(x.label)) || s.temperatures[0];
const mine = n => n.via === 'stratum tv' && (!NAME || n.device === NAME);
function drawState() {
  const s = DATA; if (!s) return; const [st, w] = verdict(s.alerts, OFF), t = cpuTemp(s);
  html.dataset.state = st;
  morph($('#state'), st === 'ok' ? [t && `${Math.round(t.celsius)}°`, s.energy && `${Math.round(s.energy.watts)} W`].filter(Boolean).map(x => `<span>${x}</span>`).join('') : `<span class="t-w ${st}">${icon('alert')}<b>${esc(w)}</b></span>`);
  if (mode === 'saver') drawSaver();
}
async function stats() {
  clearTimeout(stats.t);
  try { DATA = await call('api/panel'); OFF = false; } catch (e) { OFF = true; }
  const was = HERE; HERE = !!DATA && (DATA.now || []).some(mine);
  if (was && !HERE) { lastKey = Date.now(); loadFilms(); }   // the film is over: it shows how far you got
  if (!HERE || mode === 'going') { try { drawState(); drawOver(); } catch (e) { console.error(e); } }
  stats.t = setTimeout(stats, OFF ? 4000 : HERE ? 5000 : tab === 'over' && mode !== 'saver' ? 2000 : 5000);
}
const time = () => { const d = new Date(); return pad(d.getHours()) + pad(d.getMinutes()); };
function tick(first) {
  roll($$('#clock i'), time(), first === true); if (mode === 'saver') roll($$('#s-t i'), time());
  if (FILM && mode === 'film') ends();
  if (['home', 'film', 'more'].includes(mode) && !HERE && Date.now() - lastKey > 4 * 60000) sleepNow();
}

// -------------------------------------------------------------- screen saver
/* The time, and how the server is doing. Once a minute it fades out and comes back somewhere else, so nothing burns into the
   TV and the Pi has nothing to do in between. */
let nap = 0;
function sleepNow() {
  if (MORE) MORE.d.done(); mode = 'saver'; const v = $('#saver');
  v.innerHTML = `<div class="s-g"></div><div class="s-in"><div class="t-big" id="s-t"><i></i><i></i><b>:</b><i></i><i></i></div><p class="s-d" id="s-d"></p><div class="s-f" id="s-f"></div></div>`;
  v.hidden = false; roll($$('#s-t i'), time(), true); drawSaver(); drift(true); anim(v, [{opacity: 0}, {opacity: 1}], {duration: 1400, easing: 'ease-out'});
}
function drawSaver() {
  const s = DATA; $('#s-d').textContent = new Date().toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long'}); if (!s) return;
  const [st, w] = verdict(s.alerts, OFF), t = cpuTemp(s), e = s.energy, g = (s.gpus || []).filter(x => x.temp != null), top = volumes(s).filter(v => !v.missing).sort((a, b) => b.percent - a.percent)[0];
  $('#saver').dataset.st = st;
  morph($('#s-f'), `<p class="s-w"><i class="lamp ${st}"></i>${esc(st === 'ok' ? w : OFF ? w : things(s.alerts)[0].title)}</p><dl>${[['Processor', `${Math.round(s.cpu.percent)}%`], t && ['Temperature', `${Math.round(t.celsius)}°`], ['Memory', `${Math.round(s.memory.percent)}%`], g.length && [g.length > 1 ? 'Graphics cards' : 'Graphics card', g.map(x => Math.round(x.temp) + '°').join(' and ')], e && ['Power', `${Math.round(e.watts)} W`], e && e.today && ['Today', money(e.today.cost, e.currency)], top && [`Free on ${esc(top.names[0])}`, bytes(top.free)]].filter(Boolean).map(([k, v]) => `<div><dd>${v}</dd><dt>${k}</dt></div>`).join('')}</dl>`);
}
async function drift(first) {
  clearTimeout(nap); const a = $('.s-in'), g = $('.s-g'); if (!a || mode !== 'saver') return;
  if (!first) await Promise.all([a, g].map(e => anim(e, [{opacity: 1}, {opacity: 0}], {duration: 900, easing: 'ease-in'}, {fill: 'both'})));
  if (mode !== 'saver') return;
  a.style.transform = first ? 'none' : `translate(${(Math.random() * 14 - 4).toFixed(1)}rem,${(Math.random() * 12 - 6).toFixed(1)}rem)`; g.style.transform = `translate(${(Math.random() * 50 - 10).toFixed(1)}rem,${(Math.random() * 24 - 12).toFixed(1)}rem)`;
  [a, g].forEach(e => { e.getAnimations().forEach(x => x.cancel()); if (!first) anim(e, [{opacity: 0}, {opacity: 1}], {duration: 1400, easing: 'ease-out'}); });
  nap = setTimeout(drift, 60000);
}
function wakeUp() {
  mode = FILM ? 'film' : 'home'; clearTimeout(nap); lastKey = Date.now(); const v = $('#saver');
  anim(v, [{opacity: 1}, {opacity: 0}], {duration: 260, easing: 'ease-in'}, {fill: 'both'}).then(() => { if (mode !== 'saver') { v.hidden = true; v.innerHTML = ''; } v.getAnimations().forEach(a => a.cancel()); });
}

// --------------------------------------------------------------------- intro
/* When the TV comes on. The case of the logo pops up, its three layers drop into it one by one, the name comes out from behind
   it. Then the logo flies to its place in the corner while the films come forward. Any button skips to that last part. */
let INTRO = null;
function intro() {
  if (INTRO) return; const el = $('#intro'), L = [...'Stratum'].map(c => `<i>${c}</i>`).join('');
  if (mode === 'saver') { mode = FILM ? 'film' : 'home'; clearTimeout(nap); $('#saver').hidden = true; $('#saver').innerHTML = ''; }
  lastKey = Date.now(); el.hidden = false;
  const lay = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${p}</svg>`;
  el.innerHTML = `<div class="in-bg"></div><div class="in-g"></div><div class="in-b"><span class="appicon in-t">${lay('<path d="m3 16.5 9 4.5 9-4.5" opacity=".5"/>')}${lay('<path d="m3 12 9 4.5 9-4.5" opacity=".8"/>')}${lay('<path d="M12 3 21 7.5 12 12 3 7.5z" fill="currentColor" fill-opacity=".9"/>')}<u></u></span><span class="in-w">${L}<em><i>T</i><i>V</i></em></span></div><p class="in-v">${VER ? `Version ${esc(VER)}` : '&nbsp;'}</p>`;
  const tile = $('.in-t', el), w = $('.in-w', el), [l3, l2, l1] = $$('.in-t svg', el), g = $('.in-g', el), run = [], a = (...x) => { const p = anim(...x); if (p.animation) run.push(p.animation); return p; };
  html.classList.add('in-intro');
  const mid = w.offsetWidth / 2 + parseFloat(getComputedStyle(w).marginLeft) / 2;   // the case starts in the middle, where the name will push it from
  if (!calm.matches) {
    a(g, [{opacity: 0, transform: 'scale(.4)'}, {opacity: .9, transform: 'scale(1)'}], {duration: 1100, easing: 'cubic-bezier(.2,.7,.2,1)'}, {delay: 120, fill: 'both'});
    a(tile, [{opacity: 0, transform: `translateX(${mid}px) scale(.2)`, easing: 'ease-out', offset: 0}, {opacity: 1, offset: .16}, {opacity: 1, transform: `translateX(${mid}px)`}], 'bouncy', {delay: 160, duration: 800, fill: 'both'});
    [[l3, 560], [l2, 740], [l1, 920]].forEach(([e, d]) => a(e, [{transform: 'translateY(-140%)'}, {transform: 'none'}], 'bouncy', {delay: d, duration: 700, fill: 'both'}));
    a($('u', el), [{transform: 'translateX(-130%) skewX(-18deg)'}, {transform: 'translateX(330%) skewX(-18deg)'}], {duration: 900, easing: 'cubic-bezier(.4,0,.3,1)'}, {delay: 1240, fill: 'both'});
    a(tile, [{transform: `translateX(${mid}px)`}, {transform: 'none'}], 'smooth', {delay: 1420, duration: 900, fill: 'forwards'});
    $$('i', w).forEach((c, n) => a(c, [{opacity: 0, transform: 'translate(-1.6rem,.9rem) scale(.8)'}, {opacity: 1, transform: 'none'}], 'snappy', {delay: 1500 + n * 38, duration: 620, fill: 'both'}));
    a($('.in-v', el), [{opacity: 0}, {opacity: 1}], {duration: 600, easing: 'ease-out'}, {delay: 2150, fill: 'both'});
  }
  INTRO = {el, tile, run, t: setTimeout(outro, calm.matches ? 1400 : 3300)};
}
function outro() {
  const I = INTRO; if (!I || I.out) return; I.out = true; clearTimeout(I.t); lastKey = Date.now();
  const {el, tile, run} = I, logo = $('#logo'), T = getComputedStyle(tile).transform, seen = getComputedStyle(tile).opacity, a = tile.getBoundingClientRect(); run.forEach(x => { try { x.commitStyles(); x.cancel(); } catch (e) {} });
  html.classList.remove('in-intro'); logo.style.visibility = 'hidden'; tile.style.transform = 'none';
  const z = tile.getBoundingClientRect(), b = logo.getBoundingClientRect(), k = b.width / z.width;
  anim($('.in-bg', el), [{opacity: 1}, {opacity: 0}], {duration: 560, easing: 'ease-in-out'}, {fill: 'both'}); anim($('.in-g', el), [{opacity: getComputedStyle($('.in-g', el)).opacity}, {opacity: 0}], {duration: 420}, {fill: 'both'});
  [$('.in-w', el), $('.in-v', el)].forEach(e => anim(e, [{opacity: getComputedStyle(e).opacity}, {opacity: 0}], {duration: 200, easing: 'linear'}, {fill: 'both'}));
  anim(ROOT, [{opacity: 0, transform: 'scale(.93)'}, {opacity: 1, transform: 'none'}], 'smooth', {duration: 900, delay: 120});
  if (tab === 'films' && row() && mode === 'home') row().cards.slice(row().x, row().x + 8).forEach((c, n) => anim(c, [{opacity: 0, translate: '9rem 0'}, {opacity: 1, translate: '0 0'}], 'smooth', {delay: 240 + n * 45, duration: 760}));
  anim(tile, [{opacity: seen, transform: T === 'none' ? 'none' : T}, {opacity: 1, transform: `translate(${b.left + b.width / 2 - z.left - z.width / 2}px,${b.top + b.height / 2 - z.top - z.height / 2}px) scale(${k})`}], 'smooth', {duration: 860, fill: 'both'})
    .then(() => { logo.style.visibility = ''; el.hidden = true; el.innerHTML = ''; INTRO = null; });
}

// ------------------------------------------------------------ keys and versions
function onKey(k) {
  lastKey = Date.now();
  if (k === 'intro') return intro();
  if (INTRO && !INTRO.out) return outro();
  if (mode === 'saver') return wakeUp();
  if (mode === 'going') { if (k === 'back') { mode = FILM ? 'film' : 'home'; $('#going').hidden = true; } return; }
  if (mode === 'viewer') return lookKey(k);
  if (mode === 'more') return MORE && moreKey(k);
  if (mode === 'film') return pageKey(k);
  if (zone === 'tabs') {
    const n = TABS.indexOf(tab) + (k === 'left' ? -1 : k === 'right' ? 1 : 0);
    if (k === 'down' || k === 'enter') return toPage();
    if (TABS[n] && TABS[n] !== tab) show(TABS[n]); return;
  }
  ({films: filmKey, over: overKey, files: fileKey})[tab](k);
}
const KEYS = {ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter', ' ': 'enter', Escape: 'back', Backspace: 'back', BrowserBack: 'back'};
document.addEventListener('keydown', e => { const k = KEYS[e.key]; if (k) { e.preventDefault(); onKey(k); } });
document.addEventListener('click', e => {   // with a mouse, for trying it out on a computer
  const t = e.target.closest('[data-tab]'), c = e.target.closest('.t-c'), b = e.target.closest('.t-btn');
  if (INTRO || mode === 'saver') return onKey('enter');
  if (t) { zone = 'tabs'; show(t.dataset.tab); } else if (c) { R = ROWS.findIndex(r => r.cards.includes(c)); row().c = row().cards.indexOf(c); zone = 'content'; drawTabs(); place(); openFilm(item()); } else if (b) { FILM.b = $$('.t-btn').indexOf(b); button(); onKey('enter'); }
});
// The remote: the Pi hears it (HDMI-CEC) and passes it on through the server. The same answer tells which version runs.
async function remote() {
  let last = -1;
  for (;;) {
    try {
      const d = await call('api/tv/keys?after=' + last + '&v=' + encodeURIComponent(VER));
      if (VER && d.server && d.server !== VER && ['home', 'saver'].includes(mode)) return location.reload();   // the server was updated: this page too
      if (d.server && (d.server !== VER || d.pi !== PI)) { VER = VER || d.server; PI = d.pi; $('#ver').textContent = `${VER}${PI ? `, Pi ${PI}` : ''}`; const v = $('.in-v'); if (v) v.textContent = `Version ${VER}`; }
      const keys = last >= 0 ? d.keys : []; last = d.last;
      for (const x of keys) try { onKey(x.key); } catch (e) { console.error(e); }   // one press that goes wrong never holds up the next
    } catch (e) { if (e.status === 401) return unknown(); await sleep(3000); }
  }
}
function unknown() {
  mode = 'setup'; clearTimeout(stats.t); $('#intro').hidden = true; INTRO = null; html.classList.remove('in-intro');
  ROOT.innerHTML = `<div class="t-set"><span class="appicon">${MARK}</span><h1>Set up this TV</h1><ol><li>Open Stratum on your computer</li><li>Go to Settings, then TVs and tablets, and press Add a TV</li><li>Run the line you get there on the Raspberry Pi</li></ol></div>`;
}

$('#logo').innerHTML = MARK; html.dataset.tab = tab; tick(true); drawTabs(true);
if (window.StratumThemes) StratumThemes.onChange(() => { PG.clear(); requestAnimationFrame(() => { drawTabs(true); measure(); place(true); drawOver(); }); });
if (document.fonts) document.fonts.ready.then(() => { drawTabs(true); if (ROWS.length) { measure(); place(true); } });
addEventListener('resize', () => { PG.clear(); drawTabs(true); if (ROWS.length) { measure(); place(true); } });
if (!token) unknown();
else {
  intro(); setInterval(tick, 1000); remote(); stats(); loadFilms();
  setInterval(() => { if (mode === 'home' && !HERE && Date.now() - lastKey > 30000) loadFilms(); }, 60000);   // new films, and how far you got
}
