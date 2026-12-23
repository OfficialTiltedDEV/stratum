'use strict';
/* Stratum's building blocks: text and numbers, requests, motion, dialogs, menus and live graphs.
   Loaded before every page script. No frameworks, no build step. */

// ------------------------------------------------------------------ basics
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const qs = o => new URLSearchParams(o).toString();
const pad = n => String(n).padStart(2, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
let sound = () => {};   // sound.js puts the click sounds here (the TV page has none: its Raspberry Pi plays them)
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem('stratum.' + k); return v == null ? d : v; } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem('stratum.' + k, v); } catch (e) {} },
};

function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; n = +n || 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1024; i++; }
  return (i < 2 || n >= 100 ? Math.round(n) : n.toFixed(i > 3 && n < 10 ? 2 : 1)) + ' ' + u[i];
}
const rate = n => bytes(n) + '/s';
function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`;
}
// "4 days, 3 hours" (long) or "4d 3h" (short)
function span(s, short = false) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  if (short) return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  const a = d ? [plural(d, 'day'), h && plural(h, 'hour')] : h ? [plural(h, 'hour'), m && plural(m, 'minute')] : [plural(Math.max(1, m), 'minute')];
  return a.filter(Boolean).join(' and ');
}
const runtime = s => { const h = Math.floor(s / 3600), m = Math.round(s % 3600 / 60); return h ? `${h} h ${m} min` : m ? `${m} min` : `${Math.round(s)} sec`; };
const cap1 = s => s.replace(/^(?!iP|eB)./, m => m.toUpperCase());  // a capital first letter, but iPhone stays iPhone
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hm = t => { const d = t instanceof Date ? t : new Date(t * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function when(t, time = true) {
  if (!t) return '–';
  const d = new Date(t * 1000), n = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(n) - day(d)) / 864e5), at = time ? ' ' + hm(t) : '';
  if (ago === 0) return 'Today' + at;
  if (ago === 1) return 'Yesterday' + at;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : at}`;
}
const whenL = (t, time) => when(t, time).replace(/^[TY]/, c => c.toLowerCase());  // inside a sentence
const ago = t => { const m = Math.max(0, Math.floor((Date.now() / 1000 - t) / 60)), h = Math.floor(m / 60); return m < 1 ? 'just now' : h < 1 ? `${m} min ago` : h < 24 ? `${plural(h, 'hour')} ago` : whenL(t, false); };
const agoS = s => ago(Date.now() / 1000 - s);  // from "so many seconds old"
const lvl = p => p >= 90 ? 'bad' : p >= 80 ? 'warn' : '';
const heat = t => t == null ? '' : t >= 85 ? 'bad' : t >= 75 ? 'warn' : '';
const ext = n => (n.match(/\.([^.]+)$/) || ['', ''])[1].toLowerCase();
const stem = n => n.replace(/\.[^.]+$/, '');
const trackTitle = n => stem(n).replace(/^\d{1,3}[\s.\-_]+(?=\S)/, '');
const parentOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const baseOf = p => p.slice(p.lastIndexOf('/') + 1);
const joinPath = (a, b) => [a, b].filter(Boolean).join('/');
const route = parts => '#/' + parts.map(encodeURIComponent).join('/');
const fileUrl = (share, path, inline) => 'api/files/download?' + qs(inline ? {share, path, inline: 1} : {share, path});
const thumbUrl = (share, path, v) => 'api/media/thumb?' + qs(v ? {share, path, v} : {share, path});  // v: when the file changed, so the browser can keep the picture
const NATIVE_AUDIO = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac'];
// A link with "download" keeps the page (and the music) where it is, also when Stratum runs as a home-screen app.
function download(url) { const a = document.createElement('a'); a.href = url; a.download = ''; document.body.append(a); a.click(); a.remove(); }

// ------------------------------------------------- measurements in plain words
const NUMBER = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const shortCpu = m => m.replace(/\((R|TM|tm|r)\)/g, '').replace(/^.*?((?:Core )?i\d-\w+|Ryzen.*?\d{4}\w*|Xeon.*?\w+-?\d+\w*|N\d{2,3}|Celeron \w+|Pentium \w+).*$/i, '$1').replace(/^Core /, 'Core ').replace(/ CPU.*$/, '').trim();
const shortGpu = m => m.replace(/^(NVIDIA|AMD|Intel)\s*(Corporation)?\s*/i, '').replace(/^GeForce (?=[GR]TX)/, '');
const money = (v, cur) => (v == null ? '–' : `${v.toFixed(v < 100 ? 2 : 0)} ${/^(nok|sek|dkk)$/i.test(cur) ? 'kr' : esc(cur)}`);
const tempWord = t => (t == null ? '' : t >= 85 ? 'Too hot' : t >= 75 ? 'Hot' : t >= 55 ? 'Warm' : 'Cool');
const coolScale = (t, cls = '') => `<div class="scale ${cls}"><i style="left:${clamp((t - 20) / 80 * 100, 0, 100).toFixed(1)}%"></i></div>`;
const RING = 2 * Math.PI * 42;
// One entry per disk, with the shared folders on it; the fullest first when one is running out of space.
function volumes(s) {
  const used = new Set(), vols = [];
  s.shares.forEach(sh => {
    if (sh.missing) return vols.push({key: 's' + sh.name, name: sh.name, names: [sh.name], missing: true});
    const d = s.disks.find(x => x.total === sh.total && x.free === sh.free), v = d && vols.find(x => x.disk === d);
    if (v) { v.names.push(sh.name); return; }
    if (d) used.add(d);
    vols.push({key: 's' + sh.name, names: [sh.name], disk: d, total: sh.total, free: sh.free, percent: sh.percent, sys: !!d && d.mount === '/'});
  });
  s.disks.filter(d => !used.has(d)).forEach(d => vols.push({key: d.mount, names: [d.mount === '/' ? 'System' : baseOf(d.mount) || d.mount], disk: d, total: d.total, free: d.free, percent: d.percent, sys: d.mount === '/'}));
  return vols;
}

// ------------------------------------------------------------------- films
/* What a film is called and which shelf it stands on: the same on the website and on the TV. */
const keyOf = x => x.share + '\n' + x.path;
const known = m => !!m && !!(m.poster || m.source || m.year);              // Stratum is sure what this is
const half = p => !!p && p.dur > 0 && p.pos > 15 && p.pos < p.dur * .93;   // started, not finished
const quality = i => (!i || !i.width ? '' : i.width >= 3200 ? '4K' : i.width >= 1700 ? 'Full HD' : i.width >= 1200 ? 'HD' : '');
const CAMERA = /^(dji|img|vid|mvi|gopr?|gh|gx|dsc\w?|pxl|mov|mah|clip|wp|signal|whatsapp video)[\W_]*\d{2,}/i;

// The real title when Stratum is sure; otherwise the file's own name, so ten clips from a drone don't all get the same one.
function nameVideos(items) {
  const n = new Map(), k = i => [i.folder, (i.meta || {}).title, (i.meta || {}).episode].join('\n');
  items.forEach(i => n.set(k(i), (n.get(k(i)) || 0) + 1));
  items.forEach(i => {
    const m = i.meta || {}, e = (m.episode || '').match(/^S0*(\d+)E0*(\d+)$/i);
    i.title = m.title && (known(m) || (n.get(k(i)) === 1 && !CAMERA.test(i.name))) ? m.title : stem(i.name).replace(/[._]+/g, ' ').trim();
    i.ep = e ? `Season ${e[1]}, episode ${e[2]}` : m.episode || ''; i.epn = e ? `Episode ${e[2]}` : '';
  });
  return items;
}

