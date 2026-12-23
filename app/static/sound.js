'use strict';
/* Click sounds. Every press gets a short sound, and what it does decides which one: a plain press, another page, a window that
   opens or closes, a switch on or off, done, or something that went wrong. Nothing is downloaded: a style is an instrument and the
   few notes it plays, worked out here when they are needed. The Raspberry Pi behind a TV gets the same notes from the server
   (app/web.py reads them from this file, so the part after "SOUNDS =" has to stay plain JSON) and plays them itself.

   v: the voices of the instrument [wave, times the pitch, bend, attack ms, decay ms, level]; wave 0 sine, 1 square, 2 a band of noise
   n: the notes of each sound [pitch in Hz, start ms, level, length, bend]; vary: every press is a little different, like the real thing */
const SOUNDS = {
  "loud": {"quiet": 0.6, "normal": 1.5, "loud": 3},
  "looks": {"graphite": "soft", "datacenter": "relay", "tty": "keys", "noc": "relay", "synthwave": "retro", "blueprint": "wood", "frost": "glass", "bevel": "retro", "silver": "soft"},
  "styles": {
    "soft": {"vary": 0.02, "v": [[0,1,1.5,0.8,14,1],[0,2.01,1.3,0.5,6,0.22],[2,4,1,0.2,1.6,0.7]], "n": {
      "move": [[740,0,0.051,0.7]], "tap": [[560,0,0.096]], "go": [[680,0,0.084,1.1]], "open": [[660,0,0.073,2.3,0.7]],
      "close": [[500,0,0.065,2,1.5]], "on": [[587,0,0.047,0.8],[880,58,0.063,1.5]], "off": [[880,0,0.047,0.8],[587,58,0.062,1.4]], "ok": [[784,0,0.037,1.8],[1175,90,0.046,3.4]],
      "bad": [[392,0,0.11,1.8],[311,115,0.11,2.8]], "warn": [[370,0,0.103,1.7,1.9]]}},
    "keys": {"vary": 0.06, "v": [[2,1.25,1,0.1,2.6,2.1],[2,0.42,1,0.1,4.5,1],[0,0.08,1.25,0.4,12,0.26],[0,1.6,1,0.1,4,0.07]], "n": {
      "move": [[3300,0,0.114,0.8]], "tap": [[3000,0,0.195],[3800,66,0.07,0.7]], "go": [[2600,0,0.191,1.15],[3400,74,0.069,0.7]], "open": [[2100,0,0.176,1.5],[3000,86,0.074,0.8]],
      "close": [[2700,0,0.109,0.9],[2000,62,0.156,1.3]], "on": [[2300,0,0.136],[3900,48,0.17]], "off": [[3900,0,0.125],[2300,48,0.157]], "ok": [[3100,0,0.133],[3500,78,0.133],[2100,168,0.166,1.6]],
      "bad": [[1500,0,0.252,1.9],[1350,100,0.252,2.1]], "warn": [[1800,0,0.215,1.9],[2600,90,0.075,0.9]]}},
    "glass": {"vary": 0, "v": [[0,1,1,1.2,55,1],[0,2.76,1,0.6,24,0.28],[0,5.4,1,0.3,9,0.12],[2,3,1,0.1,1,0.3]], "n": {
      "move": [[1319,0,0.03,0.4]], "tap": [[1568,0,0.042,0.8]], "go": [[1760,0,0.039,0.9]], "open": [[1319,0,0.025,0.6],[2093,62,0.036,1]],
      "close": [[2093,0,0.024,0.6],[1319,62,0.034,0.9]], "on": [[1568,0,0.028,0.4],[2349,52,0.04,0.8]], "off": [[2349,0,0.026,0.4],[1568,52,0.037,0.8]], "ok": [[1568,0,0.024,0.8],[2093,78,0.028,0.8],[2637,156,0.035,1.5]],
      "bad": [[1109,0,0.052,0.7],[932,105,0.052,1.1]], "warn": [[880,0,0.052,1]]}},
    "wood": {"vary": 0.02, "v": [[0,1,1.12,0.5,22,1],[0,2.42,1,0.3,8,0.35],[0,4.1,1,0.2,3.5,0.18],[2,2.2,1,0.1,1.4,0.8]], "n": {
      "move": [[1047,0,0.045,0.5]], "tap": [[784,0,0.07]], "go": [[988,0,0.064]], "open": [[659,0,0.043,0.8],[988,64,0.054,1.1]],
      "close": [[988,0,0.041,0.8],[659,64,0.051,1.1]], "on": [[784,0,0.048,0.6],[1175,50,0.06,0.9]], "off": [[1175,0,0.045,0.6],[784,50,0.056,0.9]], "ok": [[784,0,0.041],[988,82,0.046],[1175,164,0.051,1.7]],
      "bad": [[440,0,0.099,1.4],[415,100,0.099,1.8]], "warn": [[494,0,0.085,1.6]]}},
    "relay": {"vary": 0.03, "v": [[2,1,1,0.05,1.1,1.6],[0,0.47,1,0.05,5,0.3],[0,0.71,1,0.05,3.6,0.22],[0,1.13,1,0.05,2.4,0.12],[0,0.11,1.3,0.3,9,0.4]], "n": {
      "move": [[4700,0,0.13,0.7]], "tap": [[4200,0,0.203],[4700,4.4,0.091,0.8],[5200,7.6,0.041,0.7]], "go": [[3700,0,0.192,1.1],[4300,5,0.096,0.8],[4800,8.6,0.042,0.7]], "open": [[3200,0,0.131],[3700,6,0.065,0.8],[4500,70,0.164],[5000,74,0.065,0.8]],
      "close": [[4500,0,0.114],[5000,4,0.057,0.8],[3200,70,0.143,1.2],[3700,76,0.057,0.8]], "on": [[3300,0,0.095,0.8],[5000,26,0.191],[5500,30.4,0.086,0.8]], "off": [[5000,0,0.114,0.8],[3300,26,0.162,1.3],[3900,32,0.065,0.8]], "ok": [[4200,0,0.158],[4700,4.4,0.079,0.8],[4900,96,0.198],[5400,100.4,0.089,0.8]],
      "bad": [[2100,0,0.175,2],[2000,46,0.14,1.9],[1900,92,0.157,2.4]], "warn": [[2500,0,0.213,2],[2900,7,0.096,1.2]]}},
    "retro": {"vary": 0, "v": [[1,1,1,1,30,1]], "n": {
      "move": [[494,0,0.057,0.35]], "tap": [[659,0,0.077,0.6]], "go": [[523,0,0.061,0.35],[784,34,0.061,0.6]], "open": [[392,0,0.051,0.35],[523,32,0.051,0.35],[784,64,0.051,0.8]],
      "close": [[784,0,0.05,0.35],[523,32,0.05,0.35],[392,64,0.05,0.8]], "on": [[523,0,0.051,0.4],[1047,44,0.051,0.9]], "off": [[1047,0,0.05,0.4],[523,44,0.05,0.9]], "ok": [[880,0,0.038,0.7],[1319,74,0.038,2.2]],
      "bad": [[185,0,0.139,1.4],[147,105,0.139,2.2]], "warn": [[294,0,0.095,0.5],[294,58,0.095,0.9]]}}
  }
};

