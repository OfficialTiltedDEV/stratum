// History page: graphs over a day, a week, a month or a year. Uses the helpers from app.js.
'use strict';

const HI_RANGES = [['day', '24 hours'], ['week', '7 days'], ['month', '30 days'], ['year', '1 year']];
const HI_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hiDay = d => `${d.getDate()} ${HI_MONTHS[d.getMonth()]}`;
const hiClock = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const hiWhen = (t, bucket) => { const d = new Date(t * 1000); return bucket >= 86400 ? `${hiDay(d)} ${d.getFullYear()}` : `${hiDay(d)} ${hiClock(d)}`; };
const hiNum = (v, unit) => v == null ? '–' : unit === 'B/s' ? rate(v) : unit === 'rpm' ? `${Math.round(v)} rpm`
  : unit === 'W' ? `${Math.round(v)} W` : unit === 'kWh' ? `${v < 1 ? v.toFixed(3) : v < 100 ? v.toFixed(1) : Math.round(v)} kWh` : `${v.toFixed(1)}${unit === '%' ? '%' : ' ' + unit}`;

// Round axis steps: 1, 2, 5 × 10ⁿ (or powers of 1024 for bytes).
function hiTicks(lo, hi, unit) {
  const k = unit === 'B/s' ? Math.pow(1024, Math.max(0, Math.floor(Math.log(Math.max(hi, 1)) / Math.log(1024)))) : 1;
  const raw = Math.max((hi - lo) / k, 1e-9) / 4, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(m => m * p).find(s => s >= raw * .999) * k, out = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; ; v += step) { out.push(+v.toPrecision(12)); if (v >= hi - step * 1e-6) break; }
  return out;
}

function hiTimeTicks(from, to, room) {
  const H = 3600, D = 86400, span = to - from, out = [];
  const step = [60, 300, 900, 1800, H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 3 * D, 7 * D, 14 * D].find(s => span / s <= room);
  const d = new Date(from * 1000);
  if (step && step < D) {
    d.setHours(0, 0, 0, 0);
    for (let t = d.getTime() / 1000; t <= to; t += step) if (t >= from) { const x = new Date(t * 1000); out.push([t, hiClock(x) === '00:00' ? hiDay(x) : hiClock(x)]); }
  } else if (step) {
    d.setHours(24, 0, 0, 0);
    for (; d.getTime() / 1000 <= to; d.setDate(d.getDate() + step / D)) out.push([d.getTime() / 1000, hiDay(d)]);
  } else {
    const every = Math.max(1, Math.ceil(span / (30.4 * D) / room));
    d.setHours(0, 0, 0, 0); d.setDate(1); d.setMonth(d.getMonth() + 1);
    for (; d.getTime() / 1000 <= to; d.setMonth(d.getMonth() + every)) out.push([d.getTime() / 1000, HI_MONTHS[d.getMonth()]]);
  }
  return out;
}

const hiAxis = (v, unit) => unit === 'B/s' ? (v ? rate(v).replace(/(\.\d*?)0+(?=\D)/, '$1').replace(/\.(?=\D)/, '') : '0') : String(+v.toFixed(4));