// Shelves follow the folders. A folder with a single film in it is not a shelf of its own: the film joins the folder above.
function shelves(items) {
  const under = new Map(), out = new Map();
  items.forEach(i => { for (let f = i.folder || ''; f; f = parentOf(f)) under.set(i.share + '/' + f, (under.get(i.share + '/' + f) || 0) + 1); });
  items.forEach(i => {
    let f = i.folder || ''; while (f && under.get(i.share + '/' + f) === 1) f = parentOf(f);
    const k = i.share + '/' + f; if (!out.has(k)) out.set(k, {key: k, share: i.share, folder: f, list: []}); out.get(k).list.push(i);
  });
  const shares = new Set(items.map(i => i.share)).size;
  return [...out.values()].map(s => {
    const p = s.folder ? s.folder.split('/') : [s.share]; let name = p.pop();
    if (/^(season|series|sesong|s)\W?\d+$/i.test(name) && p.length) name = p.pop() + ', ' + name;
    const m = s.list.map(i => i.meta || {}), tv = m.every(x => x.kind === 'tv' && x.episode);
    return {...s, name, where: [shares > 1 && s.folder ? s.share : '', ...p].filter(Boolean).join(', '), wide: tv || m.filter(x => x.poster).length < s.list.length / 2, rank: tv ? 1 : m.some(x => x.poster) ? 0 : 2};
  }).sort((a, b) => a.rank - b.rank);
}

