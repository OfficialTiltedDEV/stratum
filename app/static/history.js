'use strict';
/* History: an hour, a day, a week, a month or a year. The numbers stand above each graph and follow your finger. */

const HI_RANGES = [['hour', 'Hour'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
const HI_SPAN = {hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000};
const hiDay = d => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
const hiWhen = (t, bucket) => { const d = new Date(t * 1000), same = d.toDateString() === new Date().toDateString(); return bucket >= 86400 ? `${hiDay(d)} ${d.getFullYear()}` : same ? hm(d) : `${hiDay(d)}, ${hm(d)}`; };
const hiNum = (v, unit) => (v == null ? '–' : unit === 'B/s' ? rate(v) : unit === 'rpm' ? `${Math.round(v).toLocaleString('en').replace(',', ' ')} rpm` : unit === 'W' ? `${Math.round(v)} W`
  : unit === 'kWh' ? `${v < 1 ? v.toFixed(3) : v < 100 ? v.toFixed(1) : Math.round(v)} kWh` : unit === '°C' ? `${Math.round(v)}°` : `${v < 10 ? v.toFixed(1) : Math.round(v)}%`);
// In the table on a phone the unit stands once, above it, so there is room for the names.
const hiCell = (v, unit) => (unit === 'rpm' && phone.matches ? hiNum(v, unit).replace(' rpm', '') : hiNum(v, unit));

// Round steps for the scale: 1, 2 or 5 × 10ⁿ (for bytes: of KB, MB or GB).
function hiTicks(lo, hi, unit) {
  const k = unit === 'B/s' ? Math.pow(1024, Math.max(0, Math.floor(Math.log(Math.max(hi, 1)) / Math.log(1024)))) : 1;
  const raw = Math.max((hi - lo) / k, 1e-9) / 3.4, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(m => m * p).find(s => s >= raw * .999) * k, out = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; ; v += step) { out.push(+v.toPrecision(12)); if (v >= hi - step * 1e-6) break; }
  return out;
}
function hiTimes(from, to, room) {
  const H = 3600, D = 86400, span_ = to - from, out = [], step = [60, 300, 600, 900, 1800, H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 3 * D, 7 * D, 14 * D].find(s => span_ / s <= room), d = new Date(from * 1000);
  if (step && step < D) { d.setHours(0, 0, 0, 0); for (let t = d.getTime() / 1000; t <= to; t += step) if (t >= from) { const x = new Date(t * 1000); out.push([t, hm(x) === '00:00' ? hiDay(x) : hm(x)]); } }
  else if (step) { d.setHours(24, 0, 0, 0); for (; d.getTime() / 1000 <= to; d.setDate(d.getDate() + step / D)) out.push([d.getTime() / 1000, hiDay(d)]); }
  else { const every = Math.max(1, Math.ceil(span_ / (30.4 * D) / room)); d.setHours(0, 0, 0, 0); d.setDate(1); d.setMonth(d.getMonth() + 1); for (; d.getTime() / 1000 <= to; d.setMonth(d.getMonth() + every)) out.push([d.getTime() / 1000, MONTHS[d.getMonth()]]); }
  return out;
}
const hiAxis = (v, unit) => (unit === 'B/s' ? (v ? rate(v).replace(/(\.\d*?)0+(?=\D)/, '$1').replace(/\.(?=\D)/, '') : '0') : unit === '%' ? v + '%' : unit === '°C' ? +v.toFixed(2) + '°' : String(+v.toFixed(4)));
const hiBar = k => (k.length === 7 ? `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}` : `${+k.slice(8, 10)} ${MONTHS[+k.slice(5, 7) - 1]}${k.length === 13 ? `, ${k.slice(11)}:00` : ''}`);
// A soft line through the points that never goes past what was measured.
function hiLine(p) {
  const f = v => v.toFixed(1), n = p.length; if (n < 3 || n > 130) return 'M' + p.map(q => `${f(q[0])} ${f(q[1])}`).join('L');
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1)), m = p.map((_, i) => (!i ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i])));
  return `M${f(p[0][0])} ${f(p[0][1])}` + p.slice(1).map((q, i) => { const h = (q[0] - p[i][0]) / 3; return `C${f(p[i][0] + h)} ${f(p[i][1] + m[i] * h)} ${f(q[0] - h)} ${f(q[1] - m[i + 1] * h)} ${f(q[0])} ${f(q[1])}`; }).join('');
}

