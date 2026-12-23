'use strict';
/* Fans, Disks and Terminal. */

// Change what is inside a box and let its height glide along.
function swapIn(el, html, after) {
  const h0 = el.offsetHeight; el.innerHTML = html; if (after) after();
  const h1 = el.offsetHeight; anim(el, [{opacity: 0}, {opacity: 1}], {duration: 240, easing: 'ease-out'});
  if (h0 && Math.abs(h1 - h0) > 3) anim(el, [{height: h0 + 'px'}, {height: h1 + 'px'}], 'snappy');
}
// Ask the server to do something as root, and wait until it has looked at everything again.
async function serverJob(action, page, limit = 90) {
  const at = H => (H && H.health || {}).collected_at || 0, was = at(await api('api/health')); await post('api/admin/action', {action});
  for (let i = 0; i < limit && page.open; i++) { await sleep(1000); const H = await api('api/health').catch(() => null); if (H && at(H) !== was) return H; }
  if (!page.open) return null; throw new Error('The server didn’t answer in time. Try again in a minute.');
}

// ------------------------------------------------------------------- fans
const FAN = (() => {  // nine swept blades, worked out once
  const P = (r, a) => `${(100 + r * Math.cos(a * Math.PI / 180)).toFixed(1)} ${(100 + r * Math.sin(a * Math.PI / 180)).toFixed(1)}`;
  const blade = a => `M${P(22, a - 16)}C${P(42, a - 30)} ${P(62, a - 22)} ${P(83, a - 1)}A83 83 0 0 1 ${P(83, a + 24)}C${P(64, a + 8)} ${P(44, a + 4)} ${P(22, a + 22)}z`;
  return `<svg class="fan-a" viewBox="0 0 200 200" aria-hidden="true"><defs>
    <linearGradient id="fn1" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" class="fs1"/><stop offset="1" class="fs2"/></linearGradient>
    <radialGradient id="fn2"><stop offset=".3" class="fs3"/><stop offset="1" class="fs4"/></radialGradient>
    <linearGradient id="fn3" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="fs5"/><stop offset="1" class="fs6"/></linearGradient></defs>
   <rect x="3" y="3" width="194" height="194" rx="40" fill="url(#fn1)"/><rect class="f-e" x="3.5" y="3.5" width="193" height="193" rx="39.5"/>
   ${[[25, 25], [175, 25], [25, 175], [175, 175]].map(([x, y]) => `<circle class="f-h" cx="${x}" cy="${y}" r="6"/>`).join('')}
   <circle class="f-w" cx="100" cy="100" r="90"/><circle class="f-g" cx="100" cy="100" r="88"/>
   <g class="rot">${Array.from({length: 9}, (_, i) => `<path d="${blade(i * 40)}" fill="url(#fn2)" class="f-b"/>`).join('')}
    <circle cx="100" cy="100" r="27" fill="url(#fn3)"/><circle class="f-e" cx="100" cy="100" r="27"/><path class="f-m" d="m100 89 11 5.5-11 5.5-11-5.5zM89 100l11 5.5 11-5.5M89 105.5l11 5.5 11-5.5"/></g></svg>`;
})();
const CURVES = {quiet: ['Quiet', [[45, 20], [65, 35], [78, 65], [85, 100]]], normal: ['Normal', [[40, 30], [60, 50], [75, 80], [85, 100]]], cool: ['Cool', [[35, 40], [50, 60], [65, 85], [75, 100]]]};