// ------------------------------------------------------------------- icons
const SVG = {
  chart: '<path d="M4 4v14a2 2 0 0 0 2 2h14"/><path d="m8 14.5 3.6-4.4 3 2.7L20 6.5"/>',
  dash: '<rect x="3.5" y="3.5" width="7" height="9" rx="2"/><rect x="13.5" y="3.5" width="7" height="5" rx="2"/><rect x="13.5" y="11.5" width="7" height="9" rx="2"/><rect x="3.5" y="15.5" width="7" height="5" rx="2"/>',
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.1a2 2 0 0 1 1.4.6L11.4 7h7.1A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z"/>',
  video: '<rect x="2.5" y="5.5" width="13.5" height="13" rx="3"/><path d="m16 10.5 4.3-2.6a.8.8 0 0 1 1.2.7v6.8a.8.8 0 0 1-1.2.7L16 13.5"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 4v16M16 4v16M3 8h5M3 12h18M3 16h5M16 8h5M16 16h5"/>',
  audio: '<path d="M9 17.5V6.2a1 1 0 0 1 .8-1L19 3.3a1 1 0 0 1 1.2 1v11.2"/><circle cx="6.3" cy="17.5" r="2.7"/><circle cx="17.5" cy="15.5" r="2.7"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.7"/><path d="m21 15.5-4.3-4.2a1.5 1.5 0 0 0-2.1 0L6 20"/>',
  server: '<rect x="3" y="4" width="18" height="6.5" rx="2"/><rect x="3" y="13.5" width="18" height="6.5" rx="2"/><path d="M7 7.25h.01M7 16.75h.01M11 7.25h6M11 16.75h6"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.7M12 18.5v2.7M21.2 12h-2.7M5.5 12H2.8M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9M18.5 18.5l-1.9-1.9M7.4 7.4 5.5 5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  people: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5a6.5 6.5 0 0 1 13 0"/><path d="M15.5 5.3a3.5 3.5 0 0 1 0 6.4M18.2 14.2a6.5 6.5 0 0 1 3.3 5.3"/>',
  file: '<path d="M13.5 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8.5z"/><path d="M13.5 3v3.5a2 2 0 0 0 2 2H19"/>',
  subtitle: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M6.5 14.5h4M13.5 14.5h4M6.5 11h2.5M12 11h5.5"/>',
  play: '<path d="M7.5 5.3v13.4a1 1 0 0 0 1.5.9l11-6.7a1 1 0 0 0 0-1.8L9 4.4a1 1 0 0 0-1.5.9z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="4.5" width="4" height="15" rx="1.3" fill="currentColor" stroke="none"/><rect x="13.5" y="4.5" width="4" height="15" rx="1.3" fill="currentColor" stroke="none"/>',
  prev: '<path d="M11.5 6.3v11.4a.8.8 0 0 1-1.3.7L3 12.7a.9.9 0 0 1 0-1.4l7.2-5.7a.8.8 0 0 1 1.3.7zM21 6.3v11.4a.8.8 0 0 1-1.3.7l-7.2-5.7a.9.9 0 0 1 0-1.4l7.2-5.7a.8.8 0 0 1 1.3.7z" fill="currentColor" stroke="none"/>',
  next: '<path d="M12.5 6.3v11.4a.8.8 0 0 0 1.3.7l7.2-5.7a.9.9 0 0 0 0-1.4l-7.2-5.7a.8.8 0 0 0-1.3.7zM3 6.3v11.4a.8.8 0 0 0 1.3.7l7.2-5.7a.9.9 0 0 0 0-1.4L4.3 5.6a.8.8 0 0 0-1.3.7z" fill="currentColor" stroke="none"/>',
  shuffle: '<path d="M3 7h3.2a4 4 0 0 1 3.3 1.7l4.5 6.6a4 4 0 0 0 3.3 1.7H21M3 17h3.2a4 4 0 0 0 3.3-1.7M14 8.7A4 4 0 0 1 17.3 7H21M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>',
  repeat: '<path d="M17.5 3 20.5 6l-3 3M3.5 11V9.5a3.5 3.5 0 0 1 3.5-3.5h13.5M6.5 21l-3-3 3-3M20.5 13v1.5a3.5 3.5 0 0 1-3.5 3.5H3.5"/>',
  vol: '<path d="M11 5.6a.8.8 0 0 0-1.3-.6L6 8H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 16h2l3.7 3a.8.8 0 0 0 1.3-.6z" fill="currentColor"/><path d="M15 9a4.2 4.2 0 0 1 0 6M18 6a8.5 8.5 0 0 1 0 12"/>',
  mute: '<path d="M11 5.6a.8.8 0 0 0-1.3-.6L6 8H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 16h2l3.7 3a.8.8 0 0 0 1.3-.6z" fill="currentColor"/><path d="m15.5 9.5 5 5M20.5 9.5l-5 5"/>',
  x: '<path d="M17.5 6.5l-11 11M6.5 6.5l11 11"/>', check: '<path d="m5 12.8 4.5 4.5L19 7.5"/>',
  left: '<path d="m15 5-7 7 7 7"/>', right: '<path d="m9 5 7 7-7 7"/>', down: '<path d="m5 9 7 7 7-7"/>',
  rows: '<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12M4 6.5h.01M4 12h.01M4 17.5h.01"/>', grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
  more: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  upload: '<path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5M4 15v2.5A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V15"/>',
  download: '<path d="M12 4v11.5M7.5 11l4.5 4.5 4.5-4.5M4 15v2.5A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V15"/>',
  trash: '<path d="M4 6.5h16M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6M6 6.5l.8 12a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9l.8-12M10 11v5M14 11v5"/>',
  edit: '<path d="M4 20h4L19.3 8.7a1.8 1.8 0 0 0 0-2.5l-1.5-1.5a1.8 1.8 0 0 0-2.5 0L4 16z"/>',
  pick: '<circle cx="12" cy="12" r="8.5"/><path d="m8.3 12.3 2.6 2.6 4.8-5.4"/>', picks: '<circle cx="14" cy="10" r="6.5"/><path d="m11.2 10.2 2 2 3.6-4M6.1 8.6A7 7 0 1 0 15.6 18.6"/>', none: '<g/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  logout: '<path d="M10 20H6.5A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4H10M15.5 16.5 20 12l-4.5-4.5M20 12H9.5"/>',
  disk: '<path d="M5.7 5.8 3.2 13v4.5A2.5 2.5 0 0 0 5.7 20h12.6a2.5 2.5 0 0 0 2.5-2.5V13l-2.5-7.2A2.5 2.5 0 0 0 16 4.2H8a2.5 2.5 0 0 0-2.3 1.6zM3.2 13h17.6"/><path d="M7 16.6h.01M10.5 16.6h.01"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.5-5.8L20 8.5M20 4v4.5h-4.5"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m20 20-4.7-4.7"/>',
  key: '<circle cx="8" cy="15.5" r="4.5"/><path d="m11.3 12.3 8.2-8.3M16 7.5l2.5 2.5M13.5 10l1.8 1.8"/>',
  book: '<path d="M12 6.6C10.3 5.2 8 4.5 4.6 4.5a.9.9 0 0 0-.9.9v11.7c0 .5.4.9.9.9 3.4 0 5.7 .7 7.4 2.1 1.7-1.4 4-2.1 7.4-2.1.5 0 .9-.4.9-.9V5.4a.9.9 0 0 0-.9-.9c-3.4 0-5.7.7-7.4 2.1z"/><path d="M12 6.6v13.5"/>',
  cloud: '<path d="M7.2 18.5h9.9a4.1 4.1 0 0 0 .7-8.15A5.7 5.7 0 0 0 6.9 9.3a4.65 4.65 0 0 0 .3 9.2z"/>',
  tools: '<path d="M14.3 6.3a4.3 4.3 0 0 1 5-3.4l-2.5 2.5.4 1.9 1.9.4 2.5-2.5a4.3 4.3 0 0 1-5.9 4.8l-8.2 8.2a2.05 2.05 0 0 1-2.9-2.9l8.2-8.2a4.3 4.3 0 0 1 1.5-.8z"/>',
  pot: '<path d="M5 11h14v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M2.8 11h18.4M8.5 7.5c0-1.5 1.2-1.5 1.2-3M13.8 7.5c0-1.5 1.2-1.5 1.2-3"/>',
  rss: '<path d="M5 11.5a7.5 7.5 0 0 1 7.5 7.5M5 5a14 14 0 0 1 14 14"/><circle cx="6.3" cy="17.7" r="1.3" fill="currentColor"/>',
  cube: '<path d="m12 3 7.8 4.4v9.2L12 21l-7.8-4.4V7.4z"/><path d="m4.5 7.6 7.5 4.2 7.5-4.2M12 11.8V21"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  terminal: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="m6.5 9 3 3-3 3M12.5 15h5"/>',
  alert: '<path d="M10.3 4 2.8 17.3A2 2 0 0 0 4.5 20.3h15a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z"/><path d="M12 9.3v4.2M12 16.9h.01"/>',
  bell: '<path d="M6 9.5a6 6 0 0 1 12 0c0 5.5 2.5 7 2.5 7h-17s2.5-1.5 2.5-7M10 19.5a2.2 2.2 0 0 0 4 0"/>',
  shield: '<path d="M12 21.5s7.5-3.3 7.5-9.5V5.7L12 2.9 4.5 5.7V12c0 6.2 7.5 9.5 7.5 9.5z"/>',
  power: '<path d="M12 3v8.5M17.6 6.9a8 8 0 1 1-11.2 0"/>',
  apps: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><path d="M17 13.5v7M13.5 17h7"/>',
  broom: '<path d="m20 4-7.5 7.5M9.3 10.3l4.4 4.4a1 1 0 0 1 .1 1.3L11.5 19a2.5 2.5 0 0 1-2 1H3.5c2-2.5 2.5-5 3-6.5a5 5 0 0 1 1.5-3.1 1 1 0 0 1 1.3-.1zM7 20l2-3"/>',
  fan: '<circle cx="12" cy="12" r="1.9"/><path d="M12 10.1c-.4-3.6.5-7 3.4-7 2.7 0 3.3 3.5.6 5.4l-2.3 1.9M13.9 12c3.6-.4 7 .5 7 3.4 0 2.7-3.5 3.3-5.4.6L13.6 13.7M12 13.9c.4 3.6-.5 7-3.4 7-2.7 0-3.3-3.5-.6-5.4l2.3-1.9M10.1 12c-3.6.4-7-.5-7-3.4 0-2.7 3.5-3.3 5.4-.6l1.9 2.3"/>',
  cpu: '<rect x="5.5" y="5.5" width="13" height="13" rx="3"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9.5 2.5v3M14.5 2.5v3M9.5 18.5v3M14.5 18.5v3M2.5 9.5h3M2.5 14.5h3M18.5 9.5h3M18.5 14.5h3"/>',
  tv: '<rect x="2.5" y="4.5" width="19" height="12.5" rx="2.5"/><path d="M8.5 20.5h7"/>',
  tablet: '<rect x="4.5" y="3" width="15" height="18" rx="2.5"/><path d="M10.5 18h3"/>',
  moon: '<path d="M20 14.3A8.3 8.3 0 0 1 9.7 4 8.3 8.3 0 1 0 20 14.3z"/>',
  bolt: '<path d="M13 2.8 5 13.5a.6.6 0 0 0 .5 1H11l-1 6.7 8-10.7a.6.6 0 0 0-.5-1H12z"/>',
  wifi: '<path d="M3 9.5a13 13 0 0 1 18 0M6.2 13a8.5 8.5 0 0 1 11.6 0M9.3 16.3a4 4 0 0 1 5.4 0M12 19.5h.01"/>',
  full: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  small: '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>',
  pip: '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><rect x="12" y="11.5" width="7" height="5" rx="1.2" fill="currentColor"/>',
  airplay: '<path d="M6 17H5a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 5 4h14a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 19 17h-1"/><path d="m12 14.5 5 6H7z"/>',
  back10: '<path d="M4.5 12.5A7.5 7.5 0 1 0 12 5H8M10.5 2.3 7.7 5l2.8 2.7"/><text x="12" y="15.4" font-size="7.6" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text>',
  fwd10: '<path d="M19.5 12.5A7.5 7.5 0 1 1 12 5h4M13.5 2.3 16.3 5l-2.8 2.7"/><text x="12" y="15.4" font-size="7.6" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.7 18.5h2.6"/>',
  computer: '<rect x="2.5" y="4" width="19" height="12.5" rx="2.5"/><path d="M12 16.5v4M8 20.5h8"/>',
  printer: '<path d="M7 8.5v-4A1.5 1.5 0 0 1 8.5 3h7A1.5 1.5 0 0 1 17 4.5v4M7 17H5.5A2.5 2.5 0 0 1 3 14.5V11a2.5 2.5 0 0 1 2.5-2.5h13A2.5 2.5 0 0 1 21 11v3.5a2.5 2.5 0 0 1-2.5 2.5H17"/><rect x="7" y="14" width="10" height="7" rx="1.5"/>',
  speaker: '<rect x="6" y="2.5" width="12" height="19" rx="3"/><circle cx="12" cy="14.5" r="3.2"/><path d="M12 7h.01"/>',
  console: '<path d="M7.5 7h9a5 5 0 0 1 4.9 4l.9 4.6a2.6 2.6 0 0 1-4.5 2.2L16 15.5H8l-1.8 2.3a2.6 2.6 0 0 1-4.5-2.2l.9-4.6A5 5 0 0 1 7.5 7z"/><path d="M8.5 9.8v3.4M6.8 11.5h3.4M15.5 10h.01M17.5 12.5h.01"/>',
  watch: '<rect x="6.5" y="6.5" width="11" height="11" rx="3.2"/><path d="M9 6.5 9.6 3h4.8l.6 3.5M9 17.5l.6 3.5h4.8l.6-3.5"/>',
  home: '<path d="m3.5 11.5 7.5-6.6a1.5 1.5 0 0 1 2 0l7.5 6.6M5.5 9.8v8.7A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V9.8M10 20v-5h4v5"/>',
  router: '<rect x="3" y="13" width="18" height="7" rx="2.2"/><path d="M7 16.5h.01M10.5 16.5h.01M17 13V9.5M13.8 6.6a4.5 4.5 0 0 1 6.4 0M15.4 3.9a7.4 7.4 0 0 1 3.2 0"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
  pulse: '<path d="M2.5 12.5H7l2.5-6.5 4.5 12 2.5-5.5h5"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.3 0 2-.9 2-2 0-1.3-1-1.6-1-2.8a2 2 0 0 1 2-2h2a4 4 0 0 0 4-4C21 6 17 3 12 3z"/><path d="M7.5 12h.01M9.5 7.8h.01M14.5 7.5h.01"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="3"/><path d="M15.5 8.5v-2a3 3 0 0 0-3-3h-6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h2"/>',
  chip: '<rect x="3" y="7" width="18" height="10" rx="2.5"/><path d="M7 11.5h4M15 12h2"/>',
  eject: '<path d="m12 5 7 8H5zM5 18h14"/>',
  temp: '<path d="M14.5 13.6V5.5a2.5 2.5 0 0 0-5 0v8.1a4.5 4.5 0 1 0 5 0z"/><path d="M12 9.5v7.8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2M12 19.2v2M21.2 12h-2M4.8 12h-2M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4M18.5 18.5l-1.4-1.4M6.9 6.9 5.5 5.5"/>',
};
const MARK = '<svg class="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path class="m3" d="m3 16.5 9 4.5 9-4.5" opacity=".5"/><path class="m2" d="m3 12 9 4.5 9-4.5" opacity=".8"/><path class="m1" d="M12 3 21 7.5 12 12 3 7.5z" fill="currentColor" fill-opacity=".9"/></svg>';
const icon = (n, cls = '') => `<span class="ico ${cls}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${SVG[n] || SVG.file}</svg></span>`;
const kindIcon = k => ({dir: 'folder', video: 'film', audio: 'audio', image: 'image', subtitle: 'subtitle'}[k] || 'file');
const FOLD = '<svg class="fold" viewBox="0 0 48 40" aria-hidden="true"><path class="a" d="M3 9a5 5 0 0 1 5-5h9.6a5 5 0 0 1 3.6 1.5l2.3 2.4a3 3 0 0 0 2.1.9H40a5 5 0 0 1 5 5v17a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z"/><path class="b" d="M3 16.5A4.5 4.5 0 0 1 7.5 12h33a4.5 4.5 0 0 1 4.5 4.5V31a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z"/></svg>';
const DOCS = {pdf: 'red', zip: 'amber', rar: 'amber', '7z': 'amber', gz: 'amber', tar: 'amber', iso: 'amber', xls: 'green', xlsx: 'green', csv: 'green', ods: 'green', doc: 'blue', docx: 'blue', odt: 'blue', txt: 'grey', md: 'grey'};
const docIcon = n => { const x = ext(n); return `<svg class="doc ${DOCS[x] || 'grey'}" viewBox="0 0 36 44" aria-hidden="true"><path class="p" d="M5 6a4 4 0 0 1 4-4h13.5L31 10.5V38a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path class="f" d="M22.5 2v5.5a3 3 0 0 0 3 3H31z"/><rect class="l" x="5" y="25" width="26" height="11"/><text x="18" y="33.6" text-anchor="middle">${esc(x.slice(0, 4).toUpperCase())}</text></svg>`; };
const SPIN = '<span class="spin" aria-hidden="true"></span>';