/* One graph. p: {title, unit, series: [{name, slot, points: [[time, average, lowest, highest]]}]} or {bars: [{k, kwh, cost}]}.
   at(stop or null) is told where the finger is: {t, q: [a point per series]} or {b: bar}. */
let HI_ID = 0;
function hiPlot(box, p, data, {at = () => {}, reveal = false} = {}) {
  const w = box.clientWidth, h = box.clientHeight || 200, R = p.unit === 'B/s' ? 66 : 42, L = 2, T = 8, B = 25, pw = w - L - R, ph = h - T - B, id = 'hi' + (++HI_ID), bars = p.bars; if (pw < 60) return;
  const one = !bars && p.series.length === 1, all = bars ? [] : p.series.flatMap(s => s.points), top = Math.max(0, ...all.map(q => (one ? q[3] : q[1]))), low = Math.min(...all.map(q => q[1]));
  const ticks = bars ? hiTicks(0, Math.max(.001, ...bars.map(b => b.kwh || 0)), p.unit) : p.unit === '%' ? [0, 50, 100] : p.unit === '°C' ? hiTicks(Math.max(0, Math.floor(low / 10) * 10), Math.max(top, low + 10), p.unit) : hiTicks(0, top || 1, p.unit);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1], Y = v => T + ph - (clamp(v, y0, y1) - y0) / (y1 - y0) * ph, X = t => L + clamp((t - data.from) / Math.max(1, data.to - data.from), 0, 1) * pw;
  let grid = ticks.map(t => `<path class="hi-g" d="M${L} ${Y(t).toFixed(1)}H${w - R}"/><text x="${w - R + 9}" y="${(Y(t) + 4).toFixed(1)}">${hiAxis(t, p.unit)}</text>`).join(''), body = '', stops = [];
  if (bars) {
    const slot = pw / bars.length, bw = clamp(slot * .68, 2, 30), every = Math.ceil(bars.length / Math.max(2, Math.floor(pw / 60))), lab = k => (k.length === 7 ? MONTHS[+k.slice(5) - 1] : k.length === 13 ? k.slice(11) + ':00' : `${+k.slice(8)} ${MONTHS[+k.slice(5, 7) - 1]}`);
    bars.forEach((b, i) => {
      const x = L + slot * (i + .5); stops.push({x, b}); if ((bars.length - 1 - i) % every === 0) grid += `<text x="${clamp(x, 18, w - R - 18).toFixed(1)}" y="${h - 5}" text-anchor="middle">${lab(b.k)}</text>`;
      if (!b.kwh) return; const t = Y(b.kwh), hh = T + ph - t, r = Math.min(5, bw / 2, hh);
      body += `<path class="hi-b" data-i="${i}" style="--i:${i}" d="M${(x - bw / 2).toFixed(1)} ${T + ph}v${(r - hh).toFixed(1)}q0 ${-r} ${r} ${-r}h${(bw - 2 * r).toFixed(1)}q${r} 0 ${r} ${r}v${(hh - r).toFixed(1)}z"/>`;
    });
  } else {
    let last = -99; hiTimes(data.from, data.to, Math.max(2, Math.floor(pw / 74))).forEach(([t, l]) => { const x = X(t); if (x < L + 16 || x > w - R - 14 || x - last < 48) return; last = x; grid += `<path class="hi-g v" d="M${x.toFixed(1)} ${T}V${T + ph}"/><text x="${x.toFixed(1)}" y="${h - 5}" text-anchor="middle">${l}</text>`; });
    const by = new Map();
    p.series.forEach((s, k) => {
      const runs = []; let run = null, prev = 0;
      s.points.forEach(q => { if (!run || q[0] - prev > data.bucket * 2.5) runs.push(run = []); run.push(q); prev = q[0]; by.has(q[0]) || by.set(q[0], []); by.get(q[0])[k] = q; });  // the server was off: a hole stays a hole
      runs.forEach(r => {
        const c = `var(--s${s.slot})`, xy = r.map(q => [X(q[0]), Y(q[1])]); if (r.length === 1) { body += `<circle cx="${xy[0][0].toFixed(1)}" cy="${xy[0][1].toFixed(1)}" r="2.6" fill="${c}"/>`; return; }
        const path = hiLine(xy), a = xy[0][0].toFixed(1), z = xy[xy.length - 1][0].toFixed(1);
        if (one) body += `<path d="${path}L${z} ${T + ph}L${a} ${T + ph}z" fill="url(#${id})"/><path fill="${c}" fill-opacity=".17" d="M${r.map(q => `${X(q[0]).toFixed(1)} ${Y(q[3]).toFixed(1)}`).join('L')}L${r.slice().reverse().map(q => `${X(q[0]).toFixed(1)} ${Y(q[2]).toFixed(1)}`).join('L')}z"/>`;
        body += `<path class="hi-l" style="stroke:${c}" d="${path}"/>`;
      });
    });
    stops = [...by].sort((a, b) => a[0] - b[0]).map(([t, q]) => ({x: X(t), t, q}));
  }
  const was = box.dataset.at, g = one ? `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--s${p.series[0].slot});stop-opacity:.3"/><stop offset="1" style="stop-color:var(--s${p.series[0].slot});stop-opacity:0"/></linearGradient>` : '';
  box.innerHTML = `<svg width="${w}" height="${h}" role="img" tabindex="0" aria-label="${esc(p.title)}. Use the arrow keys to read the values, or press “Show numbers” for a table."><defs>${g}</defs>${grid}<g class="hi-d">${body}</g><g class="hi-c" hidden><path d="M0 ${T}V${T + ph}"/>${bars ? '' : p.series.map(s => `<circle r="5" style="fill:var(--s${s.slot})"/>`).join('')}</g></svg>`;
  const svg = $('svg', box), cur = $('.hi-c', box), dots = $$('circle', cur); let idx = -1;
  if (reveal && !calm.matches) {
    if (bars) $$('.hi-b', box).forEach((b, i) => { b.style.transformOrigin = `0 ${T + ph}px`; anim(b, [{transform: 'scaleY(0)'}, {transform: 'none'}], 'smooth', {delay: i * 14, fill: 'backwards'}); });
    else anim($('.hi-d', box), [{clipPath: `inset(-20px 100% -20px 0)`}, {clipPath: 'inset(-20px 0 -20px 0)'}], {duration: 900, easing: 'cubic-bezier(.45,0,.15,1)'});
  }
  const show = i => {
    if (i === idx) return; idx = i; const s = stops[i]; box.classList.toggle('on', !!s); if (bars) $$('.hi-b', svg).forEach(e => e.classList.toggle('dim', !!s && +e.dataset.i !== i));
    if (s) { box.dataset.at = i; cur.removeAttribute('hidden'); cur.setAttribute('transform', `translate(${s.x.toFixed(1)} 0)`); dots.forEach((d, k) => { const q = s.q[k]; d.style.display = q ? '' : 'none'; if (q) d.setAttribute('cy', Y(q[1]).toFixed(1)); }); } else { delete box.dataset.at; cur.setAttribute('hidden', ''); }
    at(s || null);
  };
  const near = e => { const x = e.clientX - svg.getBoundingClientRect().left; let b = 0; stops.forEach((s, i) => { if (Math.abs(s.x - x) < Math.abs(stops[b].x - x)) b = i; }); show(stops.length ? b : -1); };
  let rest = 0; svg.onpointermove = e => { clearTimeout(rest); near(e); }; svg.onpointerdown = e => { svg.classList.add('ptr'); svg.onpointermove(e); };
  svg.onpointerleave = svg.onpointercancel = svg.onpointerup = e => {  // lift your finger, and the numbers stay long enough to read them
    clearTimeout(rest); if (e.pointerType === 'mouse') { if (e.type !== 'pointerup') show(-1); } else if (e.type === 'pointercancel') show(-1); else rest = setTimeout(show, 3500, -1);
  };
  svg.onblur = () => { clearTimeout(rest); show(-1); };
  svg.onkeydown = e => { svg.classList.remove('ptr'); if (e.key === 'Escape') return show(-1); const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (!d || !stops.length) return; e.preventDefault(); show(idx < 0 ? stops.length - 1 : clamp(idx + d, 0, stops.length - 1)); };
  if (was != null && stops[was]) show(+was);
}