/* A fan curve you can drag. Every point is a button, so the arrow keys work too. */
function curveEditor(box, {curve, floor, hot, done}) {
  const T0 = 20, T1 = 100, L = 40, R = 14, Tp = 16, B = 28; let pts = curve.map(p => [...p]), W = 0, H = 0, now = null, raf = 0, keyT = 0;
  box.innerHTML = `<svg class="cv-s" aria-hidden="true"></svg><div class="cv-n" hidden><i></i><span></span></div>${pts.map((_, i) => `<button type="button" class="clear cv-p" role="slider" data-p="${i}" aria-valuemin="${floor}" aria-valuemax="100"><i></i><span class="cv-b"></span></button>`).join('')}`;
  const svg = $('.cv-s', box), mark = $('.cv-n', box), dots = $$('.cv-p', box);
  const X = t => L + (clamp(t, T0, T1) - T0) / (T1 - T0) * (W - L - R), Y = p => Tp + (1 - p / 100) * (H - Tp - B);
  const at = t => { if (t <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const [a, b] = [pts[i - 1], pts[i]]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0] || 1); } return pts[pts.length - 1][1]; };
  const draw = () => {
    W = box.clientWidth; H = box.clientHeight; if (!W) return;
    const line = `M${L} ${Y(pts[0][1])}` + pts.map(p => `L${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('') + `L${W - R} ${Y(pts[pts.length - 1][1])}`, step = W < 420 ? 20 : 10;
    let s = '<defs><linearGradient id="cvg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="cg1"/><stop offset="1" class="cg2"/></linearGradient></defs>';
    for (const p of [0, 25, 50, 75, 100]) s += `<path class="cv-g" d="M${L} ${Y(p)}H${W - R}"/>` + (p % 50 ? '' : `<text x="${L - 10}" y="${Y(p) + 4}" text-anchor="end">${p}%</text>`);
    for (let t = T0; t <= T1; t += step) s += `<text x="${X(t)}" y="${H - 6}" text-anchor="${t === T0 ? 'start' : t === T1 ? 'end' : 'middle'}">${t}°</text>`;
    s += `<rect class="cv-h" x="${X(hot)}" y="${Tp}" width="${W - R - X(hot)}" height="${H - Tp - B}"/><path d="${line}L${W - R} ${Y(0)}L${L} ${Y(0)}z" fill="url(#cvg)"/><path class="cv-l" d="${line}"/>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
    dots.forEach((d, i) => { const [t, p] = pts[i]; d.style.transform = `translate(${X(t).toFixed(1)}px,${Y(p).toFixed(1)}px)`; d.setAttribute('aria-valuenow', p); d.setAttribute('aria-label', `Point ${i + 1}`); d.setAttribute('aria-valuetext', `${p}% at ${t} degrees`);
      const b = $('.cv-b', d); b.textContent = `${p}% at ${t}°`; b.classList.toggle('lo', Y(p) < 62); b.style.setProperty('--sx', (X(t) + 54 > W ? W - X(t) - 54 : X(t) < 54 ? 54 - X(t) : 0) + 'px'); });
    place();
  };
  const place = () => { mark.hidden = now == null; if (now == null || !W) return; const x = X(now); mark.style.transform = `translateX(${x.toFixed(1)}px)`; $('i', mark).style.transform = `translateY(${Y(at(now)).toFixed(1)}px)`; const s = $('span', mark); s.textContent = `${Math.round(now)}° now`; s.classList.toggle('l', x > W * .7); };
  const move = (i, t, p) => {
    t = clamp(Math.round(t), i ? pts[i - 1][0] + 2 : T0, i < pts.length - 1 ? pts[i + 1][0] - 2 : T1); p = clamp(Math.round(p), floor, 100); pts[i] = [t, p];
    pts.forEach((q, k) => { if (k > i && q[1] < p) q[1] = p; if (k < i && q[1] > p) q[1] = p; }); draw();  // warmer never means slower
  };
  dots.forEach((d, i) => {
    let from = '';
    d.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); d.focus({preventScroll: true}); d.setPointerCapture(e.pointerId); from = JSON.stringify(pts); d.classList.add('hold'); box.classList.add('drag'); });
    d.addEventListener('pointermove', e => { if (!d.classList.contains('hold')) return; const r = box.getBoundingClientRect(); move(i, T0 + (e.clientX - r.left - L) / (W - L - R) * (T1 - T0), (1 - (e.clientY - r.top - Tp) / (H - Tp - B)) * 100); });
    const up = () => { if (!d.classList.contains('hold')) return; d.classList.remove('hold'); box.classList.remove('drag'); if (JSON.stringify(pts) !== from) done(pts.map(p => [...p])); };
    d.addEventListener('pointerup', up); d.addEventListener('pointercancel', up);
    d.addEventListener('keydown', e => { const k = {ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0]}[e.key]; if (!k) return; e.preventDefault(); const f = e.shiftKey ? 5 : 1; move(i, pts[i][0] + k[0] * f, pts[i][1] + k[1] * f); clearTimeout(keyT); keyT = setTimeout(() => done(pts.map(p => [...p])), 700); });
  });
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => (box.isConnected ? draw() : ro.disconnect())); ro.observe(box); } else draw();
  return {
    now(t) { now = t; place(); }, get held() { return !!$('.hold', box) || !!keyT && box.contains(document.activeElement); },
    set(to) {  // the line bends into its new shape
      const a = pts.map(p => [...p]), t0 = performance.now(); cancelAnimationFrame(raf); if (a.length !== to.length || calm.matches) { pts = to.map(p => [...p]); return draw(); }
      const f = n => { const k = clamp((n - t0) / 460, 0, 1), e = 1 - Math.pow(1 - k, 3); pts = to.map((p, i) => [Math.round(a[i][0] + (p[0] - a[i][0]) * e), Math.round(a[i][1] + (p[1] - a[i][1]) * e)]); draw(); if (k < 1) raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f);
    },
  };
}