// ---------------------------------------------------------------- requests
const LOST = 'Can’t reach the server. Is it on, and are you on the same network?';
class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
async function api(path, {method = 'GET', body} = {}) {
  const opts = {method, headers: {}};
  if (method !== 'GET') opts.headers['X-Stratum'] = '1';
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(path, opts); } catch (e) { throw new ApiError(LOST, 0); }
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text();
  if (r.status === 401 && path !== 'api/login' && path !== 'api/account/password') { boot(); throw Object.assign(new ApiError('Signed out', 401), {out: true}); }
  if (!r.ok) throw new ApiError(data.error || r.statusText, r.status);
  return data;
}
const post = (path, body = {}) => api(path, {method: 'POST', body});
// An error in plain words. A fault in the page's own code goes to the browser's console, not to the person.
const said = e => { if (e && (e.status !== undefined || e.constructor === Error)) return e.message; console.error(e); return 'Something went wrong in the page. Try again, or reload it.'; };
const fail = e => { if (e.out) return; if (e.message === LOST && $('#off')) shake($('#off')); else toast(said(e), true); };  // the red pill on top says it already

// ------------------------------------------------------------------ motion
/* One set of springs for the whole site. They are the curves iOS uses, written as CSS linear() so the
   browser can run them off the main thread. Everything calms down when the system asks for less motion. */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width: 820px), (max-height: 500px)');
const LIN = !!(window.CSS && CSS.supports && CSS.supports('(transition-timing-function:linear(0,1)) and (not ((font:-apple-system-body) or (-webkit-nbsp-mode:space)))'));  // see themes.css
const SPRING = {
  smooth: {duration: 560, easing: LIN ? 'linear(0,0.006 1.2%,0.022 2.5%,0.083 5.2%,0.164 8%,0.462 17.2%,0.553 20.5%,0.633 23.8%,0.701 27%,0.762 30.5%,0.815 34.2%,0.858 38%,0.897 42.5%,0.927 47.2%,0.951 52.8%,0.97 59%,0.991 74%,1)' : 'cubic-bezier(.22,1,.36,1)'},
  snappy: {duration: 480, easing: LIN ? 'linear(0,0.005 1.2%,0.024 2.8%,0.054 4.2%,0.099 6%,0.192 9%,0.529 18.8%,0.626 22%,0.705 25%,0.773 28%,0.833 31.2%,0.882 34.5%,0.923 38%,0.955 41.8%,0.98 46%,0.996 50.5%,1.007 55.8%,1.011 66.5%,1)' : 'cubic-bezier(.2,1,.3,1)'},
  bouncy: {duration: 640, easing: LIN ? 'linear(0,0.008 1.2%,0.029 2.5%,0.062 3.8%,0.113 5.2%,0.229 8%,0.493 13.5%,0.607 16%,0.719 18.8%,0.807 21.2%,0.881 23.8%,0.945 26.5%,0.993 29.2%,1.026 32%,1.056 36.5%,1.063 41.5%,1.055 46.5%,1.015 60.8%,1.002 68.8%,0.996 80.2%,1)' : 'cubic-bezier(.3,1.4,.5,1)'},
  quick: {duration: 180, easing: 'cubic-bezier(.3,0,.2,1)'},
};
// Animate, and answer with a promise that always settles (also when the element goes away).
function anim(el, frames, how = 'snappy', extra = {}) {
  if (!el || !el.animate) return Promise.resolve();
  let o = {fill: 'backwards', ...(typeof how === 'string' ? SPRING[how] : how), ...extra};
  if (calm.matches) {
    const list = Array.isArray(frames) ? frames.map(({opacity}) => (opacity === undefined ? {} : {opacity})) : 'opacity' in frames ? {opacity: frames.opacity} : null;
    if (!list || (Array.isArray(list) && !list.some(f => 'opacity' in f))) return Promise.resolve();
    frames = list; o = {fill: o.fill, duration: 120, easing: 'linear'};
  }
  const a = el.animate(frames, o), end = a.effect.getComputedTiming().endTime;
  if (isFinite(end)) setTimeout(() => { if (a.playState === 'running') a.finish(); }, end + 1500);   // with the TV off nothing is drawn, and it would never end
  return Object.assign(a.finished.catch(() => {}), {animation: a});
}
// Close a row or card: it fades while the ones below move up.
async function collapse(el) {
  if (!el || !el.isConnected) return;
  const s = getComputedStyle(el), h = el.offsetHeight, gap = parseFloat(getComputedStyle(el.parentElement).rowGap) || 0;
  el.style.overflow = 'hidden'; el.style.pointerEvents = 'none';
  await anim(el, [{height: h + 'px', opacity: 1, marginBottom: s.marginBottom, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, transform: 'none'},
    {height: '0px', opacity: 0, marginBottom: -gap + 'px', paddingTop: '0px', paddingBottom: '0px', transform: 'scale(.96)'}], 'smooth', {fill: 'both'});
  el.remove();
}
const shake = el => sound('bad') || anim(el, {transform: [0, -9, 8, -6, 5, -3, 0].map(x => `translateX(${x}px)`)}, {duration: 420, easing: 'ease-in-out'});