const Click = (() => {
  const NAMES = [['look', 'Matches the look', ''], ['soft', 'Soft', 'Short and round'], ['keys', 'Keyboard', 'Keys going down and up'], ['glass', 'Glass', 'Small, clear bells'],
    ['wood', 'Wood', 'Taps on a wooden bar'], ['relay', 'Relay', 'The switches in a server rack'], ['retro', 'Retro', 'Beeps from an old game'], ['off', 'Off', 'No sounds']];
  const RANK = {move: 0, tap: 0, go: 1, warn: 1, close: 2, open: 3, on: 4, off: 4, ok: 5, bad: 5}, RATE = 48000, DEMO = [['tap', 0], ['open', 230], ['on', 520], ['ok', 840]], LONG = 1500;
  const known = (l, v, or) => (l.includes(v) ? v : or), choice = () => known(NAMES.map(x => x[0]), store.get('sound'), 'look'), loud = () => known(Object.keys(SOUNDS.loud), store.get('loud'), 'normal');
  const real = (id, look) => (id === 'look' ? SOUNDS.looks[look || (window.StratumThemes ? StratumThemes.get() : '')] || 'soft' : id);   // which style that is right now
  const name = id => (NAMES.find(x => x[0] === id) || NAMES[1])[1];

  // One sound as samples. The Pi does the same sums (pi/stratum-tv.py).
  function synth({v, n}, kind) {
    const notes = n[kind], end = Math.max(...notes.map(([, at, , long = 1]) => at + Math.max(...v.map(x => x[3] + x[4] * long * 7)))), out = new Float32Array(Math.ceil(end / 1000 * RATE));
    for (const [pitch, at, vol, long = 1, own] of notes) for (const [wave, mul, bend, up, down, lev] of v) {
      const hz = pitch * mul, k = down * long, b = own && !wave ? own : bend, from = Math.round(at / 1000 * RATE), len = Math.min(out.length - from, Math.ceil((up + k * 7) / 1000 * RATE));
      const w = 2 * Math.PI * Math.min(hz, RATE * .45) / RATE, al = Math.sin(w) / 2, c = 2 * Math.cos(w); let ph = 0, seed = 1, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / RATE * 1000, env = vol * lev * (t < up ? t / up : Math.exp((up - t) / k)); let s;
        if (wave === 2) { seed = seed * 16807 % 2147483647; const x = seed / 1073741823.5 - 1; s = (al * (x - x2) + c * y1 - (1 - al) * y2) / (1 + al); x2 = x1; x1 = x; y2 = y1; y1 = s; }
        else { ph += w * (1 + (b - 1) * Math.exp(-t / 8 / long)); s = Math.sin(ph); if (wave) for (const h of [3, 5, 7]) if (hz * h < 9000) s += Math.sin(ph * h) / h; }
        out[from + i] += s * env;
      }
    }
    return out;
  }
  const made = new Map(), wave = (as, kind) => { const k = as + kind; if (!made.has(k)) made.set(k, synth(SOUNDS.styles[as], kind)); return made.get(k); };

  // The sound card is only in use while you are pressing things: a little after the last press it rests again.
  let ctx = null, rest = 0, last = null, pressed = -1e9, done = -1e9; const run = new Set();
  function wake() {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
    if (!ctx || ctx.state === 'closed') ctx = new A({latencyHint: 'interactive'});
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    clearTimeout(rest); rest = setTimeout(() => ctx.suspend().catch(() => {}), 20000); return ctx;
  }
  function play(kind, {as = real(choice()), at = 0, vol = 1} = {}) {
    const st = SOUNDS.styles[as], c = st && wake(); if (!c) return;
    const w = wave(as, kind), b = c.createBuffer(1, w.length, RATE), s = c.createBufferSource(), g = c.createGain(); b.getChannelData(0).set(w); s.buffer = b;
    s.playbackRate.value = 1 + (Math.random() * 2 - 1) * st.vary; g.gain.value = SOUNDS.loud[loud()] * vol; s.connect(g); g.connect(c.destination);
    const me = {kind, t: performance.now() + at, g, s}; run.add(me); s.onended = () => run.delete(me); s.start(c.currentTime + at / 1000); last = me;
  }
  const hush = () => { run.forEach(({g, s}) => { try { g.gain.setTargetAtTime(0, ctx.currentTime, .004); s.stop(ctx.currentTime + .03); } catch (e) {} }); run.clear(); last = null; };
  // No clicks over a film or music that plays here, during movie night, or in a tab nobody looks at.
  const still = () => document.hidden || !!$('.pl') || (typeof P !== 'undefined' && !P.audio.paused) || (typeof DATA !== 'undefined' && DATA && DATA.movie_night && DATA.movie_night.on);

  // What a press on this is going to do, as far as you can see from outside.
  function kindOf(el) {
    if (el.closest('.xterm,[data-quiet]')) return '';   // the terminal; and where something else answers
    const i = el.closest('input,select,textarea'); if (i) return /^(checkbox|radio)$/.test(i.type) ? (i.checked ? 'on' : 'off') : i.matches('select') ? 'tap' : '';
    const l = el.closest('label'); if (l && l.control && /^(checkbox|radio)$/.test(l.control.type)) return '';   // its switch gets a press of its own right after this one
    const b = el.closest('button,a[href],summary,.fr,.cl-f,section[data-more],#glow,#nowfull'); if (!b || b.disabled) return '';
    if (b.matches('.red,.soft-red,.menu .bad')) return 'warn';
    if (b.matches('[data-close],[aria-label=Close],.back,.menu-x,.x,#glow,#nowfull')) return 'close';
    if (b.matches('.seg button,.fan,[role=tab],[role=radio],a[href^="#/"],.lb-p,.lb-n,.st-l,.st-r') || (b.matches('.fr') && $('a[href^="#/"]', b))) return 'go';
    return 'tap';
  }
  addEventListener('pointerdown', e => {   // wake the sound card while the finger is still going down, so the click comes at once
    pressed = performance.now(); if (choice() !== 'off' && !still() && (e.pointerType === 'mouse' || (navigator.userActivation && navigator.userActivation.hasBeenActive))) wake();
  }, {capture: true, passive: true});
  addEventListener('keydown', () => { pressed = performance.now(); }, {capture: true, passive: true});
  addEventListener('click', e => { if (!e.isTrusted || !(e.target instanceof Element)) return; const k = kindOf(e.target); if (!k || still()) return; if (ctx && ctx.state !== 'running') hush(); play(k); }, true);
  /* What comes of it: a window opens, something is done or goes wrong. It takes over from the press it belongs to instead of
     sounding on top of it, and it is only heard by someone who has just pressed something, never out of the blue. */
  sound = kind => {
    const now = performance.now(); if (now - pressed > 60000 || still()) return;
    if (last && now - last.t < 130) { if (RANK[kind] <= RANK[last.kind]) return; hush(); }
    if (kind === 'ok') { if (now - done < 1500) return; done = now; }   // saved, and a message that says so: once is enough
    play(kind);
  };
  // Work out the sounds of this style beforehand, a few at a time, when the browser has nothing else to do.
  const later = window.requestIdleCallback || (f => setTimeout(f, 200)), ready = () => { const as = real(choice()), k = Object.keys(RANK).find(x => SOUNDS.styles[as] && !made.has(as + x)); if (k) { wave(as, k); later(ready); } };
  addEventListener('load', () => later(ready)); if (window.StratumThemes) StratumThemes.onChange(() => later(ready));

  // A style as a picture: how loud it is from moment to moment, while it plays the four sounds of its example.
  function art(id, look) {
    const st = SOUNDS.styles[real(id, look)], N = 44, h = Array(N).fill(0);
    if (st) for (const [kind, at0] of DEMO) for (const [, at, vol, long = 1] of st.n[kind]) for (const [w, , , up, down, lev] of st.v) for (let i = 0; i < N * 6; i++) {
      const t = i / (N * 6) * LONG - at0 - at; if (t > -3) h[Math.floor(i / 6)] = Math.max(h[Math.floor(i / 6)], vol * lev * (w === 2 ? .45 : 1) * Math.exp(-Math.max(0, t - up) / down / long));
    }
    const top = Math.max(...h) || 1, svg = `<svg viewBox="0 0 176 56" aria-hidden="true"><path d="${h.map((v, i) => { const y = Math.pow(v / top, .62) * 24; return `M${i * 4 + 2} ${(28 - y).toFixed(1)}v${(y * 2 + .01).toFixed(2)}`; }).join('')}"/></svg>`;
    return svg + svg;
  }
  // Play the example; a line of colour runs along the picture meanwhile.
  function example(id, pic, look) {
    hush(); const as = real(id, look); if (!SOUNDS.styles[as]) return; DEMO.forEach(([k, at]) => play(k, {as, at}));
    const s = pic && pic.lastElementChild; if (s) { s.getAnimations().forEach(a => a.cancel()); anim(s, {clipPath: ['inset(0 100% 0 0)', 'inset(0 0% 0 0)', 'inset(0 0% 0 0)'], opacity: [1, 1, 0], offset: [0, .8, 1]}, {duration: LONG * 1.25, easing: 'linear'}); }
  }

  /* The choice as a window, for the tablet and for a TV. now: {sound, loud}; save(what) keeps it; here: play the example on this device. */
  function choose({title, now, look, note = '', top = '', end = '', save, here = true}) {
    const d = modal(`<h2>${esc(title)}</h2>${top}<div class="opts snd-l" role="radiogroup" aria-label="${esc(title)}" data-quiet></div><div class="li snd-v" data-quiet><div class="t"><b>Volume</b></div>${seg('loud', [['quiet', 'Quiet'], ['normal', 'Normal'], ['loud', 'Loud']], now.loud, 'Volume')}</div>${note ? `<p class="cap">${note}</p>` : ''}${end}`);
    const draw = () => morph($('.snd-l', d), NAMES.map(([id, n, about]) => `<button type="button" class="clear opt" role="radio" data-key="${id}" data-s="${id}" aria-checked="${id === now.sound}"><span class="snd-w sm">${art(id, look)}</span><span class="grow"><b>${n}</b><small>${id === 'look' ? `Now ${name(real('look', look))}` : about}</small></span>${icon('check')}</button>`).join(''));
    draw(); segs(d, v => { now.loud = v; save({loud: v}); if (here) { hush(); play('tap', {as: real(now.sound, look)}); } });
    d.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; now.sound = b.dataset.s; save({sound: now.sound}); draw(); if (here) example(now.sound, $('.snd-w', b), look); else hush(); });
    return d;
  }
  return {NAMES, choice, loud, real, name, art, example, choose, play, hush, kindOf, save: o => { for (const k in o) store.set(k, o[k]); later(ready); }, synth};
})();