function viewFans(_, page) {
  const admin = ME.user.admin, $p = s => page.$(s); let D = null, sel = '', order = [], ed = null, shown = '', saving = 0, looking = false, H = null;
  page.title('Fans');
  page.draw(head('Fans', '<span id="fn-l">Reading the sensors…</span>', admin ? `<button type="button" id="fn-d">${icon('refresh')}<span>Look for fans</span></button>` : '', 'one')
    + '<div id="fn-n"></div><section class="card stage" id="fn-s" role="group" aria-label="Fans"><div class="bone c"></div></section><div class="grid" id="fn-g" hidden><section class="card c8 ctl" id="fn-c"></section><section class="card c4" id="fn-t"></section></div><div id="fn-lt"></div>');
  const items = d => [...d.fans.map(f => ({...f, pwm: d.pwms.find(p => p.id === f.id.replace(/fan(\d+)$/, 'pwm$1'))})),
    ...d.pwms.filter(p => !d.fans.some(f => f.id === p.id.replace(/pwm(\d+)$/, 'fan$1'))).map(p => ({id: p.id, label: 'Fan output ' + p.n, rpm: null, pwm: p}))];
  const cfg = f => (f.pwm && D.settings[f.pwm.id]) || null;
  const sensor = id => (id === 'cpu' ? 'the processor' : ((D.temps.find(t => t.id === id) || {}).label || 'a sensor').replace(/^(?![A-Z]{2})./, m => m.toLowerCase()));
  const how = f => { const s = cfg(f); return !f.pwm ? 'Automatic' : !s ? 'Automatic' : s.mode === 'fixed' ? `Steady at ${s.percent}%` : `Follows ${sensor(s.sensor)}`; };
  const temp = id => (id === 'cpu' ? D.cpu_temp : (D.temps.find(t => t.id === id) || {}).celsius);

  const apply = async (f, s, msg) => {
    const all = {...D.settings}; if (s) all[f.pwm.id] = s; else delete all[f.pwm.id];
    saving++; D.settings = all; draw(); try { D = await post('api/admin/fans', {fans: all}); if (msg) toast(msg); } catch (e) { fail(e); D = await api('api/fans').catch(() => D); shown = ''; } saving--; draw();
  };

  // ---- the fans themselves, turning as fast as the real ones (slowed down so you can see it)
  const stage = () => {
    const l = items(D), s = $p('#fn-s'); if (!order.length) order = [...l].sort((a, b) => !!b.rpm - !!a.rpm).map(f => f.id);
    l.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)); if (!l.some(f => f.id === sel)) sel = l.length ? l[0].id : '';
    const key = l.map(f => f.id).join();
    if (s._k !== key) {
      s._k = key; s.style.setProperty('--n', l.length);
      s.innerHTML = '<i class="st-on"></i>' + l.map(f => `<button type="button" class="clear fan" data-f="${esc(f.id)}">${FAN}<b class="cut">${esc(f.label)}</b><span class="rpm"><span class="num"></span><small>rpm</small></span><small class="cut fan-h"></small></button>`).join('');
      requestAnimationFrame(() => on(false));
    }
    l.forEach(f => { const b = $$('.fan', s).find(x => x.dataset.f === f.id); b.classList.toggle('still', !f.rpm); b.setAttribute('aria-pressed', f.id === sel); num($('.num', b), f.rpm, v => Math.round(v).toLocaleString('en').replace(',', ' ')); $('.fan-h', b).textContent = f.rpm === 0 ? 'Standing still' : how(f); whirl($('.rot', b), f.rpm); });
    return l;
  };
  const on = (glide = true) => {
    const b = $p('.fan[aria-pressed=true]'), i = $p('.st-on'); if (!b || !i) return; if (!glide) i.style.transition = 'none';
    i.style.transform = `translate(${b.offsetLeft}px,${b.offsetTop}px)`; i.style.width = b.offsetWidth + 'px'; i.style.height = b.offsetHeight + 'px'; if (!glide) { i.offsetWidth; i.style.transition = ''; }
  };

  // ---- how the chosen fan is controlled
  const control = f => {
    const s = cfg(f), mode = s ? s.mode : 'auto', can = admin && f.pwm && f.pwm.writable, key = [f.id, mode, can].join(), box = $p('#fn-c'), err = f.pwm && (D.control.release_errors || {})[f.pwm.id];
    const fresh = shown !== key;
    if (fresh) {
      const first = !shown, same = shown.split(',')[0] === f.id; shown = key; ed = null;
      if (!same || first) {
        box.innerHTML = `<div class="card-h"><h2>${esc(f.label)}</h2><div class="right"><b class="num" id="fn-p"></b></div></div>${can ? seg('mode', [['auto', 'Automatic'], ['fixed', 'Steady'], ['curve', 'By temperature']], mode, 'How this fan is controlled') : ''}<div id="fn-b"></div>`;
        if (can) segs(box, v => pick(items(D).find(x => x.id === sel), v)); if (!first) anim(box, [{opacity: .3}, {opacity: 1}], {duration: 260, easing: 'ease-out'});
      }
      const g = '<div class="fg"><p class="cap"><span class="fg-a">The last hour</span><b class="num fg-m"></b></p><div class="hi-g-w fg-l"></div></div>', body = $p('#fn-b');
      const why = !f.pwm ? 'This fan can’t be controlled from here. The motherboard decides its speed.' : !f.pwm.writable && admin && s === null ? 'The motherboard decides the speed. Stratum isn’t allowed to change this fan.' : 'The motherboard decides the speed, just as it did before Stratum.';
      swapIn(body, mode === 'fixed' ? `<p class="cap">The same speed all the time.</p><label class="fat ${s.percent < 28 ? 'lo' : ''}" style="--v:${s.percent}%"><input type="range" min="0" max="100" value="${s.percent}" aria-label="Speed in percent" ${can ? '' : 'disabled'}><b class="num">${s.percent}%</b></label>${g}`
        : mode === 'curve' ? `<div class="cv-t"><label class="cap" for="fn-se">Faster when it gets warmer in</label><select id="fn-se" ${can ? '' : 'disabled'}><option value="cpu">the processor</option>${D.temps.map(t => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}</select>${can ? `<div class="pre">${Object.entries(CURVES).map(([k, v]) => `<button type="button" class="sm" data-c="${k}">${v[0]}</button>`).join('')}</div>` : ''}</div><div class="cv ${can ? '' : 'ro'}"></div><p class="cap">Drag the points. In the red area every fan runs at full speed.</p>`
        : `<p class="cap">${why}</p>${err ? note('warn', 'alert', 'The motherboard didn’t take over', esc(err)) : ''}${g}`, () => {
        if (mode === 'curve') {
          $p('#fn-se').value = s.sensor || 'cpu'; $p('#fn-se').onchange = e => apply(f, {...cfg(f), sensor: e.target.value}, 'Saved');
          ed = curveEditor($p('.cv'), {curve: s.curve, floor: D.floor, hot: D.hot, done: c => apply(f, {...cfg(f), curve: c}, 'Saved')});
          page.$$('[data-c]').forEach(b => { b.onclick = () => { const c = CURVES[b.dataset.c][1]; ed.set(c); apply(f, {...cfg(f), curve: c}, `${CURVES[b.dataset.c][0]} curve`); }; });
        }
        const r = $p('.fat input'); if (r) {
          const show = () => { const v = Math.max(D.floor, +r.value); r.value = v; r.parentElement.style.setProperty('--v', v + '%'); r.parentElement.classList.toggle('lo', v < 28); r.nextElementSibling.textContent = v + '%'; return v; };
          r.oninput = show; r.onchange = () => { const v = show(); apply(f, {mode: 'fixed', percent: v}, `${f.label}: ${v}%`); };
        }
      });
    }
    $p('#fn-p').textContent = f.pwm && f.pwm.percent != null ? `${Math.round(f.pwm.percent)}%` : '';
    if (fresh) hour(f, true);
    if (ed && !ed.held) ed.now(temp(s.sensor || 'cpu'));
  };
  // How fast it has turned during the last hour
  const hour = (f, reveal) => {
    const box = $p('.fg-l'); if (!box) return; const s = H && ((H.panels.find(p => p.id === 'fan') || {series: []}).series.find(x => x.name === f.label)); $p('.fg').hidden = !s || s.points.length < 2; if (!s || s.points.length < 2) return;
    const say = q => { const a = $p('.fg-a'), m = $p('.fg-m'); if (a) { a.textContent = q ? hm(q.t) : 'The last hour'; m.textContent = q && q.q[0] ? hiNum(q.q[0][1], 'rpm') : ''; } };
    hiPlot(box, {title: f.label, unit: 'rpm', series: [{...s, slot: 1}]}, H, {reveal, at: say});
  };
  const pick = (f, v) => {
    const s = cfg(f), cur = f.pwm.percent; if ((s ? s.mode : 'auto') === v) return;
    if (v === 'auto') return apply(f, null, `${f.label} is automatic again`);
    if (v === 'fixed') return apply(f, {mode: 'fixed', percent: clamp(Math.round((cur || 50) / 5) * 5, D.floor, 100)}, `${f.label} keeps a steady speed`);
    apply(f, {mode: 'curve', sensor: 'cpu', curve: CURVES.normal[1]}, `${f.label} follows the temperature`);
  };

  const draw = () => {
    if (!page.open || !D) return; const l = items(D), c = D.control || {}, set = Object.keys(D.settings).length, t = D.cpu_temp;
    const turning = l.filter(f => f.rpm > 0).length;
    morph($p('#fn-l'), (t != null ? `The processor is <b class="${heat(t)}">${Math.round(t)}°</b>. ` : '') + (!l.length ? 'No fans found yet.' : `${turning === 1 ? 'One fan is' : `${turning || 'No'} fans are`} turning.`));
    morph($p('#fn-n'), c.running && c.safety ? note('crit', 'alert', 'Every fan runs at full speed', esc(c.safety)) : set && !c.running ? note('warn', 'alert', 'Your fan settings aren’t used right now', 'The part of Stratum that controls fans has stopped, so the motherboard decides. Restart the server under Settings.', '<div class="al-a"><a class="btn" href="#/admin/updates">Open Settings</a></div>') : '');
    if (!l.length) {
      $p('#fn-g').hidden = true; const s = $p('#fn-s'); s._k = '';
      morph(s, empty('fan', 'No fans found', admin ? 'Many motherboards keep their fan sensors hidden until the right driver is loaded. Stratum can try the usual ones and keep the one that works. Some motherboards never show their fans, and then only the BIOS can control them.' : 'Ask an admin to press “Look for fans”.', admin ? `<button type="button" class="primary" data-look>Look for fans</button>` : '')); $$('[data-look]', s).forEach(b => { b.onclick = look; });
    } else { $p('#fn-g').hidden = false; stage(); control(items(D).find(f => f.id === sel)); }
    morph($p('#fn-t'), D.temps.length ? `<div class="card-h"><h2>Temperatures</h2></div><div class="temps">${D.temps.map(x => `<div data-key="${esc(x.id)}"><span class="cut">${esc(x.label)}</span>${coolScale(x.celsius)}<b class="${heat(x.celsius)}">${Math.round(x.celsius)}°</b></div>`).join('')}</div><p class="foot">If the processor reaches ${D.hot}°, or a sensor stops answering, every fan Stratum controls goes to full speed.</p>` : '<div class="card-h"><h2>Temperatures</h2></div>' + empty('info', '', 'This computer reports no temperatures.'));
  };
  const poll = async () => {
    if (saving) return; const d = await api('api/fans'); if (saving || !page.open) return; D = d; draw();
  };
  const look = async () => {
    if (looking || !await sure('Look for fans?', 'Stratum tries the usual sensor drivers for motherboards and keeps the one that works. It takes about 10 seconds and changes nothing else.', 'Look for fans', false)) return;
    looking = true; const b = $p('#fn-d'), n = items(D || {fans: [], pwms: []}).length; b.disabled = true; b.innerHTML = `${SPIN}<span>Looking…</span>`;
    try { const H = await serverJob('fans-detect', page, 60); await poll(); const k = items(D).length; if (H) toast(k > n ? `Found ${plural(k - n, 'fan')}` : k ? 'No new fans found' : 'No fans found on this motherboard'); } catch (e) { fail(e); }
    looking = false; if (page.open) { b.disabled = false; b.innerHTML = `${icon('refresh')}<span>Look for fans</span>`; }
  };
  if (admin) $p('#fn-d').onclick = look;
  $p('#fn-s').addEventListener('click', e => { const b = e.target.closest('.fan'); if (!b || b.dataset.f === sel) return; sel = b.dataset.f; page.$$('.fan').forEach(x => x.setAttribute('aria-pressed', x === b)); on(); b.scrollIntoView({block: 'nearest', inline: 'center', behavior: calm.matches ? 'auto' : 'smooth'}); control(items(D).find(f => f.id === sel)); });
  const mine = () => D && items(D).find(f => f.id === sel);
  const size = () => { on(false); if (mine()) hour(mine(), false); }; addEventListener('resize', size);
  page.every(60000, async () => { const first = !H; H = await api('api/history?range=hour'); if (page.open && mine() && !page.$('.fg-l.on')) hour(mine(), first); }); page.leave(() => removeEventListener('resize', size));
  statusLight(page, $p('#fn-lt'));
  return page.every(2000, poll);
}