// Change what's inside an element, keeping everything that stayed the same: bars glide to their new width,
// the row under your finger stays put, and nothing blinks. Give rows a data-key to recognise them when they move.
function morph(el, html) {
  if (!el || el._html === html) return false;
  el._html = html;
  const t = document.createElement('template'); t.innerHTML = html;
  morphKids(el, t.content);
  return true;
}
function morphKids(a, b) {
  const keyed = new Map();
  for (const c of a.children) if (c.dataset.key) keyed.set(c.dataset.key, c);
  let cur = a.firstChild;
  for (const n of [...b.childNodes]) {
    const key = n.nodeType === 1 && n.dataset ? n.dataset.key : '';
    let m = key ? keyed.get(key) : cur;
    if (!key) while (m && m.nodeType === 1 && m.dataset && m.dataset.key) m = m.nextSibling;
    if (m && m.nodeType === n.nodeType && m.nodeName === n.nodeName && (m.nodeType !== 1 || (m.id || '') === (n.id || ''))) {
      if (m === cur) cur = cur.nextSibling; else a.insertBefore(m, cur);
      if (n.nodeType !== 1) { if (m.nodeValue !== n.nodeValue) m.nodeValue = n.nodeValue; continue; }
      for (const {name, value} of [...n.attributes]) if (m.getAttribute(name) !== value) {
        m.setAttribute(name, value);
        if (name === 'value' && m !== document.activeElement) m.value = value;
      }
      for (const {name} of [...m.attributes]) if (!n.hasAttribute(name) && name !== 'data-live') m.removeAttribute(name);
      if (m.nodeName === 'INPUT' && m !== document.activeElement && m.checked !== n.checked) m.checked = n.checked;
      if (!('live' in m.dataset)) morphKids(m, n);
      if (m.nodeName === 'SELECT' && m !== document.activeElement && m.value !== n.value) m.value = n.value;
    } else {
      a.insertBefore(n, cur);
    }
  }
  while (cur) { const nx = cur.nextSibling; cur.remove(); cur = nx; }
}

// A number that glides to its new value.
const NUMS = new Set();
// Not on a phone, where every step means drawing that part of the page again.
function num(el, v, fmt = x => String(Math.round(x))) {
  if (!el) return;
  if (v == null || !isFinite(v)) { NUMS.delete(el); el._v = undefined; el.textContent = '–'; return; }
  if (!el._eye && !phone.matches) { el._eye = true; onSight(el, on => { el._off = !on; }); }
  if (el._v === undefined || el._off || phone.matches || calm.matches || document.hidden) { NUMS.delete(el); el._v = v; el.textContent = fmt(v); return; }
  el._t = {from: el._v, to: v, at: performance.now(), fmt};
  if (!NUMS.size) requestAnimationFrame(numFrame);
  NUMS.add(el);
}
function numFrame(now) {
  NUMS.forEach(el => {
    const t = el._t, k = clamp((now - t.at) / 900, 0, 1);
    el._v = t.from + (t.to - t.from) * (1 - Math.pow(1 - k, 3));
    const s = t.fmt(k === 1 ? t.to : el._v);
    if (el.textContent !== s) el.textContent = s;
    if (k === 1 || !el.isConnected) NUMS.delete(el);
  });
  if (NUMS.size) requestAnimationFrame(numFrame);
}

/* The soft colours behind a film, an album and the music. A blur this wide is worked out anew for every frame on a phone, so
   there the picture is made soft once: shrunk to a handful of dots, coloured like the CSS filter does it, and drawn large again. */
function haze(i) {
  const box = i.parentElement, W = box.clientWidth, H = box.clientHeight; if (!W || !H || !i.naturalWidth) return;
  const cv = (w, h, from) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; if (from) x.drawImage(from, 0, 0, w, h); return c; };
  const n = 6, m = Math.max(3, Math.round(n * H / W)), k = Math.max(W / i.naturalWidth, H / i.naturalHeight) * 1.3, sw = W / k, sh = H / k;
  let c = cv(n * 16, m * 16); c.getContext('2d').drawImage(i, (i.naturalWidth - sw) / 2, (i.naturalHeight - sh) / 2, sw, sh, 0, 0, n * 16, m * 16);
  for (let f = 8; f; f >>= 1) c = cv(n * f, m * f, c);
  const x = c.getContext('2d'), d = x.getImageData(0, 0, n, m), p = d.data, s = 1.7, l = parseFloat(getComputedStyle(i).getPropertyValue('--back-l')) || .6;
  for (let q = 0; q < p.length; q += 4) { const g = .213 * p[q] + .715 * p[q + 1] + .072 * p[q + 2]; for (let e = 0; e < 3; e++) p[q + e] = clamp(g + (p[q + e] - g) * s, 0, 255) * l; }
  x.putImageData(d, 0, 0);
  for (let f = 2; f <= 32; f <<= 1) c = cv(n * f, m * f, c);
  i.dataset.haze = ''; i.src = c.toDataURL();
}
// Pictures fade in when they arrive; ones the browser already has are simply there. Broken ones go away.
let DRAWN = 0;  // when the current page was drawn
document.addEventListener('load', e => {
  const i = e.target;
  if (phone.matches && i.tagName === 'IMG' && i.dataset.haze === undefined && i.matches('.f-back>img:not(.f-still),.np-b>img')) return haze(i);
  if (i.tagName !== 'IMG') return;
  if (performance.now() - DRAWN < 140) i.classList.add('now');
  i.classList.add('in');
}, true);
document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && 'hide' in e.target.dataset) e.target.remove(); }, true);

