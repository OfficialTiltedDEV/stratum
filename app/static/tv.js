'use strict';
/* Stratum TV: the TV's own interface. A poster wall of your films, driven by the TV remote (through the
   Pi's agent on 127.0.0.1:8765) or a keyboard: arrows to move, OK/Enter to open and play, Back/Escape.
   OK on a film asks Stratum to play it on this TV; the Pi's player then covers the screen until it ends.
   After a few idle minutes it shows a screensaver with a big clock, posters and the server's stats. */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const KEY = 'stratum.tv.token';
  if (/^#tv=/.test(location.hash)) { localStorage.setItem(KEY, decodeURIComponent(location.hash.slice(4))); history.replaceState(null, '', location.pathname); }
  const token = localStorage.getItem(KEY) || '';
  const api = async (path, opts = {}) => {
    const r = await fetch(path, {method: opts.method || 'GET', cache: 'no-store',
      headers: {'X-Stratum-TV': token, 'X-Stratum-Panel': token, 'X-Stratum': '1', 'Content-Type': 'application/json'},
      body: opts.body ? JSON.stringify(opts.body) : undefined});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'error ' + r.status);
    return d;
  };
  const art = (it, poster = true) => `api/tv/art?${new URLSearchParams({share: it.share, path: it.path, poster: poster ? 1 : 0, tv: token})}`;
  const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; };
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3500); };

  if (!token) { $('#rows').innerHTML = '<div class="hint">This TV isn\'t set up. In Stratum: Administration → TV players → Add TV, then run the command on the Pi.</div>'; return; }

  // ---------------------------------------------------------------- library → rows
  let rows = [], fr = 0, fc = [], mode = 'home', dfocus = 0, detailItem = null, lastKey = Date.now();
  const build = items => {
    const out = [];
    const cont = items.filter(i => i.pos > 60 && i.dur && i.pos < i.dur - 120).sort((a, b) => b.watched_at - a.watched_at);
    if (cont.length) out.push({title: 'Continue watching', items: cont});
    const recent = [...items].sort((a, b) => b.mtime - a.mtime).slice(0, 20);
    if (recent.length > 4) out.push({title: 'Recently added', items: recent});
    const shelves = new Map(), perTop = new Map();
    for (const i of items) { const t = (i.folder || '').split('/')[0]; perTop.set(t, (perTop.get(t) || 0) + 1); }
    for (const i of items) {
      let top = (i.folder || '').split('/')[0];
      if (perTop.get(top) < 2) top = '';  // a folder with one film (Release.Name.2001.1080p…/film.mkv) isn't a shelf
      const k = /^(tv|series|serier)$/i.test(top) || i.episode ? 'TV series' : /^(movies?|films?|filmer)$/i.test(top) || !top ? 'Movies' : top;
      if (!shelves.has(k)) shelves.set(k, []);
      shelves.get(k).push(i);
    }
    [...shelves].sort((a, b) => (a[0] === 'Movies' ? -1 : b[0] === 'Movies' ? 1 : a[0].localeCompare(b[0])))
      .forEach(([t, list]) => out.push({title: t, items: list.sort((a, b) => a.title.localeCompare(b.title))}));
    return out;
  };
  const renderRows = () => {
    if (!rows.length) { $('#rows').innerHTML = '<div class="hint">No films yet. Add some to a media share in Stratum.</div>'; return; }
    $('#rows').innerHTML = `<div class="rows-inner">${rows.map((r, ri) => `<div class="row" data-r="${ri}"><h2>${esc(r.title)}<span>${r.items.length}</span></h2>
      <div class="strip">${r.items.map((it, ci) => `<div class="card" data-r="${ri}" data-c="${ci}"><div class="art"><img loading="lazy" src="${art(it)}" alt="">
        ${it.poster ? '' : `<div class="name">${esc(it.title)}</div>`}
        ${it.pos > 60 && it.dur ? `<div class="prog"><i style="width:${Math.min(it.pos / it.dur * 100, 100)}%"></i></div>` : ''}</div></div>`).join('')}</div></div>`).join('')}</div>`;
    document.querySelectorAll('.card img').forEach(img => img.addEventListener('error', () => img.remove()));
    fc = rows.map((_, i) => fc[i] || 0);
    focus();
  };
  const cur = () => rows[fr] && rows[fr].items[fc[fr]];
  const meta = it => [it.year, it.rating ? `<span class="star">★</span> ${it.rating}` : '', it.dur ? clock(it.dur) : '', it.episode].filter(Boolean).join(' · ');
  const focus = () => {
    document.querySelectorAll('.card.focus').forEach(c => c.classList.remove('focus'));
    const it = cur(); if (!it) return;
    const card = document.querySelector(`.card[data-r="${fr}"][data-c="${fc[fr]}"]`);
    if (card) {
      card.classList.add('focus');
      const strip = card.parentElement, cw = card.offsetWidth + parseFloat(getComputedStyle(strip).gap || 0);
      strip.style.transform = `translateX(${-Math.max(0, fc[fr] - 2) * cw}px)`;
      const inner = $('.rows-inner'), row = card.closest('.row');
      inner.style.transform = `translateY(${-row.offsetTop}px)`;
    }
    $('#hero').innerHTML = `<h1>${esc(it.title)}</h1><div class="meta">${meta(it)}</div>
      ${it.overview ? `<p>${esc(it.overview)}</p>` : ''}
      ${it.pos > 60 && it.dur ? `<div class="bar-prog"><i style="width:${Math.min(it.pos / it.dur * 100, 100)}%"></i></div>` : ''}
      <div class="ok"><kbd>OK</kbd> ${it.pos > 60 ? 'resume' : 'play'} · <kbd>↑↓←→</kbd> browse</div>`;
    const bd = $('#bd-img'), src = art(it);
    if (bd.dataset.src !== src) { bd.classList.remove('on'); bd.dataset.src = src; bd.onload = () => bd.classList.add('on'); bd.src = src; }
  };

  // ---------------------------------------------------------------- detail and play
  const openDetail = it => {
    detailItem = it; mode = 'detail'; dfocus = 0;
    const resume = it.pos > 60 && it.dur && it.pos < it.dur - 120;
    $('#detail').innerHTML = `<img class="poster" src="${art(it)}" alt="">
      <div><h1>${esc(it.title)}</h1><div class="meta">${meta(it)}</div>${it.overview ? `<p>${esc(it.overview)}</p>` : ''}
      <div class="btns">${resume ? `<div class="btn" data-a="resume">▶ Resume from ${clock(it.pos)}</div><div class="btn" data-a="start">↺ From the start</div>` : '<div class="btn" data-a="start">▶ Play</div>'}<div class="btn" data-a="back">Back</div></div>
      <div class="file">${esc(it.share)} / ${esc(it.path)}</div></div>`;
    $('#detail').hidden = false; drawDetail();
  };
  const drawDetail = () => document.querySelectorAll('#detail .btn').forEach((b, i) => b.classList.toggle('focus', i === dfocus));
  const closeDetail = () => { $('#detail').hidden = true; mode = 'home'; };
  const play = async (it, resume) => {
    toast(`Starting ${it.title}…`);
    try { await api('api/tv/play', {method: 'POST', body: {share: it.share, path: it.path, resume}}); closeDetail(); }
    catch (e) { toast(e.message); }
  };

  // ---------------------------------------------------------------- keys (keyboard + TV remote)
  const onKey = k => {
    lastKey = Date.now();
    if (mode === 'saver') { stopSaver(); return; }
    if (mode === 'detail') {
      const btns = [...document.querySelectorAll('#detail .btn')];
      if (k === 'left') dfocus = Math.max(0, dfocus - 1);
      else if (k === 'right') dfocus = Math.min(btns.length - 1, dfocus + 1);
      else if (k === 'back') return closeDetail();
      else if (k === 'enter') {
        const a = btns[dfocus] && btns[dfocus].dataset.a;
        if (a === 'back') return closeDetail();
        return play(detailItem, a === 'resume' ? detailItem.pos : 0);
      }
      return drawDetail();
    }
    if (!rows.length) return;
    if (k === 'up') fr = Math.max(0, fr - 1);
    else if (k === 'down') fr = Math.min(rows.length - 1, fr + 1);
    else if (k === 'left') fc[fr] = Math.max(0, fc[fr] - 1);
    else if (k === 'right') fc[fr] = Math.min(rows[fr].items.length - 1, fc[fr] + 1);
    else if (k === 'enter') return cur() && openDetail(cur());
    else if (k === 'back') { fr = 0; }
    focus();
  };
  const KEYMAP = {ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter', ' ': 'enter',
                  Escape: 'back', Backspace: 'back', BrowserBack: 'back'};
  document.addEventListener('keydown', e => { const k = KEYMAP[e.key]; if (k) { e.preventDefault(); onKey(k); } });
  // the TV's remote arrives through the Pi's agent (HDMI-CEC) on this machine
  (async () => {
    let last = -1;
    for (;;) {
      try {
        const r = await fetch('http://127.0.0.1:8765/keys?after=' + last, {cache: 'no-store'});
        const d = await r.json();
        if (last >= 0) d.keys.forEach(x => onKey(x.key));
        last = d.last;
      } catch (e) { await new Promise(r => setTimeout(r, 15000)); }
    }
  })();

  // ---------------------------------------------------------------- top bar and screensaver
  let stats = null;
  const fmtStats = (s, big) => {
    if (!s) return '';
    const parts = [];
    parts.push(`<span>CPU <b>${Math.round(s.cpu.percent)}%</b></span>`);
    const t = (s.temperatures || []).find(x => /package|tctl|tdie/i.test(x.label));
    if (t) parts.push(`<span><b>${t.celsius.toFixed(0)}°C</b></span>`);
    const g = (s.gpus || [])[0];
    if (g && g.temp != null) parts.push(`<span>GPU <b>${g.temp.toFixed(0)}°C</b></span>`);
    if (s.energy) parts.push(`<span><b>${Math.round(s.energy.watts)} W</b> · <b>${(s.energy.today.cost || 0).toFixed(2)}</b> kr today</span>`);
    const al = s.alerts || [];
    if (al.length) parts.push(`<span class="alert ${al.some(a => a.severity === 'crit') ? 'crit' : ''}">⚠ ${esc(al[0].title)}${al.length > 1 ? ' +' + (al.length - 1) : ''}</span>`);
    else if (!big) parts.push('<span>all systems normal</span>');
    const now = (s.now || []).filter(n => !/Stratum TV/.test(n.device || ''))[0];
    if (now) parts.push(`<span>▶ <b>${esc(now.name.replace(/\.[^.]+$/, ''))}</b> on ${esc((now.device || '').split(' · ')[0] || 'another device')}</span>`);
    return parts.join('');
  };
  const loadStats = async () => {
    try { stats = await api('api/panel'); $('#stats').innerHTML = fmtStats(stats); if (mode === 'saver') $('#sv-stats').innerHTML = fmtStats(stats, true); } catch (e) {}
    setTimeout(loadStats, 5000);
  };
  const tick = () => {
    const d = new Date();
    const hm = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false}), ds = d.toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'long'});
    $('#clock').textContent = hm; $('#date').textContent = ds; $('#sv-clock').textContent = hm; $('#sv-date').textContent = ds;
    if (mode !== 'saver' && Date.now() - lastKey > 4 * 60000) startSaver();
  };
  let svTimer = null, svFlip = false;
  const svNext = () => {
    const all = rows.flatMap(r => r.items).filter(i => i.poster);
    const pick = all[Math.floor(Math.random() * all.length)];
    const [a, b] = svFlip ? ['#sv-a', '#sv-b'] : ['#sv-b', '#sv-a']; svFlip = !svFlip;
    if (pick) { const img = $(a); img.onload = () => { img.classList.add('on'); $(b).classList.remove('on'); }; img.src = art(pick); }
    svTimer = setTimeout(svNext, 15000);
  };
  const startSaver = () => { mode = 'saver'; $('#saver').hidden = false; $('#sv-stats').innerHTML = fmtStats(stats, true); svNext(); };
  const stopSaver = () => { mode = 'home'; $('#saver').hidden = true; clearTimeout(svTimer); lastKey = Date.now(); };

  const loadLibrary = async () => {
    try {
      const d = await api('api/tv/library');
      const keep = cur() && (cur().share + '/' + cur().path);
      rows = build(d.items);
      if (keep) { rows.forEach((r, ri) => { const ci = r.items.findIndex(i => i.share + '/' + i.path === keep); if (ci >= 0 && ri === fr) fc[ri] = ci; }); }
      renderRows();
    } catch (e) { $('#rows').innerHTML = `<div class="hint">${esc(e.message)}</div>`; }
  };
  tick(); setInterval(tick, 1000);
  loadStats(); loadLibrary();
  setInterval(() => { if (mode === 'home' && Date.now() - lastKey > 30000) loadLibrary(); }, 60000);  // new films, progress
})();