// ---- the light on the CPU cooler: green, yellow or red
function statusLight(page, box) {
  const SAY = {ok: ['Green', 'All is well', 'Green, and breathing slowly'], warn: ['Yellow', 'Something needs a look', 'Yellow all the time'], crit: ['Red', 'Something is wrong', 'Red, and flashing fast']}; let D = null;
  const draw = () => {
    const s = D.settings, st = D.status || {}, now = SAY[D.state] || SAY.ok, lit = st.device && (s.enabled || D.testing);
    morph(box, `<section class="card lt" data-key="lt"><div class="cooler ${lit ? D.state : ''}" aria-hidden="true"><i></i></div><div class="lt-b"><h2>Status light</h2><p class="cap">${!st.device ? 'No cooler with a light found. It works with coolers like the Corsair H80i GT, connected by USB.' : !s.enabled && !D.testing ? 'The light on your processor cooler can show how the server is doing, from across the room.' : `${now[2]}: ${now[1].replace(/^./, m => m.toLowerCase())}${D.testing ? '. This is only a test' : ''}.`}</p>${st.error ? `<p class="cap warn">${esc(st.error)}</p>` : ''}
      ${ME.user.admin && st.device ? `<div class="lt-r">${toggle('lt-on', 'Show how the server is doing', s.enabled)}${s.enabled ? `<div class="li"><div class="t"><b>While a film is playing</b></div><select name="lt-night" aria-label="While a film is playing">${[['dim', 'Turn it down'], ['off', 'Turn it off'], ['normal', 'Leave it on']].map(([v, l]) => `<option value="${v}" ${s.night === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="li"><div class="t"><b>See what they look like</b><small>Each one shows for 15 seconds</small></div><div class="try">${Object.entries(SAY).map(([k, v]) => `<button type="button" class="sm" data-try="${k}"><i class="dotc ${k}"></i>${v[0]}</button>`).join('')}</div></div>` : ''}</div>` : ''}</div></section>`);
  };
  box.addEventListener('change', async e => { const n = e.target.name; if (!n) return; const s = {...D.settings, ...(n === 'lt-on' ? {enabled: e.target.checked} : {night: e.target.value})}; try { D = await post('api/admin/lights', s); toast('Saved'); } catch (err) { fail(err); box._html = null; } draw(); });
  box.addEventListener('click', async e => { const b = e.target.closest('[data-try]'); if (!b) return; try { D = await post('api/admin/lights/test', {state: b.dataset.try}); draw(); } catch (err) { fail(err); } });
  page.every(4000, async () => { D = await api('api/lights'); if (page.open) draw(); });
}

// ------------------------------------------------------------------ disks
const sizeOf = n => (n >= 1e12 ? +(n / 1e12).toFixed(n % 1e12 > 5e10 && n < 1e13 ? 1 : 0) + ' TB' : Math.round(n / 1e9) + ' GB');
const DISK_KIND = d => (d.bus === 'nvme' ? 'nvme' : d.rotational ? 'hdd' : d.bus === 'usb' ? 'usb' : 'ssd');
const DISK_NAME = {hdd: 'hard drive', ssd: 'SSD', nvme: 'NVMe SSD', usb: 'USB drive'};
const LINES = (x, y, w) => `<path d="M${x} ${y}h${w}M${x} ${y + 5}h${(w * .7).toFixed(0)}" stroke="#a9afb8" stroke-width="2" stroke-linecap="round"/>`;
const DISK_ART = {
  hdd: t => `<svg viewBox="0 0 110 150" aria-hidden="true"><defs><linearGradient id="dka" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eceff3"/><stop offset=".45" stop-color="#bcc3cc"/><stop offset="1" stop-color="#8d95a0"/></linearGradient><linearGradient id="dkb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5c636d"/><stop offset="1" stop-color="#33383f"/></linearGradient><linearGradient id="dkc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a7aeb8"/><stop offset="1" stop-color="#e3e7ec"/></linearGradient></defs>
    <rect x="1" y="1" width="108" height="148" rx="10" fill="url(#dkb)"/><path d="M14 5h82a9 9 0 0 1 9 9v112a12 12 0 0 1-12 12H17a12 12 0 0 1-12-12V14a9 9 0 0 1 9-9z" fill="url(#dka)"/>
    <circle cx="51" cy="50" r="40" fill="none" stroke="url(#dkc)" stroke-width="2.5"/><circle cx="51" cy="50" r="38" fill="#fff" opacity=".1"/><circle cx="51" cy="50" r="11" fill="url(#dkc)"/><circle cx="51" cy="50" r="4" fill="#78808b"/><circle cx="91" cy="82" r="7" fill="url(#dkc)"/><circle cx="91" cy="82" r="2.6" fill="#78808b"/>
    <rect x="15" y="94" width="80" height="37" rx="3.5" fill="#fafbfc"/><text x="21" y="110" font-size="14.5" font-weight="700" fill="#22262c">${t}</text>${LINES(21, 118, 40)}<rect x="74" y="99" width="16" height="16" rx="1.5" fill="#2b6af2"/>
    ${[[11, 11], [99, 11], [99, 130], [11, 130]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.8" fill="#69717c"/>`).join('')}<path d="M32 144h46" stroke="#c9a24a" stroke-width="4" stroke-dasharray="2.6 2"/></svg>`,
  ssd: t => `<svg viewBox="0 0 110 150" aria-hidden="true"><defs><linearGradient id="dkd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5a606b"/><stop offset="1" stop-color="#23262c"/></linearGradient></defs><rect x="12" y="14" width="86" height="122" rx="9" fill="url(#dkd)"/><rect x="12.5" y="14.5" width="85" height="121" rx="8.5" fill="none" stroke="#fff" stroke-opacity=".16"/>
    <text x="55" y="80" text-anchor="middle" font-size="18" font-weight="700" fill="#fff">${t}</text><path d="M41 91h28" stroke="#7eaaff" stroke-width="2.5" stroke-linecap="round"/><path d="M34 131h42" stroke="#c9a24a" stroke-width="4" stroke-dasharray="2.6 2"/></svg>`,
  nvme: t => `<svg viewBox="0 0 110 150" aria-hidden="true"><path d="M38 8h34a4 4 0 0 1 4 4v126H34V12a4 4 0 0 1 4-4z" fill="#1d3b2d"/><path d="M47 8a8 8 0 0 0 16 0z" fill="var(--card)"/><rect x="40" y="26" width="30" height="34" rx="2.5" fill="#17191d"/><rect x="40" y="66" width="30" height="34" rx="2.5" fill="#17191d"/><rect x="45" y="106" width="20" height="18" rx="2" fill="#2a2e35"/><text x="55" y="47" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">${t}</text><path d="M37 136h13M55 136h18" stroke="#d3ab4e" stroke-width="7" stroke-dasharray="2 1.3"/></svg>`,
  usb: t => `<svg viewBox="0 0 110 150" aria-hidden="true"><defs><linearGradient id="dke" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#c9ced6"/><stop offset=".5" stop-color="#f1f3f6"/><stop offset="1" stop-color="#9da4af"/></linearGradient><linearGradient id="dkf" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2d3036"/><stop offset=".5" stop-color="#4a4f58"/><stop offset="1" stop-color="#22252a"/></linearGradient></defs><rect x="38" y="6" width="34" height="36" rx="2" fill="url(#dke)"/><rect x="44" y="15" width="7" height="8" rx="1" fill="#4a4f58"/><rect x="59" y="15" width="7" height="8" rx="1" fill="#4a4f58"/><path d="M30 42h50v82a18 18 0 0 1-18 18H48a18 18 0 0 1-18-18z" fill="url(#dkf)"/><text x="55" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">${t}</text><circle cx="55" cy="126" r="5" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2"/></svg>`,
};

function viewDisks(_, page) {
  if (!ME.user.admin) return viewDashboard(_, page);
  let D = null, looking = false, was = '', hid = 0; const seen = new Set();
  page.title('Disks');
  page.draw(head('Disks', 'The drives in your server.', `<button type="button" data-look></button><button type="button" class="ib" data-more aria-label="More">${icon('more')}</button>`, 'one') + `<div id="dk-s"></div><div id="dk-l"><div class="grid">${'<div class="bone c c6"></div>'.repeat(4)}</div></div>`);
  const btn = () => { const b = page.$('[data-look]'); if (b) { b.disabled = looking; b.innerHTML = looking ? `${SPIN}<span>Looking…</span>` : `${icon('refresh')}<span>Look for disks</span>`; } };
  const busy = () => D && D.status && ['queued', 'running'].includes(D.status.state);
  const title = d => (d.state === 'system' ? 'System' : d.shares.length ? d.shares.join(' and ') : d.state === 'empty' ? 'New disk' : (d.parts.find(p => p.label) || {}).label || (d.state === 'has_data' ? 'Disk with files' : d.model));
  const HEALTH = {ok: ['Healthy', 'ok'], warn: ['Keep an eye on it', 'warn'], fail: ['Failing', 'bad']};
  const one = (d, off) => {
    const k = DISK_KIND(d), h = d.health && (HEALTH[d.health.status] || HEALTH.warn), u = d.usage, keep = d.attachable && d.attachable.length, key = d.path + d.serial;
    return `<section class="card c6 disk" data-key="${esc(key)}"><div class="dk-a">${DISK_ART[k](sizeOf(d.size))}</div><div class="dk-b"><div class="dk-t"><h2>${esc(title(d))}</h2>${h ? pill(h[0], h[1]) : ''}</div><p class="cap">${esc(d.model)}, ${sizeOf(d.size)} ${DISK_NAME[k]}</p>
      ${u ? `<div class="dk-u">${meter(u.used / u.total * 100, undefined, 'data-grow')}<p class="cap"><b>${bytes(u.free)} free</b> of ${bytes(u.total)}</p></div>` : `<p class="dk-n">${d.state === 'system' ? 'Linux and Stratum run from this disk. It is never changed from here.' : d.state === 'empty' ? 'Nothing on it. Set it up, and it becomes a new folder under Files.' : d.state === 'has_data' ? (keep ? 'It has files on it. You can use it as it is, or erase it.' : 'Stratum can’t read what is on it. You can erase it and use the disk.') : 'Something else on the server uses this disk, so Stratum leaves it alone.'}</p>`}
      ${h && h[1] !== 'ok' ? `<p class="cap ${h[1]}">${h[1] === 'bad' ? 'Copy what’s on it to another disk today, and replace it.' : 'It has had errors. Keep a copy of what’s on it somewhere else.'}</p>` : ''}
      <div class="acts">${d.state === 'empty' ? `<button type="button" class="primary sm" data-op="format" ${off}>Set up…</button>` : ''}${keep ? `<button type="button" class="primary sm" data-op="attach" ${off}>Use it and keep the files…</button>` : ''}${d.state === 'has_data' ? `<button type="button" class="sm soft-red" data-op="format" ${off}>Erase…</button>` : ''}${u && d.shares.length ? `<a class="btn sm" href="${route(['files', d.shares[0]])}">Open</a>` : ''}${d.state === 'stratum' && u ? `<button type="button" class="sm" data-op="detach" ${off}>Take it out…</button>` : ''}<button type="button" class="sm" data-op="info">Details</button></div></div></section>`;
  };
  const JOB = {format: ['Setting up the disk', 'The disk is ready', 'You find it under Files.'], attach: ['Connecting the disk', 'The disk is connected', 'You find it under Files.'], detach: ['Taking the disk out', 'You can unplug the disk now', 'Its files are safe on it. Plug it in again whenever you want.']};
  const draw = () => {
    if (!page.open) return; const st = D.status, b = busy(), j = st && JOB[st.op] || JOB.format, log = (st && st.log || []), fresh = st && !b && (D.now || Date.now() / 1000) - st.time < 600 && st.time !== hid, x = `<button type="button" class="ib clear x" data-hide aria-label="Close">${icon('x')}</button>`;
    const more = l => (l.length ? `<details class="log"><summary>${icon('right')}What the server did</summary><pre>${esc(l.join('\n'))}</pre></details>` : '');
    morph(page.$('#dk-s'), b ? hero('', 'spin', j[0], esc(log[log.length - 1] || 'This can take a minute. You can leave this page.')) : !fresh ? '' : st.state === 'failed' ? note('crit', 'alert', 'That didn’t work', esc(log[log.length - 1] || 'The server gave no reason. Try again.'), x) + more(log.slice(0, -1)) : hero('ok', 'check', j[1], j[2], (st.op === 'detach' ? '' : '<a class="btn" href="#/files">Open Files</a>') + x) + more(log));
    const off = b ? 'disabled' : '', G = [['In use', D.disks.filter(d => d.state === 'stratum' || d.state === 'mounted')], ['Not in use yet', D.disks.filter(d => d.state === 'empty' || d.state === 'has_data')], ['For the server itself', D.disks.filter(d => d.state === 'system')]].filter(g => g[1].length);
    morph(page.$('#dk-l'), D.error ? note('warn', 'alert', 'The disks can’t be read right now', esc(D.error)) : !D.disks.length ? empty('disk', 'No disks listed yet', 'Press “Look for disks”. It takes a few seconds.') : G.map(([t, l]) => `<section data-key="${t}"><div class="sec"><h2>${t}</h2></div><div class="grid">${l.map(d => one(d, off)).join('')}</div></section>`).join('') + (D.age != null ? `<p class="g-c">Checked ${agoS(D.age)}.</p>` : ''));
    page.$$('.disk').forEach(c => { if (!seen.has(c.dataset.key)) { if (seen.size && was !== '') anim(c, [{opacity: 0, transform: 'scale(.94)'}, {opacity: 1, transform: 'none'}], 'bouncy'); $$('[data-grow] i', c).forEach(i => anim(i, [{transform: 'scaleX(0)', transformOrigin: '0 50%'}, {transform: 'none', transformOrigin: '0 50%'}], 'smooth')); } });
    page.$$('.disk').forEach(c => seen.add(c.dataset.key));
    if (st && was && was !== st.state && !b && was !== 'done' && was !== 'failed') { forgetLibrary(); pollHealth(); if (st.state === 'done') toast(j[1]); }
    was = st ? st.state : 'none';
  };
  const load = async () => { D = await api('api/admin/storage'); draw(); };
  const look = async quiet => { if (looking) return; looking = true; btn(); try { await serverJob('refresh', page, 60); if (page.open) await load(); if (!quiet && page.open) toast('Checked every disk'); } catch (e) { if (!quiet) fail(e); } looking = false; btn(); };
  const send = async body => { await post('api/admin/storage', body); was = 'queued'; D.status = {op: body.op, state: 'queued', log: [], time: Date.now() / 1000}; draw(); scrollTo({top: 0, behavior: calm.matches ? 'auto' : 'smooth'}); };
  const about = d => modal(`<div class="dk-d">${DISK_ART[DISK_KIND(d)](sizeOf(d.size))}</div><h2>${esc(title(d))}</h2>${kv([['Model', esc(d.model)], ['Size', bytes(d.size)], ['Kind', DISK_NAME[DISK_KIND(d)].replace(/^./, m => m.toUpperCase()) + (d.bus === 'usb' && DISK_KIND(d) !== 'usb' ? ' (USB)' : '')], d.serial && ['Serial number', esc(d.serial)], d.health && ['Health', (HEALTH[d.health.status] || HEALTH.warn)[0]], d.health && d.health.life_left != null && ['Life left', d.health.life_left + '%'], d.health && d.health.temp != null && ['Temperature', d.health.temp + '°'], ['Name in Linux', `<code>${esc(d.path)}</code>`], d.usage && ['Folder', `<code>${esc(d.usage.mount)}</code>`], ...d.parts.map(p => [esc(p.name), `${esc(p.fstype || 'unknown format')}${p.label ? ` “${esc(p.label)}”` : ''}, ${bytes(p.size)}`])])}<div class="dlg-acts"><button type="button" class="primary" data-close>Done</button></div>`);
  page.el.addEventListener('click', async e => {
    if (e.target.closest('[data-look]')) return look(); if (e.target.closest('[data-hide]')) { hid = D.status.time; return draw(); }
    const m = e.target.closest('[data-more]'), b = e.target.closest('[data-op]');
    if (m) return menu(m, [{label: 'Fix permissions…', ic: 'key', run: async () => {
      if (!await sure('Fix permissions?', 'Do this if you see “no permission” when you rename or delete files that were copied in another way. Stratum becomes the owner of everything in your shared folders. Nothing else is changed.', 'Fix permissions', false)) return;
      toast('Fixing permissions…'); try { if (await serverJob('fix-permissions', page, 600)) toast('Permissions are fixed. Try again now.'); } catch (err) { fail(err); }
    }}]);
    if (!b) return; const key = b.closest('.disk').dataset.key, d = D.disks.find(v => v.path + v.serial === key), op = b.dataset.op, base = {device: d.path, serial: d.serial, size: d.size}, full = d.state === 'has_data'; if (op === 'info') return about(d);
    const free = n => { const have = new Set(D.disks.flatMap(v => v.shares.map(s => s.toLowerCase()))); let t = n, i = 2; while (have.has(t.toLowerCase())) t = `${n} ${i++}`; return t; };
    if (op === 'detach') return sure(`Take ${title(d)} out?`, 'Its folder disappears from Files and the media pages until you plug the disk in again. The files stay on it.', 'Take it out', false, () => send({op, mount: d.usage.mount}));
    if (op === 'attach') return ask({title: 'Use this disk', text: 'Nothing is erased. The disk is connected every time the server starts, and you find it under Files.', ok: 'Use it',
      fields: [d.attachable.length > 1 && {name: 'part', label: 'Which part of it', type: 'select', value: d.attachable[0].path, options: d.attachable.map(p => [p.path, `${p.label || p.name}, ${sizeOf(p.size)}`])}, {name: 'name', label: 'Name', value: free(((d.attachable[0].label || '').replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'Storage').slice(0, 32)), max: 32}, {name: 'media', type: 'switch', label: 'Films, music or photos', note: 'Show what’s in it under Videos, Music and Photos'}].filter(Boolean),
      run: v => send({...base, op, part: v.part || d.attachable[0].path, name: v.name, media: v.media})});
    ask({title: full ? `Erase ${title(d)}?` : 'Set up this disk', danger: full, ok: full ? 'Erase and set up' : 'Set up',
      html: full ? note('crit', 'alert', 'Everything on it is deleted for good', `${esc(d.model)}, ${sizeOf(d.size)}${d.parts.length ? `, with ${d.parts.map(p => esc(p.label ? `“${p.label}”` : p.fstype || 'unknown files')).join(' and ')}` : ''}.`) : `<p>${esc(d.model)}, ${sizeOf(d.size)}. It gets ready for Linux, is connected every time the server starts, and becomes a new folder under Files.</p>`,
      fields: [{name: 'name', label: 'Name', value: free(d.size > 1.5e12 ? 'Storage' : 'Disk'), max: 32}, {name: 'media', type: 'switch', label: 'Films, music and photos', value: true, note: 'Makes folders for them, and shows them on the media pages'}, full && {name: 'confirm', label: `Type ${d.name} to confirm`, placeholder: d.name, auto: 'off'}, {name: 'password', label: 'Your Stratum password', type: 'password', auto: 'current-password'}].filter(Boolean),
      run: v => { if (full && v.confirm.trim() !== d.name) throw new Error(`Type ${d.name} exactly, to be sure it’s the right disk.`); return send({...base, op: 'format', name: v.name, media: v.media, confirm: d.name, password: v.password}); }});
  });
  btn(); return load().then(() => { look(true); page.every(2000, () => (busy() ? load() : null)); page.every(30000, () => (looking || busy() ? null : load())); });
}

// --------------------------------------------------------------- terminal
function viewTerminal(_, page) {
  if (!ME.user.admin || !ME.terminal) return viewDashboard(_, page);
  let S = null, user = store.get('term.user', ''), full = false; page.title('Terminal');
  const HANDY = [['Update Stratum', 'sudo stratum update'], ['Space on the disks', 'df -h'], ['What is busy right now', 'top'], ['Addresses of this server', 'ip -br address'], ['Is Stratum running?', 'systemctl status stratum']];
  const stop = () => { if (S) { S.close(); S = null; } html.classList.remove('term-full', 'term-on'); full = false; }; page.leave(stop);
  const css = n => getComputedStyle(page.el).getPropertyValue(n).trim();
  const colours = () => ({background: css('--tm-bg'), foreground: css('--tm-fg'), cursor: css('--tm-cu'), cursorAccent: css('--tm-bg'), selectionBackground: css('--tm-se'), black: css('--tm-0'), blue: css('--tm-4'), brightBlue: css('--tm-4'), green: css('--tm-2'), red: css('--tm-1'), yellow: css('--tm-3')});
  const start = (msg = '') => {
    stop(); page.draw(`<div class="tm-in"><form class="card tm-c" novalidate><span class="hero-i">${icon('terminal')}</span><h1>Terminal</h1><p>A command line on your server. Sign in with your Linux account, the one you made when you installed Linux.</p>${msg ? `<p class="cap bad">${esc(msg)}</p>` : ''}
      <label class="field"><span class="lbl">Linux username</span><input type="text" name="u" value="${esc(user)}" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="32"></label><div class="dlg-err" role="alert"></div><button type="submit" class="primary big-b">Connect</button><p class="foot">The password is asked for inside the terminal. Nothing shows while you type it, and that is how Linux does it. After 30 minutes without typing, the terminal closes.</p></form></div>`);
    const f = page.$('form'), i = f.elements.u; if (!phone.matches) i.focus();
    f.onsubmit = e => { e.preventDefault(); const u = i.value.trim().toLowerCase(); if (!/^[a-z_][a-z0-9_.-]{0,31}$/.test(u)) { shake(i); page.$('.dlg-err').textContent = u ? 'That can’t be a Linux username. It has only small letters, numbers and dashes.' : 'Type your Linux username first.'; return i.focus(); } user = u; store.set('term.user', u); open(); };
  };
  const open = async () => {
    page.draw(`<section class="tm" aria-label="Terminal"><header class="tm-h"><i class="led warn"></i><div class="t"><b class="cut">${esc(user)}</b><small>Connecting…</small></div><button type="button" class="sm" data-cmd>Commands</button><button type="button" class="ib sm" data-full aria-label="Whole window">${icon('full')}</button><button type="button" class="sm soft-red" data-end>End</button></header><div class="tm-b"></div></section>`);
    html.classList.add('term-on'); const say = (t, cls) => { const h = page.$('.tm-h small'); if (h) { h.textContent = t; page.$('.tm-h .led').className = 'led ' + cls; } };
    try {
      const mine = await StratumTerm.open(page.$('.tm-b'), {user, theme: colours(), font: css('--mono'), onState: s => { if (!page.open || !page.$('[data-end]')) return; say({open: 'Connected', closed: 'Ended'}[s], s === 'open' ? '' : 'bad'); if (s === 'closed') { page.$('[data-end]').textContent = 'Close'; page.$('[data-cmd]').hidden = true; } }});
      if (!page.open) return mine.close(); S = mine;
    } catch (e) { start('The terminal could not be opened. ' + e.message); }
  };
  page.el.addEventListener('click', e => {
    if (e.target.closest('[data-end]')) return start();
    if (e.target.closest('[data-full]')) { full = !full; html.classList.toggle('term-full', full); e.target.closest('[data-full]').setAttribute('aria-label', full ? 'Smaller' : 'Whole window'); if (S) S.focus(); return; }
    const c = e.target.closest('[data-cmd]'); if (c) menu(c, HANDY.map(([label, cmd]) => ({label, note: cmd, run: () => { if (S) { S.type(cmd); toast('Press Enter to run it'); } }})), 'Type it for me');
  });
  // On a phone the keyboard covers half the screen: the terminal keeps to the part you can see.
  const vv = window.visualViewport, fit = () => { page.el.style.setProperty('--vh', vv.height + 'px'); page.el.style.setProperty('--vt', vv.offsetTop + 'px'); };
  if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); page.leave(() => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); }); fit(); }
  start();
}