// ------------------------------------------------------------ small messages
let TOAST = null;
function toast(msg, bad = false) {
  sound(bad ? 'bad' : 'ok');
  let box = $('#toasts');
  if (!box) {
    box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
    if ('popover' in box) box.popover = 'manual';
    document.body.append(box);
  }
  if (box.showPopover) try { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } catch (e) {}  // stay above open dialogs
  const now = TOAST, life = () => clamp(1600 + msg.length * 62, 2600, 7000) + (bad ? 1800 : 0);
  if (now && now.msg === msg && now.el.isConnected) {  // said again: a small nod instead of a second one
    anim(now.el, [{transform: 'scale(1)'}, {transform: 'scale(1.05)'}, {transform: 'scale(1)'}], {duration: 320, easing: 'ease-out'});
    clearTimeout(now.t); now.t = setTimeout(now.leave, life()); return;
  }
  if (now) now.leave();
  const t = document.createElement('button'), me = TOAST = {msg, el: t, t: 0, gone: false};
  t.type = 'button'; t.className = 'toast' + (bad ? ' bad' : ''); t.innerHTML = `${icon(bad ? 'alert' : 'check')}<span></span>`;
  t.lastChild.textContent = msg; box.append(t);
  anim(t, [{opacity: 0, transform: 'translateY(-26px) scale(.86)'}, {opacity: 1, transform: 'none'}], 'bouncy');
  me.leave = () => { if (me.gone) return; me.gone = true; clearTimeout(me.t); if (TOAST === me) TOAST = null; anim(t, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(-14px) scale(.94)'}], 'quick', {fill: 'both'}).then(() => t.remove()); };
  t.onclick = me.leave; me.t = setTimeout(me.leave, life());
}

// ----------------------------------------------------------------- dialogs
/* A window on computers, a sheet from below on phones (drag it down to close). Built on <dialog>, so the
   keyboard stays inside it, Escape closes it and screen readers announce it. */
// `from`: the window grows out of that element and goes back into it (not for sheets).
function modal(html, {cls = '', onClose, from} = {}) {
  const d = document.createElement('dialog');
  d.className = 'dlg ' + cls;
  d.innerHTML = `<div class="grab" aria-hidden="true"></div><div class="dlg-in">${html}</div>`;
  const h = $('h2', d); if (h) { h.id = 'dlg-' + Math.random().toString(36).slice(2); d.setAttribute('aria-labelledby', h.id); }
  document.body.append(d); sound('open');
  let open = true;
  const off = () => {
    if (phone.matches) return 'translateY(calc(100% + 24px))';
    const a = from && from.isConnected && from.getBoundingClientRect(), b = a && d.getBoundingClientRect(); if (!a || !a.width || !b.width) return 'scale(.94)';
    return `translate(${a.left + a.width / 2 - b.left - b.width / 2}px,${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${clamp(a.width / b.width, .3, 1).toFixed(3)})`;
  };
  d.done = async v => {
    if (!open) return; open = false; sound('close');
    d.classList.add('out');
    const y = new DOMMatrix(getComputedStyle(d).transform).m42;
    await anim(d, phone.matches ? [{transform: `translateY(${y}px)`}, {transform: off()}] : [{opacity: 1, transform: 'none'}, {opacity: 0, transform: from ? off() : 'scale(.97)'}],
      phone.matches ? {duration: 260, easing: 'cubic-bezier(.4,0,.7,.4)'} : {duration: from ? 210 : 140, easing: 'ease-in'}, {fill: 'both'});
    if (d.open) d.close();
    d.remove(); if (vv) vv.removeEventListener('resize', keys);
    if (onClose) onClose(v);
  };
  d.addEventListener('cancel', e => { e.preventDefault(); d.done(null); });
  d.addEventListener('close', () => d.done(null));
  let down = null;
  d.addEventListener('pointerdown', e => { down = e.target; });
  d.addEventListener('click', e => { if ((e.target === d && down === d) || e.target.closest('[data-close]')) d.done(null); });
  // keep the sheet above the on-screen keyboard
  const vv = window.visualViewport, keys = () => d.style.setProperty('--kb', Math.max(0, innerHeight - vv.height - vv.offsetTop) + 'px');
  if (vv) vv.addEventListener('resize', keys);
  dragDown(d, $('.grab', d), () => d.done(null));
  d.showModal();
  const first = $('[autofocus]', d) || (phone.matches ? null : $('input:not([type=hidden]):not([type=checkbox]),select,button.primary,button.red', d));
  if (first) first.focus({preventScroll: true}); else { d.tabIndex = -1; d.focus({preventScroll: true}); }
  anim(d, phone.matches ? [{transform: off()}, {transform: 'none'}] : [{opacity: 0, transform: off()}, {opacity: 1, transform: 'none'}], phone.matches ? 'smooth' : 'snappy');
  return d;
}
function dragDown(el, handle, close) {
  if (!handle) return;
  let y0 = null, y = 0, last = 0, v = 0;
  handle.addEventListener('pointerdown', e => { if (!phone.matches) return; y0 = e.clientY; y = v = 0; last = e.timeStamp; handle.setPointerCapture(e.pointerId); });
  handle.addEventListener('pointermove', e => {
    if (y0 === null) return;
    const n = e.clientY - y0, dt = e.timeStamp - last; if (dt > 0) v = (n - y) / dt; last = e.timeStamp;
    y = n; el.style.transform = `translateY(${y > 0 ? y : y / 6}px)`;
  });
  const end = () => {
    if (y0 === null) return; y0 = null;
    const from = el.style.transform; el.style.transform = '';
    if (y > 110 || v > .6) { el.style.transform = from; close(); } else anim(el, [{transform: from || 'none'}, {transform: 'none'}], 'bouncy');
  };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
}

/* Ask one question. Answers with the filled-in values, or null when it was cancelled.
   With `run`, the dialog stays open until the work is done, and shows what went wrong right there. */
/* Copy buttons: <button data-copy="text">. The clipboard itself only works on https, so there is a second way. */
async function copyText(t) {
  try { if (navigator.clipboard && isSecureContext) { await navigator.clipboard.writeText(t); return true; } } catch (e) {}
  const a = document.createElement('textarea'); a.value = t; a.readOnly = true; a.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  ([...$$('dialog[open]')].pop() || document.body).append(a); a.select(); a.setSelectionRange(0, t.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
  a.remove(); return ok;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]'); if (!b || b._t) return;
  const old = b.innerHTML, ok = await copyText(b.dataset.copy);
  if (!ok) return toast('Copying didn’t work. Select the text and copy it yourself.', true);
  b.style.minWidth = b.offsetWidth + 'px'; b.innerHTML = icon('check') + (b.textContent.trim() ? '<span>Copied</span>' : '');
  b._t = setTimeout(() => { b.innerHTML = old; b._t = 0; }, 1600);
});

/* extra: {label, run} is a quiet red button on the left, for deleting the thing the dialog is about. after: html below the fields. */
function ask({title, text = '', html = '', after = '', ok = 'OK', cancel = 'Cancel', danger = false, fields = [], run, ic = '', extra}) {
  return new Promise(resolve => {
    let result = null;
    const field = f => f.type === 'switch' ? toggle(f.name, f.label, f.value, f.note) :
      `<label class="field"><span>${esc(f.label)}</span>${f.type === 'select' ? `<select name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : `<input type="${f.type || 'text'}" name="${f.name}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" ${f.required === false ? '' : 'required'} ${f.min ? `minlength="${f.min}"` : ''} ${f.max ? `maxlength="${f.max}"` : ''} autocomplete="${f.auto || 'off'}" autocapitalize="off" spellcheck="false" ${f === fields[0] ? 'autofocus' : ''}>`}
        ${f.note ? `<small>${f.note}</small>` : ''}</label>`;
    const d = modal(`${ic ? `<div class="dlg-ic ${danger ? 'bad' : ''}">${icon(ic)}</div>` : ''}<h2>${esc(title)}</h2>${text ? `<p>${esc(text).replace(/\n/g, '<br>')}</p>` : ''}
      <form class="form" novalidate>${html}${fields.map(field).join('')}${after}<div class="dlg-err" role="alert" hidden></div>
      <div class="dlg-acts">${extra ? `<button type="button" class="clear soft-red dlg-x">${esc(extra.label)}</button>` : ''}${cancel ? `<button type="button" data-close>${esc(cancel)}</button>` : ''}<button type="submit" class="${danger ? 'red' : 'primary'}">${esc(ok)}</button></div></form>`, {onClose: () => resolve(result)});
    const f = $('form', d), err = $('.dlg-err', d), go = $('[type=submit]', d);
    if (extra) $('.dlg-x', d).onclick = () => { d.done(); extra.run(); };
    if (fields[0] && fields[0].pick != null) { const i = $('input', f); i.focus(); i.setSelectionRange(0, fields[0].pick); }
    const wrong = (msg, at) => { err.textContent = msg; err.hidden = false; shake(go.parentElement); if (at) at.focus(); };
    f.onsubmit = async e => {
      e.preventDefault();
      const bad = f.querySelector(':invalid');
      if (bad) return wrong(bad.type === 'checkbox' ? 'Tick the box to continue.' : bad.validity.tooShort ? `Use at least ${bad.minLength} characters.` : 'Fill this in first.', bad);
      const v = Object.fromEntries([...new FormData(f)]); $$('input[type=checkbox]', f).forEach(c => { v[c.name] = c.checked; });
      if (!run) { result = v; return d.done(); }
      err.hidden = true; go.disabled = true; go.classList.add('busy');
      try { const r = await run(v); result = r === undefined ? v : r; sound('ok'); d.done(); }
      catch (x) { go.disabled = false; go.classList.remove('busy'); if (!x.out) wrong(said(x)); else d.done(); }
    };
  });
}
const sure = (title, text, ok, danger = true, run) => ask({title, text, ok, danger, run});
// A list where one line is chosen: [[value, title, note], …]
const options = (name, list, on) => `<div class="opts" role="radiogroup" data-opts="${name}">${list.map(([v, t, n]) => `<button type="button" class="clear opt" role="radio" aria-checked="${v === on}" data-v="${esc(v)}"><span class="grow"><b>${t}</b>${n ? `<small>${n}</small>` : ''}</span>${icon('check')}</button>`).join('')}</div>`;
const toggle = (name, label, on, note = '', attrs = '') => `<label class="sw"><span><b>${label}</b>${note ? `<small>${note}</small>` : ''}</span><input type="checkbox" role="switch" name="${name}" ${on ? 'checked' : ''} ${attrs}></label>`;

/* A menu: next to what you pressed on a computer, from below on a phone. items: [{label, ic, danger, run}] or null for a gap. */
function menu(at, items, title = '') {
  const d = document.createElement('dialog');
  d.className = 'menu'; d.setAttribute('aria-label', title || 'Actions');
  d.innerHTML = `${title ? `<div class="menu-h">${esc(title)}</div>` : ''}<div class="menu-l" role="menu">${items.map((x, i) => x ? `<button type="button" role="menuitem" data-i="${i}" class="${x.danger ? 'bad' : ''}">${x.ic || !x.note ? icon(x.ic || 'file') : ''}<span>${esc(x.label)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span></button>` : '<hr>').join('')}</div><button type="button" class="menu-x">Cancel</button>`;
  document.body.append(d); sound('open');
  let open = true;
  const close = async f => {
    if (!open) return; open = false; d.classList.add('out'); if (!f) sound('close');
    await anim(d, phone.matches ? [{transform: 'none'}, {transform: 'translateY(110%)'}] : [{opacity: 1}, {opacity: 0}], {duration: phone.matches ? 220 : 110, easing: 'ease-in'}, {fill: 'both'});
    if (d.open) d.close(); d.remove(); if (f) f();
  };
  d.addEventListener('cancel', e => { e.preventDefault(); close(); });
  d.addEventListener('close', () => close());
  d.onclick = e => { const b = e.target.closest('[data-i]'); if (b) close(items[+b.dataset.i].run); else if (e.target === d || e.target.closest('.menu-x')) close(); };
  d.onkeydown = e => {
    const k = {ArrowDown: 1, ArrowUp: -1}[e.key]; if (!k) return;
    e.preventDefault(); const l = $$('[role=menuitem]', d), i = l.indexOf(document.activeElement); l[(i + k + l.length) % l.length].focus();
  };
  d.showModal();
  if (!phone.matches) {
    const r = at.getBoundingClientRect(), w = d.offsetWidth, h = d.offsetHeight, up = r.bottom + h + 12 > innerHeight && r.top > h;
    const x = clamp(r.right - w, 10, innerWidth - w - 10);
    d.style.left = x + 'px'; d.style.top = (up ? r.top - h - 6 : Math.min(r.bottom + 6, innerHeight - h - 10)) + 'px';
    d.style.transformOrigin = `${clamp(r.left + r.width / 2 - x, 0, w)}px ${up ? '100%' : '0'}`;
  }
  anim(d, phone.matches ? [{transform: 'translateY(110%)'}, {transform: 'none'}] : [{opacity: 0, transform: 'scale(.86)'}, {opacity: 1, transform: 'none'}], phone.matches ? 'smooth' : 'snappy');
}

// ---------------------------------------------------------------- controls
/* Segmented control: the marker slides to what you pick. seg('range', [['day','24 hours'],…], 'day') */
const seg = (name, list, on, label = '') => `<div class="seg" data-seg="${name}" role="group" aria-label="${esc(label || name)}"><i></i>${list.map(([v, l]) =>
  `<button type="button" data-v="${esc(v)}" class="${v === on ? 'on' : ''}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`;
const segSizes = window.ResizeObserver ? new ResizeObserver(l => l.forEach(e => segPlace(e.target, false))) : null;
function segPlace(s, glide = true) {
  const b = $('.on', s), t = s.firstElementChild; if (!b || !t) return;
  t.style.transition = glide && s._w ? '' : 'none';
  t.style.width = b.offsetWidth + 'px'; t.style.transform = `translateX(${b.offsetLeft}px)`;
  if (b.offsetWidth) s._w = 1;
  if (s.scrollWidth > s.clientWidth + 1) s.scrollTo({left: b.offsetLeft - (s.clientWidth - b.offsetWidth) / 2, behavior: glide && !calm.matches ? 'smooth' : 'auto'});
}
function segs(root, pick) {
  $$('.seg', root).forEach(s => {
    segPlace(s, false); if (segSizes) segSizes.observe(s);
    s.onclick = e => {
      const b = e.target.closest('button'); if (!b || b.classList.contains('on')) return;
      $$('button', s).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      segPlace(s); pick(b.dataset.v, s.dataset.seg);
    };
  });
}

// Short explanations on hover, focus or touch: data-tip="text"
(() => {
  let box = null, on = null;
  const hide = () => { on = null; if (box) box.classList.remove('show'); };
  const show = el => {
    if (!box) { box = document.createElement('div'); box.id = 'tip'; box.setAttribute('role', 'tooltip'); document.body.append(box); }
    on = el; box.textContent = el.dataset.tip; box.classList.add('show');
    const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, up = r.top > h + 14;
    box.style.transform = `translate(${Math.round(clamp(r.left + r.width / 2 - w / 2, 8, innerWidth - w - 8))}px,${Math.round(up ? r.top - h - 8 : r.bottom + 8)}px)`;
  };
  const over = e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t) { if (t !== on) show(t); } else if (on) hide(); };
  document.addEventListener('pointerover', over); document.addEventListener('pointerdown', over); document.addEventListener('focusin', e => { if (e.target.matches('[data-tip]:focus-visible')) show(e.target); });
  document.addEventListener('focusout', hide); window.addEventListener('scroll', hide, {passive: true, capture: true}); window.addEventListener('hashchange', hide);
})();

// ------------------------------------------------------------- live graphs
// Tells when something comes on the screen or leaves it, so nothing moves where nobody can see it.
// Safari can't tell it for parts of a drawing, so there the box around the drawing is watched.
const WATCH = new WeakMap(), eye = window.IntersectionObserver && new IntersectionObserver(l => l.forEach(e => { (WATCH.get(e.target) || []).forEach(f => f(e.isIntersecting)); if (!e.target.isConnected) eye.unobserve(e.target); }), {rootMargin: '40px'});
const onSight = (el, f) => { while (el instanceof SVGElement && el.parentElement) el = el.parentElement; if (eye) { WATCH.set(el, [...(WATCH.get(el) || []), f]); eye.unobserve(el); eye.observe(el); } };
/* A graph that keeps moving, like a heart monitor: every new measurement slides in from the right while the line
   is drawn as one smooth curve. The browser moves the finished drawing, so it costs next to nothing.
   live(box, {colors, max}) → {set(lists, seq)}; `seq` counts the server's measurements, so none is missed or drawn twice. */
let LIVE_ID = 0;
function live(box, {colors, max = 0, every = 2000, floor = 1}) {
  const id = 'lv' + (++LIVE_ID);
  box.classList.add('live'); box.dataset.live = '';
  box.innerHTML = `<div class="lv-c"><div class="lv-m"><svg aria-hidden="true"></svg></div></div>${colors.map(c => `<i class="lv-d" style="color:${c};opacity:0"></i>`).join('')}`;
  const move = $('.lv-m', box), svg = $('svg', box), dots = $$('.lv-d', box);
  let N = -1, lists = [], run = null, top = max || floor, last = null, away = false;
  const slopes = v => {  // no overshoot: the curve never shows a value that wasn't measured
    const d = v.slice(1).map((y, i) => y - v[i]), m = v.map((_, i) => i === 0 ? d[0] || 0 : i === v.length - 1 ? d[i - 1] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
    d.forEach((k, i) => { if (!k) { m[i] = m[i + 1] = 0; return; } const a = m[i] / k, b = m[i + 1] / k, s = Math.hypot(a, b); if (s > 3) { m[i] = 3 * a / s * k; m[i + 1] = 3 * b / s * k; } });
    return m;
  };
  const draw = (seq, jump) => {
    const W = move.clientWidth, H = box.clientHeight; if (!W || !H || !lists[0] || lists[0].length < 3) return;
    const n = 60, dx = W / (n - 4), pad = 5, now = performance.now();
    const peak = max || Math.max(floor, ...lists.flat()) * 1.12, scale = max || (peak > top || peak < top * .55 ? peak : top);
    // Where the drawing is right now, counted in measurements. It stays about one and a half behind the newest one,
    // so it never has to stop and wait when an answer comes a little late, and catches up gently when two come at once.
    let at = run && !jump ? run.from + (run.to - run.from) * clamp((now - run.t) / run.ms, 0, 1) : seq - 2.5;
    const to = seq - 1; if (to - at > 4 || at > to || calm.matches) at = calm.matches ? to : to - 1.5;
    const lag = to - at, ms = calm.matches ? 1 : Math.max(50, every * lag / clamp(1 + (lag - 1.5) * .3, .85, 1.6));
    const X = (i, len) => W - (len - 2 - i) * dx, Y = v => H - pad - Math.min(v / scale, 1) * (H - pad * 2 - 3);
    let out = '<defs>' + colors.map((c, k) => `<linearGradient id="${id}-${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${c};stop-opacity:.34"/><stop offset="1" style="stop-color:${c};stop-opacity:0"/></linearGradient>`).join('') + '</defs>';
    const seen = [];
    lists.forEach((v, k) => {
      const m = slopes(v), L = v.length, p = v.map((y, i) => [X(i, L), Y(y)]), s = m.map(q => -q / scale * (H - pad * 2 - 3));
      let path = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
      for (let i = 1; i < L; i++) path += `C${(p[i - 1][0] + dx / 3).toFixed(1)} ${(p[i - 1][1] + s[i - 1] / 3).toFixed(1)} ${(p[i][0] - dx / 3).toFixed(1)} ${(p[i][1] - s[i] / 3).toFixed(1)} ${p[i][0].toFixed(1)} ${p[i][1].toFixed(1)}`;
      if (k === 0) out += `<path d="${path}L${p[L - 1][0].toFixed(1)} ${H}L${p[0][0].toFixed(1)} ${H}z" fill="url(#${id}-${k})"/>`;
      out += `<path d="${path}" fill="none" style="stroke:${colors[k]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      // height of the line at the right edge while it moves, for the dot
      const f = []; for (let q = 0; q <= 20; q++) { const g = at + (to - at) * q / 20, i = clamp(Math.floor(g - seq + L - 1), 0, L - 2), t = clamp(g - seq + L - 1 - i, 0, 1), t2 = t * t, t3 = t2 * t;
        f.push((2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * s[i] + (3 * t2 - 2 * t3) * p[i + 1][1] + (t3 - t2) * s[i + 1]); }
      seen.push(f);
    });
    svg.setAttribute('width', W + dx * 3); svg.setAttribute('height', H); svg.innerHTML = out;
    const o = {duration: ms, easing: 'linear', fill: 'both'};
    move.animate([{transform: `translateX(${((to - at) * dx).toFixed(2)}px)`}, {transform: 'translateX(0)'}], o);
    if (top !== scale && last && !calm.matches) svg.animate([{transform: `scaleY(${scale / top})`}, {transform: 'none'}], {...SPRING.smooth, composite: 'replace'});
    dots.forEach((d, k) => { d.style.opacity = ''; }); dots.forEach((d, k) => d.animate(seen[k].map(y => ({transform: `translate(${W}px,${y.toFixed(1)}px)`})), o));
    top = scale; run = {from: at, to, t: now, ms}; last = seq;
  };
  const api = {
    get top() { return top; },
    set(l, seq) { if (seq === N) return; const jump = N < 0 || seq - N > 3 || seq < N; N = seq; lists = l; if (!away) draw(seq, jump); },
  };
  onSight(box, on => { if (on === !away) return; away = !on; if (on) { run = null; if (N >= 0) draw(N, true); } else [move, svg, ...dots].forEach(e => e.getAnimations().forEach(a => a.finish())); });
  if (window.ResizeObserver) { let w = 0; const ro = new ResizeObserver(() => { if (!box.isConnected) return ro.disconnect(); if (Math.abs(box.clientWidth - w) > 1) { w = box.clientWidth; if (N >= 0) { run = null; draw(N, true); } } }); ro.observe(box); }
  return api;
}

// A fan that turns as fast as the real one (slowed down so the eye can follow it).
function whirl(el, rpm) {
  if (!el || calm.matches) return;
  if (!el._spin) { el._spin = el.animate([{transform: 'rotate(0)'}, {transform: 'rotate(360deg)'}], {duration: 1000, iterations: Infinity}); el._spin.playbackRate = 0; onSight(el, on => { if (on) el._spin.play(); else el._spin.pause(); }); }
  const r = rpm > 0 ? .25 + rpm / 1100 : 0, a = el._spin, from = a.playbackRate, t0 = performance.now();
  if (Math.abs(from - r) < .02) return;
  const step = now => { if (!el.isConnected) return a.cancel(); const k = clamp((now - t0) / 900, 0, 1); a.updatePlaybackRate(from + (r - from) * k); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

// ----------------------------------------------------------- shared markup
const head = (title, lead = '', acts = '', cls = '') => `<header class="head ${cls}"><div class="head-t"><h1>${title}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div>${acts ? `<div class="acts">${acts}</div>` : ''}</header>`;
const card = (title, body, {cls = '', right = '', flush = false, id = ''} = {}) =>
  `<section class="card ${cls}" ${id ? `id="${id}"` : ''}>${title ? `<div class="card-h"><h2>${title}</h2>${right ? `<div class="right">${right}</div>` : ''}</div>` : ''}<div class="card-b${flush ? ' flush' : ''}">${body}</div></section>`;
const pill = (text, state = '') => `<span class="pill ${state}">${text}</span>`;
const meter = (p, state = lvl(p), extra = '') => `<div class="meter ${state}" ${extra}><i style="width:${clamp(p, 0, 100).toFixed(1)}%"></i></div>`;
const kv = rows => `<dl class="kv">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const empty = (ic, title, text = '', act = '') => `<div class="empty">${icon(ic)}<h2>${title}</h2>${text ? `<p>${text}</p>` : ''}${act}</div>`;
const note = (state, ic, title, text = '', right = '') => `<div class="alert ${state}" role="${state === 'crit' ? 'alert' : 'status'}"><div class="al-i">${icon(ic)}</div><div class="al-b"><b>${title}</b>${text ? `<p>${text}</p>` : ''}</div>${right}</div>`;
// A table on computers, a list of cards on phones. head: names; rows: [[cell, …], …]; the first cell is the row's title.
const table = (head, rows, {acts = false} = {}) => `<div class="tw"><table class="tb"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r =>
  `<tr${r.key ? ` data-key="${esc(r.key)}"` : ''}>${(r.cells || r).map((c, i) => `<td class="${i === 0 ? 'td-t' : !head[i] ? 'td-a' : ''}${c === '' ? ' td-0' : ''}" ${i && head[i] ? `data-l="${esc(head[i])}"` : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const bones = {
  tiles: () => `<div class="bone h"></div><div class="tiles">${'<div class="bone p"></div>'.repeat(12)}</div>`,
  rows: () => `<div class="bone h"></div><div class="card">${'<div class="bone r"></div>'.repeat(8)}</div>`,
  cards: () => `<div class="bone h"></div><div class="grid">${'<div class="bone c c4"></div>'.repeat(6)}</div>`,
};