// One plot. `rows` = what the crosshair can stop at: [{x, html}], shared by lines and bars.
function hiDraw(box, p, data) {
  const w = box.clientWidth, h = 190, L = p.unit === 'B/s' ? 70 : 42, R = 10, T = 10, B = 24, pw = w - L - R, ph = h - T - B;
  if (pw < 60) return;
  let ticks, xs, body = '', stops;
  const bars = p.bars;
  if (bars) {
    ticks = hiTicks(0, Math.max(...bars.map(b => b.kwh || 0), .001), p.unit);
  } else {
    const all = p.series.flatMap(s => s.points), top = Math.max(...all.map(q => p.series.length === 1 ? q[3] : q[1]), 0), low = Math.min(...all.map(q => q[1]));
    ticks = p.unit === '%' ? [0, 25, 50, 75, 100] : p.unit === '°C' ? hiTicks(Math.max(0, Math.floor(low / 10) * 10), Math.max(top, low + 10), p.unit) : hiTicks(0, top || 1, p.unit);
  }
  const y0 = ticks[0], y1 = ticks[ticks.length - 1], y = v => T + ph - (Math.min(Math.max(v, y0), y1) - y0) / (y1 - y0) * ph;
  let grid = ticks.map(t => `<line class="hi-grid" x1="${L}" x2="${w - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${hiAxis(t, p.unit)}</text>`).join('');
  if (bars) {
    const slot = pw / bars.length, bw = Math.min(24, Math.max(2, slot - 2)), every = Math.ceil(bars.length / Math.max(2, Math.floor(pw / 58)));
    stops = bars.map((b, i) => ({x: L + slot * (i + .5), b}));
    const lab = k => k.length === 7 ? HI_MONTHS[+k.slice(5) - 1] : k.length === 13 ? k.slice(11) + ':00' : `${+k.slice(8)} ${HI_MONTHS[+k.slice(5, 7) - 1]}`;
    stops.forEach(({x, b}, i) => {
      if ((bars.length - 1 - i) % every === 0) grid += `<text x="${Math.min(x, w - R - 16)}" y="${h - 6}" text-anchor="middle">${lab(b.k)}</text>`;
      if (!b.kwh) return;
      const t = y(b.kwh), hh = T + ph - t, r = Math.min(4, bw / 2, hh);
      body += `<path data-i="${i}" fill="var(--s1)" d="M${x - bw / 2} ${T + ph}V${t + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${T + ph}z"/>`;
    });
  } else {
    const X = t => L + Math.min(1, Math.max(0, (t - data.from) / Math.max(1, data.to - data.from))) * pw;
    let last = -99;
    hiTimeTicks(data.from, data.to, Math.max(2, Math.floor(pw / 70))).forEach(([t, l]) => {
      const x = X(t); if (x < L + 14 || x > w - R - 16 || x - last < 46) return; last = x;
      grid += `<text x="${x}" y="${h - 6}" text-anchor="middle">${l}</text>`;
    });
    const at = new Map();
    p.series.forEach((s, k) => {
      const runs = []; let run = null, prev = 0;
      s.points.forEach(q => {  // a hole in the data (server off) stays a hole
        if (!run || q[0] - prev > data.bucket * 2.5) runs.push(run = []);
        run.push(q); prev = q[0];
        at.has(q[0]) || at.set(q[0], []); at.get(q[0])[k] = q;
      });
      runs.forEach(r => {
        const xy = r.map(q => `${X(q[0]).toFixed(1)} ${y(q[1]).toFixed(1)}`);
        if (r.length === 1) { const [cx, cy] = xy[0].split(' '); body += `<circle cx="${cx}" cy="${cy}" r="2.5" fill="var(--s${s.slot})"/>`; return; }
        if (p.series.length === 1) body += `<path fill="var(--s${s.slot})" fill-opacity=".14" d="M${r.map(q => `${X(q[0]).toFixed(1)} ${y(q[3]).toFixed(1)}`).join('L')}L${r.slice().reverse().map(q => `${X(q[0]).toFixed(1)} ${y(q[2]).toFixed(1)}`).join('L')}z"/>`;
        body += `<path class="hi-line" stroke="var(--s${s.slot})" d="M${xy.join('L')}"/>`;
      });
    });
    stops = [...at].sort((a, b) => a[0] - b[0]).map(([t, q]) => ({x: X(t), t, q}));
  }
  box.innerHTML = `<svg width="${w}" height="${h}" role="img" tabindex="0" aria-label="${esc(p.title)}. Arrow keys show the values; Show numbers gives a table.">
    ${grid}${body}<g class="hi-cur"></g></svg><div class="hi-tip" hidden></div>`;

  const svg = $('svg', box), tip = $('.hi-tip', box), cur = $('.hi-cur', box);
  let idx = -1;
  const show = i => {
    idx = i; box.classList.toggle('active', i >= 0); tip.hidden = i < 0;
    $$('path[data-i]', svg).forEach(e => e.classList.toggle('dimmed', i >= 0 && +e.dataset.i !== i));
    if (i < 0) { cur.innerHTML = ''; return; }
    const s = stops[i];
    if (bars) {
      cur.innerHTML = '';
      tip.innerHTML = `<div class="t">${hiBarName(s.b.k)}</div><div><b>${hiNum(s.b.kwh, 'kWh')}</b></div>${s.b.cost == null ? '<div>not measured</div>' : `<div><b>${s.b.cost.toFixed(2)}</b> ${esc(p.currency)}</div>`}`;
    } else {
      cur.innerHTML = `<line x1="${s.x}" x2="${s.x}" y1="${T}" y2="${T + ph}"/>` + p.series.map((r, k) => s.q[k] ? `<circle cx="${s.x}" cy="${y(s.q[k][1])}" r="4" fill="var(--s${r.slot})"/>` : '').join('');
      tip.innerHTML = `<div class="t">${hiWhen(s.t, data.bucket)}</div>` + p.series.map((r, k) => s.q[k] ? `<div><i style="background:var(--s${r.slot})"></i><b>${hiNum(s.q[k][1], p.unit)}</b> <span>${esc(r.name)}</span></div>` : '').join('') +
        (p.series.length === 1 && s.q[0] ? `<div><span>highest</span> <b>${hiNum(s.q[0][3], p.unit)}</b></div>` : '');
    }
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(w - tw, s.x + 12 + tw > w ? s.x - tw - 12 : s.x + 12)) + 'px';
  };
  const near = e => { const x = e.clientX - svg.getBoundingClientRect().left; let b = 0; stops.forEach((s, i) => { if (Math.abs(s.x - x) < Math.abs(stops[b].x - x)) b = i; }); show(stops.length ? b : -1); };
  svg.onpointermove = near; svg.onpointerdown = e => { svg.style.outline = 'none'; near(e); };
  svg.onpointerleave = e => { if (e.pointerType === 'mouse') show(-1); };
  svg.onblur = () => show(-1);
  svg.onkeydown = e => {
    svg.style.outline = '';
    if (e.key === 'Escape') return show(-1);
    const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (!d || !stops.length) return;
    e.preventDefault(); show(idx < 0 ? stops.length - 1 : Math.min(stops.length - 1, Math.max(0, idx + d)));
  };
  box.hide = () => show(-1);
}