// How a disk is filling up: the change over the period, and when it is full if it goes on like this.
function hiDisk(s) {
  const q = s.points, first = q[0], last = q[q.length - 1], days = (last[0] - first[0]) / 86400; if (!s.total || days < .5) return '–';
  const diff = (last[1] - first[1]) / 100 * s.total, note = Math.abs(diff) < 1e8 ? 'No change' : `${bytes(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}`;
  if (days >= 6 && diff > 1e9) {
    const n = q.length, mt = q.reduce((a, p) => a + p[0], 0) / n, mv = q.reduce((a, p) => a + p[1], 0) / n, slope = q.reduce((a, p) => a + (p[0] - mt) * (p[1] - mv), 0) / q.reduce((a, p) => a + (p[0] - mt) ** 2, 0) * 86400, left = (100 - last[1]) / slope;
    if (slope > 0 && left < 730) return `${note}<small>Full in about ${left < 14 ? plural(Math.max(1, Math.round(left)), 'day') : left < 60 ? plural(Math.round(left / 7), 'week') : plural(Math.round(left / 30.4), 'month')}</small>`;
  }
  return note;
}

function viewHistory(_, page) {
  let range = store.get('hi-range', 'day'), numbers = false, D = null, asked = 0, t = 0; if (!HI_SPAN[range]) range = 'day';
  page.title('History'); page.draw(head('History', '<span id="hi-s">Reading the measurements…</span>', `<button type="button" id="hi-n" aria-pressed="false">${icon('rows')}<span>Show numbers</span></button>`, 'one') + `<div class="hi-top">${seg('range', HI_RANGES, range, 'Period')}</div><div class="grid" id="hi-b">${'<div class="bone c c6"></div>'.repeat(6)}</div>`);
  const body = page.$('#hi-b');
  const panels = () => { const out = D.panels.slice(), e = D.energy; if (e && e.bars.some(b => b.kwh != null)) { const i = out.findIndex(p => p.id === 'power'); out.splice(i < 0 ? out.length : i + 1, 0, {id: 'energy', title: 'Electricity', unit: 'kWh', series: [], ...e}); } return out; };
  const now = s => { const q = s.points[s.points.length - 1]; return s.now != null ? s.now : D.to - q[0] < D.bucket * 2.5 ? q[1] : null; };
  const cost = (v, c) => money(v, c), total = p => { const l = p.bars.filter(b => b.kwh != null); return [l.reduce((a, b) => a + b.kwh, 0), l.reduce((a, b) => a + (b.cost || 0), 0)]; };
  const readout = p => {
    if (p.bars) { const [k, c] = total(p); return `<div class="hi-e"><b class="num" data-k>${hiNum(k, 'kWh')}</b><b class="num" data-m>${cost(c, p.currency)}</b><span class="cap" data-at>In all, per ${p.per}</span></div>`; }
    const disk = p.id === 'disk';
    return `<table class="hi-t"><thead><tr><th><span class="sr">What</span></th><th data-at>Now</th>${disk ? '<th>In this time</th>' : '<th>Average</th><th>Highest</th>'}</tr></thead><tbody>${p.series.map((s, k) => `<tr><td><i style="background:var(--s${s.slot})"></i>${esc(shortGpu(s.name))}</td><td data-v="${k}">${hiCell(now(s), p.unit)}</td>${disk ? `<td>${hiDisk(s)}</td>` : `<td>${hiCell(s.points.reduce((a, v) => a + v[1], 0) / s.points.length, p.unit)}</td><td>${hiCell(Math.max(...s.points.map(v => v[3])), p.unit)}</td>`}</tr>`).join('')}</tbody></table>${p.more ? `<p class="cap">${p.more} more not shown.</p>` : ''}`;
  };
  const list = p => {
    if (p.bars) return table([cap1(p.per), 'Used', 'Cost'], p.bars.slice().reverse().map(b => [hiBar(b.k), hiNum(b.kwh, 'kWh'), b.cost == null ? '–' : cost(b.cost, p.currency)]));
    const at = new Map(); p.series.forEach((s, k) => s.points.forEach(q => { at.has(q[0]) || at.set(q[0], []); at.get(q[0])[k] = q[1]; }));
    return table(['Time', ...p.series.map(s => esc(shortGpu(s.name)))], [...at].sort((a, b) => b[0] - a[0]).map(([k, v]) => [hiWhen(k, D.bucket), ...p.series.map((_, i) => hiNum(v[i], p.unit))]));
  };
  const plots = reveal => panels().forEach(p => {
    const box = page.$(`[data-plot="${p.id}"]`); if (!box) return; const c = box.closest('.card'), say = (s, v) => { const e = $(s, c); if (e && e.textContent !== v) e.textContent = v; };
    hiPlot(box, p, D, {reveal, at: s => {
      if (p.bars) { const [k, m] = total(p); say('[data-k]', hiNum(s ? s.b.kwh : k, 'kWh')); say('[data-m]', s && s.b.cost == null ? '–' : cost(s ? s.b.cost : m, p.currency)); return say('[data-at]', s ? hiBar(s.b.k) : `In all, per ${p.per}`); }
      say('[data-at]', s ? hiWhen(s.t, D.bucket) : 'Now'); p.series.forEach((r, k) => say(`[data-v="${k}"]`, hiCell(s ? (s.q[k] || [])[1] : now(r), p.unit)));
    }});
  });
  const draw = reveal => {
    const l = panels(), young = D.since && D.to - D.since < HI_SPAN[range];
    page.$('#hi-s').textContent = !D.since ? 'The first measurements arrive in a minute or two.' : young ? `Recording since ${hiWhen(D.since, 60)}. The graphs grow from there.` : 'One measurement every minute, kept for about two years.';
    body.classList.toggle('nums', numbers); body._html = null;
    morph(body, l.map(p => `<section class="card c6 hi-p" data-key="${p.id}${numbers ? 'n' : ''}"><div class="card-h"><h2>${p.title}</h2>${p.unit === 'rpm' && phone.matches ? '<div class="right">Turns per minute</div>' : ''}</div>${readout(p)}${numbers ? `<div class="hi-n">${list(p)}</div>` : `<div class="hi-g-w" data-plot="${p.id}" data-live></div>`}${p.id === 'power' && !D.power_measured ? '<p class="cap">An estimate: this processor doesn’t report how much it uses.</p>' : ''}</section>`).join('') || `<div class="c12">${empty('chart', 'Nothing recorded yet', 'Come back in a minute or two.')}</div>`);
    if (!numbers) plots(reveal);
  };
  const load = async reveal => {
    clearTimeout(t); const me = ++asked; let d; if (D && reveal) body.classList.add('wait');
    try { d = await api('api/history?range=' + range); } catch (e) { if (page.open && me === asked && e.status !== 401) { if (D) fail(e); else { page.$('#hi-s').innerHTML = '&nbsp;'; body.innerHTML = `<div class="c12">${empty('alert', 'This didn’t load', esc(said(e)), '<button type="button" data-again>Try again</button>')}</div>`; $('[data-again]', body).onclick = again; } } }
    if (!page.open || me !== asked) return; body.classList.remove('wait'); if (d) { D = d; draw(reveal); } t = setTimeout(again_, 60000);
  };
  // New numbers every minute, but never under your finger or while you read the table.
  const again_ = () => { if (document.hidden || numbers || page.$('.hi-g-w.on')) t = setTimeout(again_, 5000); else load(false); };
  segs(page.$('.hi-top'), v => { range = v; store.set('hi-range', v); load(true); });
  page.$('#hi-n').onclick = e => { numbers = !numbers; e.currentTarget.innerHTML = numbers ? `${icon('chart')}<span>Show graphs</span>` : `${icon('rows')}<span>Show numbers</span>`; e.currentTarget.setAttribute('aria-pressed', numbers); if (D) draw(true); };
  let wide = 0; const ro = new ResizeObserver(() => { if (D && !numbers && body.clientWidth !== wide) { wide = body.clientWidth; plots(false); } }); ro.observe(body); page.leave(() => { ro.disconnect(); clearTimeout(t); });
  return load(true);
}
