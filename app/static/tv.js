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

  if (!token) { $('#intro').hidden = true; $('#rows').innerHTML = '<div class="hint">This TV isn\'t set up. In Stratum: Administration → TV players → Add TV, then run the command on the Pi.</div>'; return; }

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
    setBackdrop(art(it));
  };
  // the background follows once you stop moving, so it never slows a button press down
  let bdTimer = null, bdSrc = '';
  const setBackdrop = src => {
    if (src === bdSrc) return;
    bdSrc = src; clearTimeout(bdTimer);
    bdTimer = setTimeout(() => {
      const img = new Image();
      img.onload = () => {
        if (src !== bdSrc) return;
        const c = $('#bd-img'), x = c.getContext('2d'), small = document.createElement('canvas');
        small.width = 10; small.height = 6;  // down to a few pixels and back up = a soft blur
        const h = img.width * 6 / 10;
        small.getContext('2d').drawImage(img, 0, Math.max(0, (img.height - h) / 3), img.width, Math.min(h, img.height), 0, 0, 10, 6);
        x.imageSmoothingQuality = 'high';
        x.drawImage(small, 0, 0, 10, 6, 0, 0, 64, 36);
        c.classList.add('on');
      };
      img.src = src;
    }, 250);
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

  // ---------------------------------------------------------------- tabs
  const TABS = ['films', 'overview', 'files'];
  let tab = 'films', zone = 'content';
  const drawTabs = () => {
    document.querySelectorAll('#tabs span').forEach(t => t.classList.toggle('on', t.dataset.tab === tab));
    $('#tabs').classList.toggle('focus', zone === 'tabs');
    TABS.forEach(t => { $('#' + t).hidden = t !== tab; });
    document.body.classList.toggle('no-bd', tab !== 'films');
  };
  const showTab = t => {
    tab = t; drawTabs();
    if (t === 'overview') drawOverview();
    if (t === 'files' && !fm.loaded) fmLoad('', '');
  };

  // ---------------------------------------------------------------- advanced overview
  const fmtB = b => { b = b || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } return (i ? b.toFixed(b < 10 ? 1 : 0) : b) + ' ' + u[i]; };
  const rate = b => fmtB(b) + '/s';
  const col = p => p >= 90 ? 'var(--bad)' : p >= 75 ? 'var(--warn)' : 'var(--accent)';
  const ring = (pct, color) => { const r = 42, c = 2 * Math.PI * r; return `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="9"/>
    <circle cx="50" cy="50" r="${r}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c * Math.min(pct, 100) / 100} ${c}" transform="rotate(-90 50 50)"/>
    <text x="50" y="57" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">${Math.round(pct)}%</text></svg>`; };
  const line = (series, max) => {
    const W = 600, H = 120, m = max || Math.max(1, ...series.flatMap(s => s.data));
    const path = d => d.map((v, i) => `${(i / Math.max(d.length - 1, 1) * W).toFixed(1)},${(H - v / m * (H - 8)).toFixed(1)}`).join(' ');
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${[0.25, 0.5, 0.75].map(f => `<line x1="0" x2="${W}" y1="${H * f}" y2="${H * f}" stroke="rgba(255,255,255,.06)"/>`).join('')}
      ${series.map(s => `<polyline fill="none" stroke="${s.color}" stroke-width="2.4" vector-effect="non-scaling-stroke" points="${path(s.data)}"/>`).join('')}</svg>`;
  };
  const drawOverview = () => {
    const s = stats; if (!s || tab !== 'overview') return;
    const h = s.host || {}, cpu = s.cpu || {}, mem = s.memory || {}, hist = s.history || {}, e = s.energy, g = (s.gpus || [])[0];
    const pkg = (s.temperatures || []).find(x => /package|tctl|tdie/i.test(x.label));
    const net = (s.network || []).reduce((a, n) => ({rx: a.rx + n.rx_rate, tx: a.tx + n.tx_rate}), {rx: 0, tx: 0});
    const up = h.uptime_seconds || 0, upStr = up > 86400 ? Math.floor(up / 86400) + ' d ' + Math.floor(up % 86400 / 3600) + ' h' : Math.floor(up / 3600) + ' h ' + Math.floor(up % 3600 / 60) + ' m';
    const vols = (s.shares || []).filter(x => !x.missing).map(x => ({n: x.name, p: x.percent, f: x.free, t: x.total}));
    const al = s.alerts || [];
    const prices = (e && e.prices_today) || [], pmax = Math.max(...prices.filter(x => x != null), 0.01);
    $('#ov').innerHTML = `
      <div class="card2 c3"><h3>Processor <span>${cpu.per_core ? cpu.per_core.length : ''} threads</span></h3>
        <div class="ring">${ring(cpu.percent || 0, col(cpu.percent || 0))}<div class="kv"><span>load</span><b>${(cpu.load || []).map(x => x.toFixed(2)).join(' ')}</b>
          <span>temp</span><b>${pkg ? pkg.celsius.toFixed(0) + '°C' : '—'}</b><span>power</span><b>${cpu.power_w != null ? cpu.power_w.toFixed(0) + ' W' : '—'}</b></div></div>
        <div class="cores">${(cpu.per_core || []).map(v => `<i style="height:${Math.max(v, 3)}%;background:${col(v)}"></i>`).join('')}</div></div>
      <div class="card2 c3"><h3>Memory <span>${fmtB(mem.total)}</span></h3>
        <div class="ring">${ring(mem.percent || 0, col(mem.percent || 0))}<div class="kv"><span>used</span><b>${fmtB(mem.used)}</b><span>free</span><b>${fmtB(mem.available)}</b>
          <span>swap</span><b>${mem.swap_total ? fmtB(mem.swap_used) : 'off'}</b></div></div></div>
      <div class="card2 c3"><h3>Network <span>${esc((s.network || [])[0] ? s.network[0].iface : '')}</span></h3>
        <div class="kv" style="margin-bottom:.5vw"><span style="color:var(--accent)">↓ down</span><b>${rate(net.rx)}</b><span style="color:var(--warn)">↑ up</span><b>${rate(net.tx)}</b></div>
        <div class="chart">${line([{data: hist.rx || [], color: 'var(--accent)'}, {data: hist.tx || [], color: 'var(--warn)'}])}</div></div>
      <div class="card2 c3"><h3>${g ? 'Graphics card' : 'Host'} <span>${g ? esc(g.name) : ''}</span></h3>
        ${g ? `<div class="big">${g.temp != null ? g.temp.toFixed(0) : '—'}<small>°C</small></div><div class="kv" style="margin-top:.6vw"><span>power</span><b>${g.power_estimated ? '≈' : ''}${g.power != null ? g.power.toFixed(0) : '—'} W</b>
          <span>load</span><b>${g.load != null ? g.load.toFixed(0) + '%' : '—'}</b><span>video engine</span><b>${g.encoder != null ? Math.max(g.encoder, g.decoder || 0).toFixed(0) + '%' : '—'}</b></div>`
          : `<div class="kv"><span>host</span><b>${esc(h.hostname)}</b><span>os</span><b>${esc(h.os)}</b><span>up</span><b>${upStr}</b></div>`}</div>
      <div class="card2 c8"><h3>CPU &amp; memory · last 2 minutes <span><span style="color:var(--accent)">■</span> cpu <span style="color:var(--ok)">■</span> memory</span></h3>
        <div class="chart">${line([{data: hist.cpu || [], color: 'var(--accent)'}, {data: hist.mem || [], color: 'var(--ok)'}], 100)}</div></div>
      <div class="card2 c4"><h3>Power &amp; cost <span>${e ? esc(e.currency || '') : ''}</span></h3>
        ${e ? `<div class="big">${Math.round(e.watts)}<small>W</small></div><div class="kv" style="margin-top:.5vw"><span>today</span><b>${(e.today.cost || 0).toFixed(2)} kr</b>
          <span>this month</span><b>${((e.month || {}).cost || 0).toFixed(0)} kr</b><span>price now</span><b>${e.price_now != null ? e.price_now.toFixed(2) + ' kr/kWh' : '—'}</b></div>
          <div class="prices">${prices.map((p, i) => `<i style="height:${p == null ? 5 : Math.max(p / pmax * 100, 5)}%;background:${i === e.hour_now ? 'var(--accent)' : 'var(--line)'}"></i>`).join('')}</div>` : '<div class="sub">not measured</div>'}</div>
      <div class="card2 c4"><h3>Storage <span>${vols.length} shares</span></h3><div class="bars">${vols.slice(0, 5).map(v => `<div class="b"><div><span>${esc(v.n)}</span><span>${fmtB(v.f)} free · ${Math.round(v.p)}%</span></div>
        <div class="meter"><i style="width:${v.p}%;background:${col(v.p)}"></i></div></div>`).join('')}</div></div>
      <div class="card2 c4"><h3>Disk health <span>${(s.disk_health || []).length} disks</span></h3><div class="list">${(s.disk_health || []).map(d => `<div><span>${esc(d.model)}</span>
        <b style="color:${d.status === 'ok' ? 'var(--ok)' : d.status === 'fail' ? 'var(--bad)' : 'var(--warn)'}">${d.life_left != null ? d.life_left + '%' : d.status}${d.temp != null ? ' · ' + d.temp + '°' : ''}</b></div>`).join('') || '<div class="sub">waiting for the first check</div>'}</div></div>
      <div class="card2 c4"><h3>System <span>up ${upStr}</span></h3>
        ${al.length ? al.slice(0, 3).map(a => `<div class="alertline ${a.severity === 'crit' ? 'crit' : ''}">⚠ ${esc(a.title)}</div>`).join('') : '<div class="alertline" style="color:var(--ok)">✓ all systems normal</div>'}
        <div style="margin-top:.7vw">${(s.services || []).map(v => `<span class="pill ${v.state === 'active' ? 'good' : v.state === 'failed' ? 'bad' : ''}">${esc(v.name)}</span>`).join('')}</div>
        <div class="kv" style="margin-top:.6vw">${s.devices ? `<span>devices online</span><b>${s.devices.online}</b>` : ''}${(s.fans || []).slice(0, 2).map(f => `<span>${esc(f.label)}</span><b>${f.rpm} rpm</b>`).join('')}
          ${s.updates && s.updates.pending ? `<span>updates</span><b>${s.updates.pending} waiting</b>` : ''}${(s.now || []).slice(0, 2).map(n => `<span>▶ ${esc((n.device || '').split(' · ')[0])}</span><b>${esc(n.name.replace(/\.[^.]+$/, ''))}</b>`).join('')}</div></div>`;
  };

  // ---------------------------------------------------------------- file manager (read-only)
  const fm = {share: '', path: '', entries: [], focus: 0, loaded: false};
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICON = {dir: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    video: svg('<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>'),
    audio: svg('<circle cx="7" cy="17" r="3"/><circle cx="18" cy="15" r="3"/><path d="M10 17V5l11-2v12"/>'),
    image: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
    file: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>'),
    drive: svg('<rect x="3" y="12" width="18" height="8" rx="2"/><path d="M5 12 7 4h10l2 8M7 16h.01"/>')};
  const fmLoad = async (share, path, focusName) => {
    try {
      const d = await api('api/tv/files?' + new URLSearchParams({share, path}));
      fm.share = share; fm.path = d.path || ''; fm.loaded = true;
      fm.entries = share ? d.entries : d.shares.map(x => ({name: x.name, dir: true, share: true, size: x.total - x.free, free: x.free}));
      fm.focus = Math.max(0, focusName ? fm.entries.findIndex(x => x.name === focusName) : 0);
      fmDraw();
    } catch (e) { toast(e.message); }
  };
  const fmDraw = () => {
    $('#fm-path').innerHTML = fm.share ? `shares / <b>${esc(fm.share)}</b>${fm.path ? ' / ' + esc(fm.path.split('/').join(' / ')) : ''}` : '<b>shares</b>';
    $('#fm-list').innerHTML = `<div class="fm-inner">${fm.entries.map((x, i) => `<div class="fm-row">
      <span class="ic">${x.share ? ICON.drive : ICON[x.dir ? 'dir' : x.kind] || ICON.file}</span><span class="nm">${esc(x.name)}</span>
      <span class="sz">${x.share ? fmtB(x.free) + ' free' : x.dir ? '' : fmtB(x.size)}</span><span class="dt">${x.mtime ? new Date(x.mtime * 1000).toISOString().slice(0, 10) : ''}</span></div>`).join('') || '<div class="hint">Empty folder</div>'}</div>`;
    fmMove(true);
  };
  // moving only shifts the highlight and scrolls; the list itself is not built again
  const fmMove = jump => {
    const rows = document.querySelectorAll('#fm-list .fm-row'), box = $('#fm-list'), inner = $('.fm-inner');
    rows.forEach((r, i) => r.classList.toggle('focus', i === fm.focus && tab === 'files' && zone === 'content'));
    const row = rows[fm.focus]; if (!row || !inner) return;
    const y = Math.round(Math.max(0, Math.min(row.offsetTop - (box.clientHeight - row.offsetHeight) / 2, inner.scrollHeight - box.clientHeight)));
    if (jump) inner.style.transition = 'none';
    inner.style.transform = `translateY(${-y}px)`;
    if (jump) { void inner.offsetHeight; inner.style.transition = ''; }
  };
  const viewer = {list: [], i: 0};
  const openViewer = (list, i) => {
    viewer.list = list; viewer.i = i; mode = 'viewer'; $('#viewer').hidden = false; drawViewer();
  };
  const drawViewer = () => {
    const x = viewer.list[viewer.i];
    $('#vw-img').src = 'api/tv/raw?' + new URLSearchParams({share: fm.share, path: (fm.path ? fm.path + '/' : '') + x.name, tv: token});
    $('#vw-cap').textContent = `${x.name} · ${viewer.i + 1} / ${viewer.list.length} · ← → next · back to close`;
  };
  const fmKey = k => {
    if (k === 'up') { if (fm.focus === 0) { zone = 'tabs'; drawTabs(); } else fm.focus--; }
    else if (k === 'down') fm.focus = Math.min(fm.entries.length - 1, fm.focus + 1);
    else if (k === 'back' || k === 'left') {
      if (!fm.share) { zone = 'tabs'; drawTabs(); }
      else if (!fm.path) return fmLoad('', '', fm.share);
      else { const parts = fm.path.split('/'); const name = parts.pop(); return fmLoad(fm.share, parts.join('/'), name); }
    } else if (k === 'enter' || k === 'right') {
      const x = fm.entries[fm.focus]; if (!x) return;
      if (x.share) return fmLoad(x.name, '');
      const rel = (fm.path ? fm.path + '/' : '') + x.name;
      if (x.dir) return fmLoad(fm.share, rel);
      if (k === 'right') return;
      if (x.kind === 'video' || x.kind === 'audio') return play({share: fm.share, path: rel, title: x.name}, 0);
      if (x.kind === 'image') { const pics = fm.entries.filter(e => e.kind === 'image'); return openViewer(pics, pics.indexOf(x)); }
      return toast("This kind of file can't be opened on the TV");
    }
    fmMove();
  };

  // ---------------------------------------------------------------- keys (keyboard + TV remote)
  // ---------------------------------------------------------------- intro (at start, and when the TV is switched on)
  let introTimer = null;
  const endIntro = () => {
    const el = $('#intro'); if (el.hidden || el.classList.contains('out')) return;
    clearTimeout(introTimer); el.classList.add('out');
    setTimeout(() => { el.hidden = true; el.classList.remove('out'); }, 500);
  };
  const intro = replay => {
    const el = $('#intro');
    if (replay) { if (mode === 'saver') stopSaver(); el.hidden = true; void el.offsetWidth; el.hidden = false; }
    clearTimeout(introTimer); introTimer = setTimeout(endIntro, 3600);
  };

  const onKey = k => {
    lastKey = Date.now();
    if (k === 'intro') return intro(true);
    if (!$('#intro').hidden) { endIntro(); return; }  // any button skips it
    if (mode === 'saver') { stopSaver(); return; }
    if (mode === 'viewer') {
      if (k === 'left') viewer.i = (viewer.i - 1 + viewer.list.length) % viewer.list.length;
      else if (k === 'right' || k === 'enter') viewer.i = (viewer.i + 1) % viewer.list.length;
      else if (k === 'back' || k === 'up' || k === 'down') { mode = 'home'; $('#viewer').hidden = true; return; }
      return drawViewer();
    }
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
    if (zone === 'tabs') {
      const i = TABS.indexOf(tab);
      if (k === 'left') showTab(TABS[Math.max(0, i - 1)]);
      else if (k === 'right') showTab(TABS[Math.min(TABS.length - 1, i + 1)]);
      else if (k === 'down' || k === 'enter') { zone = 'content'; drawTabs(); if (tab === 'films') focus(); if (tab === 'files') fmDraw(); }
      return;
    }
    if (tab === 'overview') { if (k === 'up' || k === 'back') { zone = 'tabs'; drawTabs(); } return; }
    if (tab === 'files') return fmKey(k);
    if (!rows.length) { if (k === 'up') { zone = 'tabs'; drawTabs(); } return; }
    if (k === 'up') { if (fr === 0) { zone = 'tabs'; drawTabs(); document.querySelectorAll('.card.focus').forEach(c => c.classList.remove('focus')); return; } fr--; }
    else if (k === 'down') fr = Math.min(rows.length - 1, fr + 1);
    else if (k === 'left') fc[fr] = Math.max(0, fc[fr] - 1);
    else if (k === 'right') fc[fr] = Math.min(rows[fr].items.length - 1, fc[fr] + 1);
    else if (k === 'enter') return cur() && openDetail(cur());
    else if (k === 'back') { zone = 'tabs'; drawTabs(); return; }
    focus();
  };
  const KEYMAP = {ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter', ' ': 'enter',
                  Escape: 'back', Backspace: 'back', BrowserBack: 'back'};
  document.addEventListener('keydown', e => { const k = KEYMAP[e.key]; if (k) { e.preventDefault(); onKey(k); } });
  // versions, and a reload once the server has been updated (never in the middle of something)
  let loadedVer = '';
  const showVersions = d => {
    if (!d.server) return;
    loadedVer = loadedVer || d.server;
    if (d.server !== loadedVer && mode !== 'detail' && mode !== 'viewer') return location.reload();
    $('#ver').textContent = `server ${d.server}` + (d.pi ? ` · Pi ${d.pi}` : '');
    $('#in-ver').textContent = `server ${d.server}` + (d.pi ? ` · Pi ${d.pi}` : '');
  };
  // the TV's remote: the Pi's agent hears it (HDMI-CEC) and passes it on through the server
  (async () => {
    let last = -1;
    for (;;) {
      try {
        const d = await api('api/tv/keys?after=' + last + '&v=' + encodeURIComponent(loadedVer));
        showVersions(d);
        if (last >= 0) d.keys.forEach(x => onKey(x.key));
        last = d.last;
      } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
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
    try { stats = await api('api/panel'); $('#stats').innerHTML = fmtStats(stats); if (mode === 'saver') drawSaver(); drawOverview(); } catch (e) {}
    setTimeout(loadStats, 5000);
  };
  const tick = () => {
    const d = new Date();
    const hm = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false}), ds = d.toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'long'});
    $('#clock').textContent = hm; $('#date').textContent = ds; $('#sv-clock').textContent = hm; $('#sv-date').textContent = ds;
    if (mode !== 'saver' && Date.now() - lastKey > 4 * 60000) startSaver();
  };
  // the screensaver's stats: one tile per thing, refreshed every 5 seconds
  const drawSaver = () => {
    const s = stats; if (!s) return;
    const tile = (h, big, unit, line, pct, color) => `<div class="sv-t"><h4>${h}</h4><b>${big}<small>${unit}</small></b><p>${line || '&nbsp;'}</p>${pct == null ? '' : `<div class="m"><i style="width:${Math.min(pct, 100)}%;background:${color || col(pct)}"></i></div>`}</div>`;
    const split = v => { const [n, u] = fmtB(v).split(' '); return [n, ' ' + u]; };
    const pkg = (s.temperatures || []).find(x => /package|tctl|tdie/i.test(x.label)), mem = s.memory || {}, e = s.energy;
    const net = (s.network || []).reduce((a, n) => ({rx: a.rx + n.rx_rate, tx: a.tx + n.tx_rate}), {rx: 0, tx: 0}), rx = split(net.rx);
    const t = [tile('Processor', Math.round(s.cpu.percent), '%', pkg ? pkg.celsius.toFixed(0) + ' °C' : 'load ' + (s.cpu.load || [0])[0].toFixed(2), s.cpu.percent),
      tile('Memory', Math.round(mem.percent || 0), '%', fmtB(mem.used) + ' of ' + fmtB(mem.total), mem.percent || 0),
      tile('Network', '↓ ' + rx[0], rx[1] + '/s', '↑ ' + rate(net.tx))];
    const g = (s.gpus || []).filter(x => x.temp != null);
    if (g.length) t.push(tile(g.length > 1 ? 'Graphics cards' : 'Graphics card', g.map(x => x.temp.toFixed(0)).join(' · '), '°C', g.map(x => (x.power_estimated ? '≈' : '') + Math.round(x.power || 0) + ' W').join(' · ')));
    if (e) t.push(tile('Power', Math.round(e.watts), 'W', (e.today.cost || 0).toFixed(2) + ' kr today'));
    const full = (s.shares || []).filter(x => !x.missing && x.total).sort((a, b) => b.percent - a.percent)[0];
    if (full) { const f = split(full.free); t.push(tile('Fullest disk', f[0], f[1] + ' free', esc(full.name), full.percent)); }
    const dh = s.disk_health || [], bad = dh.filter(d => d.status !== 'ok');
    if (dh.length) t.push(tile('Disk health', dh.length - bad.length, ' of ' + dh.length + ' ok', bad.length ? esc(bad[0].model) : 'all healthy', (dh.length - bad.length) / dh.length * 100, bad.length ? 'var(--warn)' : 'var(--ok)'));
    $('#sv-stats').innerHTML = t.join('');
    const al = s.alerts || [], n = $('#sv-note');
    n.textContent = al.length ? '⚠ ' + al[0].title + (al.length > 1 ? ` (+${al.length - 1} more)` : '') : '';
    n.className = al.some(a => a.severity === 'crit') ? 'crit' : '';
  };
  let svTimer = null;
  const svMove = () => {  // drifts a little, so nothing burns into the TV
    $('#sv-in').style.transform = `translate(${(Math.random() * 3 - 1.5).toFixed(2)}vw, ${(-Math.random() * 14).toFixed(2)}vw)`;
    svTimer = setTimeout(svMove, 30000);
  };
  const startSaver = () => { mode = 'saver'; $('#saver').hidden = false; drawSaver(); svMove(); };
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
  drawTabs(); intro();
  tick(); setInterval(tick, 1000);
  loadStats(); loadLibrary();
  setInterval(() => { if (mode === 'home' && Date.now() - lastKey > 30000) loadLibrary(); }, 60000);  // new films, progress
})();