const hiBarName = k => k.length === 7 ? `${HI_MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}` : `${+k.slice(8, 10)} ${HI_MONTHS[+k.slice(5, 7) - 1]}${k.length === 13 ? ` ${k.slice(11)}:00` : ''}`;

// How a disk is filling up: change over the period, and when it is full if it goes on like this.
function hiDiskNote(s, data) {
  const q = s.points, first = q[0], last = q[q.length - 1], days = (last[0] - first[0]) / 86400;
  if (!s.total || days < .5) return '';
  const diff = (last[1] - first[1]) / 100 * s.total;
  let note = Math.abs(diff) < 1e8 ? 'no change' : `${diff > 0 ? '+' : '−'}${bytes(Math.abs(diff))}`;
  if (days >= 6 && diff > 1e9) {
    const n = q.length, mt = q.reduce((a, p) => a + p[0], 0) / n, mv = q.reduce((a, p) => a + p[1], 0) / n;
    const slope = q.reduce((a, p) => a + (p[0] - mt) * (p[1] - mv), 0) / q.reduce((a, p) => a + (p[0] - mt) ** 2, 0) * 86400;
    const left = (100 - last[1]) / slope;
    if (slope > 0 && left < 730) note += left < 14 ? ` · full in about ${Math.max(1, Math.round(left))} days` : left < 60 ? ` · full in about ${Math.round(left / 7)} weeks` : ` · full in about ${Math.round(left / 30.4)} months`;
  }
  return note;
}

function hiLegend(p, data) {
  if (p.bars) {
    const known = p.bars.filter(b => b.kwh != null), kwh = known.reduce((a, b) => a + b.kwh, 0), cost = known.reduce((a, b) => a + b.cost, 0);
    return `<div class="hi-sum"><span><b>${hiNum(kwh, 'kWh')}</b> in total</span><span><b>${cost.toFixed(2)}</b> ${esc(p.currency)}</span></div>`;
  }
  const disk = p.id === 'disk';
  return `<table class="hi-leg"><tr><th></th><th>now</th>${disk ? '<th>change</th>' : '<th>average</th><th>highest</th>'}</tr>${p.series.map(s => {
    const q = s.points;
    return `<tr><td><i style="background:var(--s${s.slot})"></i>${esc(s.name)}</td><td>${hiNum(s.now, p.unit)}</td>${disk ? `<td class="txt">${hiDiskNote(s, data) || '–'}</td>`
      : `<td>${hiNum(q.reduce((a, v) => a + v[1], 0) / q.length, p.unit)}</td><td>${hiNum(Math.max(...q.map(v => v[3])), p.unit)}</td>`}</tr>`;
  }).join('')}</table>${p.more ? `<div class="sub" style="margin-top:6px">${p.more} more not shown</div>` : ''}`;
}

function hiTable(p, data) {
  if (p.bars) return `<div class="hi-tab"><table><tr><th>${p.per}</th><th>kWh</th><th>${esc(p.currency)}</th></tr>${p.bars.slice().reverse().map(b =>
    `<tr><td>${hiBarName(b.k)}</td><td>${b.kwh == null ? '–' : b.kwh.toFixed(3)}</td><td>${b.cost == null ? '–' : b.cost.toFixed(2)}</td></tr>`).join('')}</table></div>`;
  const at = new Map();
  p.series.forEach((s, k) => s.points.forEach(q => { at.has(q[0]) || at.set(q[0], []); at.get(q[0])[k] = q[1]; }));
  return `<div class="hi-tab"><table><tr><th>time</th>${p.series.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr>${[...at].sort((a, b) => b[0] - a[0]).map(([t, v]) =>
    `<tr><td>${hiWhen(t, data.bucket)}</td>${p.series.map((s, k) => `<td>${hiNum(v[k], p.unit)}</td>`).join('')}</tr>`).join('')}</table></div>`;
}

