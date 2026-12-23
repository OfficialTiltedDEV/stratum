'use strict';
/* What the tablet and the TV both show about the server: how things are in one sentence, alerts in order, the hardware,
   prices, lists that turn their pages, a clock whose digits roll, and the details behind each tile. Uses ui.js. */

// New devices on the Wi-Fi are one thing to look at, not six. The most serious thing comes first.
function things(l) {
  const dev = l.filter(a => /^device:/.test(a.key)), rest = l.filter(a => !/^device:/.test(a.key));
  if (dev.length > 1) rest.push({key: 'device:', severity: 'info', title: `${NUMBER[dev.length] || dev.length} new devices joined your network`, message: 'Yours? Then nothing is wrong. Otherwise, change your Wi-Fi password.', since: dev[0].since});
  else rest.push(...dev);
  const w = {crit: 0, warn: 1, info: 2};
  return rest.map((a, i) => [w[a.severity] ?? 1, i, a]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(x => x[2]);
}
// How things are: [the colour, the sentence]
function verdict(alerts, off) {
  const l = things(alerts), crit = l.filter(a => a.severity === 'crit').length, warn = l.filter(a => a.severity === 'warn').length, n = crit || warn;
  return off ? ['crit', 'Can’t reach the server'] : crit ? ['crit', n === 1 ? 'One problem needs you now' : `${NUMBER[n] || n} problems need you now`]
    : warn ? ['warn', n === 1 ? 'One thing needs a look' : `${NUMBER[n] || n} things need a look`] : ['ok', 'Everything is running well'];
}

/* A list that is longer than its box turns its pages by itself. Problems come first, so they are always on the first page. */
const PG = new Map();
function pages(el, rows, dots, none = '') {
  const st = PG.get(el) || {at: Date.now(), page: 0, box: -1}; PG.set(el, st);
  if (!rows.length) { morph(el, none); morph(dots, ''); return; }
  if (st.box !== el.clientHeight + ':' + el.clientWidth) {  // how many fit: measured once, and again when the tablet turns
    morph(el, rows[0]); const cs = getComputedStyle(el); st.gap = parseFloat(cs.rowGap) || 0; st.h = el.firstElementChild.offsetHeight; st.cols = Math.max(1, cs.gridTemplateColumns.split(' ').length); st.box = el.clientHeight + ':' + el.clientWidth;
  }
  const fit = Math.max(1, Math.floor((el.clientHeight + st.gap + 1) / (st.h + st.gap))) * st.cols, n = Math.ceil(rows.length / fit), turn = n > 1 && Date.now() - st.at > 7000;
  if (turn) { st.page++; st.at = Date.now(); }
  if (st.page >= n) st.page = 0;
  el.style.setProperty('--fit', Math.min(fit, rows.length));
  st.out = () => rows.slice(st.page * fit, st.page * fit + fit).join('');   // kept: while a page turns, the tablet may turn too
  if (turn) anim(el, [{opacity: 1}, {opacity: 0}], {duration: 180, easing: 'ease-in'}, {fill: 'both'}).then(function () { morph(el, st.out()); spin(el); el.getAnimations().forEach(a => a.cancel()); anim(el, [{opacity: 0}, {opacity: 1}], {duration: 320, easing: 'ease-out'}); });
  else morph(el, st.out());
  morph(dots, n > 1 ? Array.from({length: n}, (_, i) => `<i class="${i === st.page ? 'on' : ''}"></i>`).join('') : '');
}
const spin = el => $$('[data-rpm]', el).forEach(r => whirl($('.ico', r), +r.dataset.rpm));

// Everything in the box that has a light on it, as rows: graphics cards, disks, fans and the other temperatures.
function hardware(s, all) {
  const vols = volumes(s), rows = [], add = (key, ic, name, v, st = '', rpm = null) => rows.push({key, st, h: `<div class="hw ${st}" data-key="${esc(key)}"${rpm == null ? '' : ` data-rpm="${rpm}"`}>${icon(ic)}<span class="cut">${esc(name)}</span><b>${v}</b></div>`});
  s.raid.forEach(r => add('r' + r.name, 'disk', `RAID ${r.name}`, r.degraded ? 'A disk is missing' : r.sync ? esc(r.sync) : 'Healthy', r.degraded ? 'bad' : ''));
  (s.gpus || []).forEach((g, i) => add('g' + i, 'chip', shortGpu(g.name), [g.temp != null ? Math.round(g.temp) + '°' : '', g.power != null ? Math.round(g.power) + ' W' : ''].filter(Boolean).join(', ') || '–', heat(g.temp)));
  (s.disk_health || []).forEach(d => {
    const v = vols.find(x => x.disk && x.disk.device.startsWith(d.device)), name = v && !all ? (v.sys ? 'System disk' : v.names.join(' and ')) : d.model;
    add('d' + d.device, 'disk', name, all ? [{ok: 'Healthy', warn: 'Needs a look', fail: 'Failing'}[d.status] || 'No data', d.temp != null ? d.temp + '°' : '', d.life_left != null ? d.life_left + '% life left' : ''].filter(Boolean).join(', ') : {ok: 'Healthy', warn: 'Needs a look', fail: 'Failing'}[d.status] || 'No data', {warn: 'warn', fail: 'bad'}[d.status] || '');
  });
  const F = s.fans || []; F.filter(f => all || f.rpm > 0 || F.length <= 3).forEach((f, i) => add('f' + f.label + i, 'fan', f.label, f.rpm ? `${f.rpm} rpm` : 'Not turning', '', f.rpm));
  s.temperatures.filter(t => all || !/package|pkg|tctl|tdie|core \d/i.test(t.label)).forEach((t, i) => add('t' + t.label + i, 'temp', t.label, `${Math.round(t.celsius)}°`, heat(t.celsius)));
  const w = {bad: 0, warn: 1}; return rows.map((r, i) => [w[r.st] ?? 2, i, r]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}
// 2.1 with a small MB/s behind it; the unit follows the number while it glides
const speed = (el, v) => num(el.firstElementChild, v, x => { const [a, u] = bytes(x).split(' '); el.lastElementChild.textContent = u + '/s'; return a; });
const round = b => b.replace('.0 ', ' ');
const kr = c => (/^(nok|sek|dkk)$/i.test(c) ? 'kr' : esc(c));
function hours(e) {
  const day = e.prices_today || [], max = Math.max(.01, ...day.filter(x => x != null)), c = e.cheapest;
  const low = h => { if (!c) return false; const d = new Date(); d.setHours(h, 30, 0, 0); const t = d / 1000; return t >= c.start && t < c.end; };
  return new Set(day.filter(x => x != null)).size < 2 ? '' : day.map((p, h) => `<i class="${h === e.hour_now ? 'on' : low(h) ? 'low' : h < e.hour_now ? 'past' : ''}" style="height:${p == null ? 4 : Math.max(p / max * 100, 6).toFixed(0)}%"></i>`).join('');
}

// The digits of a clock: when one changes, the new one rolls in from below.
function roll(els, t, first) {
  els.forEach((el, i) => {
    if (el.dataset.d === t[i]) return;
    const gone = [...el.children], old = gone.pop(), n = document.createElement('span'); n.textContent = el.dataset.d = t[i]; gone.forEach(x => x.remove()); el.append(n);   // never more than one old digit
    if (!old) return; if (first || calm.matches || document.hidden) return old.remove();
    old.className = 'old'; anim(old, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(-34%) scale(.94)'}], {duration: 260, easing: 'ease-in'}, {fill: 'both'}).then(() => old.remove());
    anim(n, [{opacity: 0, transform: 'translateY(40%) scale(.94)'}, {opacity: 1, transform: 'none'}], 'smooth', {delay: 90, duration: 700});
  });
}

// ------------------------------------------------------------- behind each tile
const DETAIL = {
  cpu: s => kv([['Model', esc(shortCpu(s.host.cpu_model))], ['Threads', s.cpu.per_core.length], ['Load over 1, 5 and 15 min', s.cpu.load.map(x => x.toFixed(2)).join(', ')], s.cpu.power_w != null && ['Power', `${s.cpu.power_w.toFixed(1)} W`],
      ...s.temperatures.filter(t => /package|pkg|tctl|tdie|core \d/i.test(t.label)).map(t => [esc(t.label), `<span class="${heat(t.celsius)}">${Math.round(t.celsius)} °C</span>`]), ['System', esc(s.host.os.replace('GNU/Linux ', ''))], ['Kernel', esc(s.host.kernel)]]),
  mem: s => kv([['In use', bytes(s.memory.used)], ['Free to use', bytes(s.memory.available)], ['Swap', s.memory.swap_total ? `${bytes(s.memory.swap_used)} of ${bytes(s.memory.swap_total)}` : 'Off']])
    + `<h3>Using the most memory</h3>${kv(s.processes.top.map(p => [esc(p.name), bytes(p.rss)]))}`,
  net: s => kv([...s.network.map(n => [esc(n.iface), `${rate(n.rx_rate)} down, ${rate(n.tx_rate)} up`]), ['Address', esc(s.host.ips.join(', ') || '–')], s.devices && ['Devices at home', `${s.devices.online} online${s.devices.unknown ? `, ${s.devices.unknown} new` : ''}`]]),
  sto: s => volumes(s).map(v => `<div class="vol" data-key="${esc(v.key)}"><div class="row between"><b class="cut">${v.names.map(esc).join(' and ')}</b>${v.missing ? '<span class="bad">Folder missing</span>' : `<span class="dim nowrap">${bytes(v.free)} free of ${bytes(v.total)}</span>`}</div>${meter(v.missing ? 0 : v.percent)}<p class="cap">${v.missing ? 'Is a disk unplugged?' : `${Math.round(v.percent)}% full${v.disk ? `, on ${esc(v.disk.device.replace('/dev/', ''))}` : ''}`}</p></div>`).join(''),
  hw: s => hardware(s, true).map(r => r.h).join('') + `<h3>Services</h3>${kv(s.services.map(v => [esc(v.name), {active: 'Running', failed: '<span class="bad">Failed</span>', unknown: 'Not installed'}[v.state] || '<span class="warn">Stopped</span>']))}`,
  pow: s => { const e = s.energy, c = kr(e.currency), b = hours(e);
    return `${b ? `<div class="hours">${b}</div><div class="scale-l"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div><p class="cap" style="margin:10px 0 20px">Price for each hour today${e.cheapest ? `. Cheapest from ${hm(e.cheapest.start)} to ${hm(e.cheapest.end)}` : ''}.</p>` : ''}`
      + kv([[e.measured ? 'Right now' : 'About, right now', `${Math.round(e.watts)} W`], ['Price now', e.price_now != null ? `${e.price_now.toFixed(2)} ${c} per kWh` : '–'], e.today && ['Today', `${money(e.today.cost, e.currency)} for ${e.today.kwh.toFixed(1)} kWh`], e.month && ['This month', `${money(e.month.cost, e.currency)}${e.month.estimate != null ? ` of about ${money(e.month.estimate, e.currency)}` : ''}`]]); },
  alerts: s => s.alerts.length ? things(s.alerts).map(a => `<div class="alert ${a.severity}" data-key="${esc(a.key || a.title)}"><div class="al-i">${icon(a.severity === 'info' ? 'bell' : 'alert')}</div><div class="al-b"><b>${esc(a.title)}</b>${a.message ? `<p>${esc(a.message)}</p>` : ''}${a.since ? `<span class="al-t">Since ${whenL(a.since)}</span>` : ''}</div></div>`).join('') + '<p class="foot">To fix or hide one, open Stratum on your computer or phone.</p>' : '<p class="cap">Nothing needs a look any more.</p>',
};
const TITLE = {cpu: 'Processor', mem: 'Memory', net: 'Network', sto: 'Storage', hw: 'Hardware', pow: 'Power and cost', alerts: 'Needs a look'};