async function viewHistory() {
  let range = 'day', numbers = false, data = null, alive = true, timer = null, ask = 0;
  try { range = localStorage.getItem('hi-range') || 'day'; } catch (e) {}
  if (!HI_RANGES.some(r => r[0] === range)) range = 'day';
  view().innerHTML = pageHead('system / history', 'History', '<span id="hi-sub">loading…</span>') +
    `<div class="hi-bar"><div class="hi-seg" role="group" aria-label="Period">${HI_RANGES.map(([k, l]) => `<button data-r="${k}">${l}</button>`).join('')}</div>
      <button id="hi-num" aria-pressed="false">Show numbers</button></div><div class="grid" id="hi-body"></div>`;
  const body = $('#hi-body');

  const panels = () => {
    const out = data.panels.slice(), e = data.energy;
    if (e && e.bars.some(b => b.kwh != null)) {
      const i = out.findIndex(p => p.id === 'power');
      out.splice(i < 0 ? out.length : i + 1, 0, {id: 'energy', title: `Electricity per ${e.per}`, unit: 'kWh', series: [], bars: e.bars, per: e.per, currency: e.currency});
    }
    return out;
  };
  const plots = () => { if (!numbers) panels().forEach(p => { const box = $(`[data-plot="${p.id}"]`, body); if (box) hiDraw(box, p, data); }); };
  const draw = () => {
    $$('.hi-seg button').forEach(b => { b.classList.toggle('on', b.dataset.r === range); b.setAttribute('aria-pressed', b.dataset.r === range); });
    const list = panels(), young = data.since && data.to - data.since < {day: 86400, week: 604800, month: 2592000, year: 31536000}[range];
    $('#hi-sub').textContent = !data.since ? 'The first measurements arrive in a minute or two.' : young ? `Recording since ${hiWhen(data.since, 60)}. The graphs grow from there.` : 'One measurement every minute, kept for about two years.';
    body.innerHTML = list.map(p => panel(p.title, (numbers ? hiTable(p, data) : `<div class="hi-plot" data-plot="${p.id}"></div>`) + hiLegend(p, data) +
      (p.id === 'power' && !data.power_measured ? '<div class="sub" style="margin-top:8px">An estimate: this processor doesn\'t report its power use.</div>' : ''),
      {cls: 'c6', right: p.bars ? 'kWh' : p.unit === 'B/s' ? '' : p.unit})).join('') || '<div class="c12 empty">Nothing recorded yet. Come back in a minute or two.</div>';
    plots();
  };
  const load = async () => {
    clearTimeout(timer);
    const mine = ++ask; body.classList.add('busy');
    try {
      const d = await api('api/history?range=' + range);
      if (!alive || mine !== ask) return;
      data = d; draw();
    } catch (e) { if (alive && mine === ask && e.status !== 401) { if (data) toast(e.message, true); else body.innerHTML = `<div class="c12 err">${esc(e.message)}</div>`; } }
    if (!alive || mine !== ask) return;
    body.classList.remove('busy');
    timer = setTimeout(again, 60000);
  };
  // Refresh each minute, but never under your finger or while you read the numbers.
  const again = () => { if (document.hidden || numbers || $('.hi-plot.active', body)) timer = setTimeout(again, 5000); else load(); };
  $('.hi-seg').onclick = e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    range = b.dataset.r; try { localStorage.setItem('hi-range', range); } catch (x) {}
    $$('.hi-seg button').forEach(x => x.classList.toggle('on', x === b));
    load();
  };
  $('#hi-num').onclick = e => { numbers = !numbers; e.currentTarget.textContent = numbers ? 'Show graphs' : 'Show numbers'; e.currentTarget.setAttribute('aria-pressed', numbers); if (data) draw(); };
  const away = e => $$('.hi-plot.active', body).forEach(x => { if (!x.contains(e.target)) x.hide(); });
  document.addEventListener('pointerdown', away);
  let width = 0;
  const ro = new ResizeObserver(() => { if (data && body.clientWidth !== width) { width = body.clientWidth; plots(); } });
  ro.observe(body);
  cleanup = () => { alive = false; clearTimeout(timer); ro.disconnect(); document.removeEventListener('pointerdown', away); };
  await load();
}
