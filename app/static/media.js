'use strict';
/* Videos, the film page and its player, Music with its player, Photos and the photo viewer. */

// ------------------------------------------------------------------ library
/* Lists are kept while the page is open: going back shows them at once, and they are brought up to date right after. */
const LIB = {};
const watchTo = x => route(['watch', x.share, ...x.path.split('/')]);
const posterUrl = (x, m = x.meta) => 'api/media/poster?' + qs({share: x.share, path: x.path, v: ((m || {}).poster || '').slice(0, 10)});  // a new poster gets a new address
SVG.back30 = SVG.back10.replace('>10<', '>30<'); SVG.fwd30 = SVG.fwd10.replace('>10<', '>30<'); SVG.none = ' ';
const PP = `<span class="pp">${icon('play')}${icon('pause')}</span>`;      // play and pause in one, they swap places
const EQ = '<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>';
let PLAY_NOW = '';  // the film to start as soon as its page opens

async function library(kind) {
  const d = await api('api/media/library?kind=' + kind);
  if (kind === 'video') nameVideos(d.items);
  return (LIB[kind] = d);
}
async function getProgress() { const d = await api('api/media/progress'); return (LIB.progress = new Map(d.items.map(p => [keyOf(p), p]))); }
function forgetLibrary() { for (const k in LIB) delete LIB[k]; }

// A row that scrolls sideways, with arrows for those who use a mouse.
const strip = html => `<div class="strip-w"><button type="button" class="ib st-l" aria-label="Scroll back" hidden>${icon('left')}</button><div class="strip">${html}</div><button type="button" class="ib st-r" aria-label="Scroll on" hidden>${icon('right')}</button></div>`;
function strips(root) {
  $$('.strip-w', root).forEach(w => {
    const s = $('.strip', w), l = $('.st-l', w), r = $('.st-r', w), see = () => { l.hidden = s.scrollLeft < 8; r.hidden = s.scrollLeft > s.scrollWidth - s.clientWidth - 8; };
    if (s._on) return see(); s._on = 1;
    s.addEventListener('scroll', see, {passive: true}); if (window.ResizeObserver) new ResizeObserver(see).observe(s); see();
    [[l, -1], [r, 1]].forEach(([b, d]) => { b.onclick = () => s.scrollBy({left: d * s.clientWidth * .8, behavior: calm.matches ? 'auto' : 'smooth'}); });
  });
}

// "Where should they go?", then the file chooser.
async function uploadTo({title, text, prefer, accept, after}) {
  let to = null;
  const d = modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="picks">${SPIN}</div><input type="file" multiple accept="${accept}" hidden>`), box = $('.picks', d), inp = $('input', d);
  inp.onchange = () => { const l = [...inp.files]; d.done(); if (l.length) uploadFiles(l, to.share, to.path, after); };
  try {
    const list = [];
    for (const x of (await api('api/shares')).shares.filter(s => s.media && s.writable && !s.missing)) {
      list.push({share: x.name, path: ''});
      try { (await api('api/files/list?' + qs({share: x.name, path: ''}))).entries.filter(e => e.dir).forEach(e => list.push({share: x.name, path: e.name})); } catch (e) {}
    }
    list.sort((a, b) => prefer.test(b.path) - prefer.test(a.path) || !a.path - !b.path);
    box.innerHTML = list.map((x, i) => `<button type="button" class="pick" data-i="${i}">${FOLD}<span class="grow"><b class="cut">${esc(x.path || x.share)}</b><small>${x.path ? `in ${esc(x.share)}` : 'the top folder'}</small></span>${icon('right')}</button>`).join('')
      || '<p>There is no media folder you can upload to. An admin can make one under Disks.</p>';
    box.onclick = e => { const b = e.target.closest('[data-i]'); if (b) { to = list[+b.dataset.i]; inp.click(); } };
  } catch (e) { d.done(); fail(e); }
}

// ------------------------------------------------------------------- videos
async function viewVideos(parts, page) {
  page.title('Videos');
  let q = '';
  page.hero = k => { const l = page.$$('[data-hero]').filter(e => e.dataset.hero === k.slice(6)); return l.find(e => e === page.hit) || l.find(e => !e.closest('.wide') && seen(e)) || l[0]; };
  const tile = (i, wide, series) => {
    const m = i.meta || {}, art = !wide && m.poster, p = LIB.progress.get(keyOf(i));
    return `<a class="tile${wide ? ' wide' : ''}" href="${watchTo(i)}" data-key="${esc(keyOf(i))}"><span class="pic" data-hero="${esc(i.share + '/' + i.path)}">${icon('film')}<img loading="lazy" data-hide alt="" src="${art ? posterUrl(i) : thumbUrl(i.share, i.path, i.mtime)}">
      ${!wide && !art ? `<span class="made" aria-hidden="true">${esc(i.title)}</span>` : ''}${half(p) ? `<i class="prog"><i style="width:${(p.pos / p.dur * 100).toFixed(1)}%"></i></i>` : ''}</span>
      <b class="cut">${esc(series && i.epn ? i.epn : i.title)}</b><small class="cut">${half(p) ? `${runtime(p.dur - p.pos)} left` : series ? '' : i.epn ? esc(i.ep) : m.year || when(i.mtime, false)}</small></a>`;
  };
  const go = (p, i) => `<div class="tile wide go" data-key="${esc(keyOf(i))}"><a href="${watchTo(i)}" data-go aria-label="Resume ${esc(i.title)}, ${runtime(p.dur - p.pos)} left"><span class="pic" data-hero="${esc(i.share + '/' + i.path)}">${icon('film')}<img data-hide alt="" src="${thumbUrl(i.share, i.path, i.mtime)}">
      <span class="resume">${icon('play')}<span>${runtime(p.dur - p.pos)} left</span></span><i class="prog"><i style="width:${(p.pos / p.dur * 100).toFixed(1)}%"></i></i></span></a>
      <a class="go-t" href="${watchTo(i)}"><b class="cut">${esc(i.title)}</b><small class="cut">${esc(i.ep || (i.meta || {}).year || '')}</small></a><button type="button" class="ib sm clear" data-act aria-label="Actions for ${esc(i.title)}">${icon('more')}</button></div>`;
  const draw = () => {
    const lib = LIB.video, items = lib.items, by = new Map(items.map(i => [keyOf(i), i]));
    if (!page.$('#v-body')) {
      page.draw(head('Videos', '', `<label class="find">${icon('search')}<span class="sr">Search your videos</span><input type="search" id="v-q" placeholder="Search videos" enterkeyhint="search" autocomplete="off"></label>
        ${ME.user.readonly ? '' : `<button class="primary" id="v-up">${icon('upload')}Upload</button>`}`) + '<div id="v-body"></div>');
      page.$('#v-q').oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
      const up = page.$('#v-up'); if (up) up.onclick = upload;
    }
    const cont = q ? [] : [...LIB.progress.values()].filter(p => half(p) && by.has(keyOf(p))).sort((a, b) => b.t - a.t).slice(0, 12);
    const hits = q ? items.filter(i => (i.path + ' ' + i.title).toLowerCase().includes(q)) : items, body = page.$('#v-body');
    morph(body, (cont.length ? `<section data-key="cont"><div class="sec"><h2>Continue watching</h2></div>${strip(cont.map(p => go(p, by.get(keyOf(p)))).join(''))}</section>` : '')
      + (hits.length ? shelves(hits).map(s => { const tv = s.rank === 1; return `<section data-key="${esc(s.key)}"><div class="sec"><h2>${esc(s.name)}</h2><span class="n">${s.list.length}</span></div>
          <div class="tiles${s.wide ? ' wide' : ''}">${s.list.map(i => tile(i, s.wide, tv)).join('')}</div></section>`; }).join('')
        : q ? empty('search', 'Nothing found', 'Try fewer letters, or part of the title.')
        : lib.scanning ? `<div class="empty">${SPIN}<h2>Looking through your folders</h2><p>New videos show up here in a moment.</p></div>`
        : empty('film', 'No videos yet', 'Upload films from this device, or copy them into a media folder. Posters come by themselves.', ME.user.readonly ? '' : `<button class="primary" data-up>${icon('upload')}Upload videos</button>`)));
    strips(body);
  };
  const upload = () => uploadTo({title: 'Upload videos', text: 'Which folder should they go in? Films and series get their poster by themselves.', prefer: /^(movies?|films?|filmer)$/i, accept: 'video/*,.mkv,.avi,.ts,.m2ts,.wmv,.flv,.srt,.vtt', after: () => { setTimeout(() => page.open && fresh().catch(() => {}), 2500); }});
  const fresh = async () => { await Promise.all([library('video'), getProgress()]); if (page.open) draw(); };
  page.el.addEventListener('click', e => {
    if (e.target.closest('[data-up]')) return upload();
    const act = e.target.closest('[data-act]'), t = e.target.closest('.tile'); if (!t) return;
    page.hit = $('[data-hero]', t);
    if (e.target.closest('[data-go]')) PLAY_NOW = t.dataset.key;
    if (act) {
      const [share, path] = t.dataset.key.split('\n'), p = LIB.progress.get(t.dataset.key), done = async pos => { try { await post('api/media/progress', {share, path, pos, dur: p.dur}); await collapse(t); page.$('#v-body')._html = null; await fresh(); } catch (err) { fail(err); } };
      menu(act, [{label: 'Resume', ic: 'play', run: () => { PLAY_NOW = t.dataset.key; location.hash = watchTo({share, path}); }}, {label: 'About this video', ic: 'info', run: () => { location.hash = watchTo({share, path}); }}, null,
        {label: 'Mark as watched', ic: 'check', run: () => done(p.dur)}, {label: 'Remove from this list', ic: 'x', run: () => done(0)}], t.querySelector('b').textContent);
    }
  });
  if (LIB.video && LIB.progress) draw(); else page.bones('tiles');
  await fresh();
  if (LIB.video.scanning) page.every(4000, () => (LIB.video.scanning ? fresh() : null));
}

// ---------------------------------------------------------------- film page
const CODEC = {h264: 'H.264', hevc: 'H.265', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2', aac: 'AAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD', opus: 'Opus', mp3: 'MP3', flac: 'FLAC', vorbis: 'Vorbis'};
const codec = c => CODEC[c] || (c || '').toUpperCase();
const langName = l => { try { return /^[a-z]{2,3}$/i.test(l) ? new Intl.DisplayNames(['en'], {type: 'language'}).of(l) : l || 'Subtitles'; } catch (e) { return l; } };

async function viewWatch(parts, page) {
  const share = parts[0], path = parts.slice(1).join('/'), me = {share, path}, key = keyOf(me), admin = ME.user.admin;
  if (!path) { location.hash = '#/videos'; return; }
  let it = ((LIB.video || {}).items || []).find(i => keyOf(i) === key), info = null, meta = null, prog = LIB.progress && LIB.progress.get(key), tvs = [], tv = null, wait = false;
  const guess = !it; if (guess) it = nameVideos([{...me, name: baseOf(path), folder: parentOf(path)}])[0];
  page.title(it.title, ['Videos', '#/videos']);
  page.hero = () => page.$('.f-pic');
  const draw = () => {
    const m = it.meta || {}, art = m.poster ? posterUrl(me, m) : thumbUrl(share, path, it.mtime);
    const large = c => `<img class="${c}" data-hide alt="" src="${'api/media/still?' + qs(it.mtime ? {share, path, v: it.mtime} : {share, path})}">`;   // a frame of the film itself
    page.draw(`<div class="f-back" aria-hidden="true"><img alt="" src="${art}">${m.poster && !phone.matches ? large('f-still') : ''}</div>
      <section class="film${m.poster ? '' : ' wide'}"><button type="button" class="pic f-pic" data-f="play" aria-label="Play">${icon('film')}<img data-hide alt="" src="${art}">${m.poster ? '' : large('f-hd')}<span class="f-go">${icon('play')}</span></button>
       <div class="f-t"><h1>${esc(it.title)}</h1>${it.ep ? `<p class="f-ep">${esc(it.ep)}</p>` : ''}<div class="facts" id="f-facts"></div><div id="f-prog"></div><div class="acts" id="f-acts"></div><p class="f-over" id="f-over"></p></div></section>
      <div id="f-tv"></div><div id="f-eps"></div><div id="f-info"></div>`);
    facts(); acts();
  };
  const facts = () => {
    const m = {...(it.meta || {}), ...(meta || {})}, k = known(m);
    morph(page.$('#f-facts'), [k && m.year ? `<span>${m.year}</span>` : !k && it.mtime ? `<span>${when(it.mtime, false)}</span>` : '', info && info.duration ? `<span>${runtime(info.duration)}</span>` : '',
      k && m.rating ? `<span class="star" data-tip="Rating from ${esc(m.source || 'TMDB')}">${m.rating.toFixed(1)}</span>` : '', quality(info) ? `<span class="q">${quality(info)}</span>` : '', info && info.subtitles.length ? '<span class="q" data-tip="Has subtitles">CC</span>' : ''].join('') || '<span>&nbsp;</span>');
    const o = page.$('#f-over'), text = k ? m.overview || '' : '';
    if (text && o.textContent !== text) { o.textContent = text; anim(o, [{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'}); }
    else if (meta && !k && admin && meta.status !== 'removed' && !CAMERA.test(it.name)) morph(o, meta.status === 'error' ? 'Stratum couldn’t look this up. Is the server on the internet?' : 'Stratum doesn’t know this one. <button type="button" class="link" data-f="fix">Look it up by name</button>');
    if (!info) return;
    const w = waysToPlay(info)[0], broken = info.can_transcode && !info.vcodec && info.duration === 0;
    morph(page.$('#f-info'), `<div class="sec"><h2>Details</h2></div><section class="card">${kv([['File', esc(info.name)], ['Folder', `<a href="${route(['files', share, ...(it.folder ? it.folder.split('/') : [])])}">${esc([share, ...(it.folder ? it.folder.split('/') : [])].join(', '))}</a>`], ['Size', bytes(info.size)],
      info.width && ['Picture', `${info.width} × ${info.height}${info.vcodec ? ', ' + esc(codec(info.vcodec)) : ''}`], info.acodec && ['Sound', esc(codec(info.acodec))], info.subtitles.length && ['Subtitles', info.subtitles.map(s => esc(langName(s.label))).join(', ')],
      ['On this device', broken ? 'Stratum can’t read this file. It may be damaged or only half copied.' : w === 'direct' ? 'Plays the original file' : w ? 'The server converts it while you watch' : 'Can’t play this format'], k && m.link && ['Information from', `<a href="${esc(m.link)}" target="_blank" rel="noopener noreferrer">${esc(m.source || 'the web')}</a>`]])}</section>`);
  };
  const acts = () => {
    const h = half(prog), mine = tv && tv.status.playing;
    morph(page.$('#f-acts'), `<button type="button" class="white big-b${wait ? ' busy' : ''}" data-f="play">${icon('play')}<span>${h ? 'Resume' : 'Play'}</span></button>${h ? '<button type="button" class="big-b" data-f="start">Start over</button>' : ''}
      ${tvs.length && !mine ? `<button type="button" class="big-b" data-f="tv" ${tvs.some(t => t.status.online) ? '' : 'disabled data-tip="No TV is on right now"'}>${icon('tv')}<span>Play on ${tvs.length === 1 ? esc(tvs[0].name) : 'a TV'}</span></button>` : ''}
      <button type="button" class="ib big-b" data-f="more" aria-label="More">${icon('more')}</button>`);
    morph(page.$('#f-prog'), h ? `<div class="f-left"><div class="meter thin"><i style="width:${(prog.pos / prog.dur * 100).toFixed(1)}%"></i></div><span>${runtime(prog.dur - prog.pos)} left</span></div>` : '');
  };

  const play = from => {
    if (!info) { wait = true; acts(); page.then = from; return; }
    wait = false; acts();
    if (!waysToPlay(info).length) return ask({title: 'Your browser can’t play this format', text: `It’s ${ext(info.name).toUpperCase()}${info.vcodec ? ' with ' + codec(info.vcodec) : ''}. With the program ffmpeg on the server, Stratum converts it while you watch. You can also download it and open it in another player.`, ok: 'Download'}).then(v => v && download(fileUrl(share, path)));
    const eps = episodes(), nx = eps[eps.findIndex(e => keyOf(e) === key) + 1];
    page.cinema = cinema({share, path, info, title: it.title, line: it.ep || (known(it.meta) && it.meta.year) || '', at: from, art: (it.meta || {}).poster ? posterUrl(me, it.meta) : '', from: page.$('.f-pic'), next: nx, cast: tvs.some(t => t.status.online) ? pos => cast(pos) : null,
      done: (pos, dur) => { page.cinema = null; prog = {share, path, pos, dur, t: Date.now() / 1000}; if (LIB.progress) LIB.progress.set(key, prog); if (page.open) acts(); }});
  };
  page.leave(() => page.cinema && page.cinema.close(true));
  const episodes = () => { const l = (LIB.video || {}).items || []; return (it.meta || {}).kind === 'tv' && it.ep ? l.filter(i => i.share === share && i.folder === it.folder && i.epn) : []; };
  const drawEps = () => { const l = episodes(); if (l.length < 2) return; const box = page.$('#f-eps');
    morph(box, `<div class="sec"><h2>Episodes</h2></div>${strip(l.map(i => { const p = LIB.progress && LIB.progress.get(keyOf(i)); return `<a class="tile wide${keyOf(i) === key ? ' here' : ''}" href="${watchTo(i)}" data-key="${esc(keyOf(i))}" ${keyOf(i) === key ? 'aria-current="page"' : ''}><span class="pic">${icon('film')}<img data-hide alt="" src="${thumbUrl(i.share, i.path, i.mtime)}">${half(p) ? `<i class="prog"><i style="width:${(p.pos / p.dur * 100).toFixed(1)}%"></i></i>` : ''}</span><b class="cut">${esc(i.epn)}</b></a>`; }).join(''))}`);
    strips(box); const h = $('.here', box); if (h) $('.strip', box).scrollLeft = h.offsetLeft - 60; };

  // ---- the TV (a Raspberry Pi with Stratum TV plays the original file, whatever the format)
  const cast = pos => { const on = tvs.filter(t => t.status.online), go = async t => {
      try { await post('api/tvs/play', {tv: t.id, share, path, resume: pos}); toast(`Starting on ${t.name}`); setTimeout(tvLoad, 1500); } catch (e) { fail(e); } };
    if (on.length === 1) go(on[0]); else menu(page.$('[data-f="tv"]') || page.$('[data-f="more"]'), on.map(t => ({label: t.name, ic: 'tv', run: () => go(t)})), 'Play on'); };
  const tvLoad = async () => {
    tvs = (await api('api/tvs')).tvs; if (!page.open) return;
    tv = tvs.find(t => t.status.online && t.status.playing); acts();
    const s = tv && tv.status, same = s && s.item && s.item.share === share && s.item.path === path, b = (op, v, ic, l) => `<button type="button" class="ib clear" data-tv="${op}" data-v="${v}" aria-label="${l}">${icon(ic)}</button>`;
    morph(page.$('#f-tv'), !s ? '' : `<section class="card remote"><span class="sq">${icon('tv')}</span><div class="grow"><p class="cap">${s.paused ? 'Paused' : 'Playing'} on ${esc(tv.name)}</p><b class="cut">${esc(same ? it.title : s.title || 'Something else')}</b>
       <div class="row"><span class="cap num">${clock(s.pos)}</span><div class="meter thin grow"><i style="width:${s.dur ? Math.min(100, s.pos / s.dur * 100).toFixed(1) : 0}%"></i></div><span class="cap num">${clock(s.dur)}</span></div></div>
       <div class="rc">${b('seek', -30, 'back30', 'Back 30 seconds')}${b('playpause', 0, s.paused ? 'play' : 'pause', s.paused ? 'Play' : 'Pause')}${b('seek', 30, 'fwd30', 'Forward 30 seconds')}<span class="sep"></span>${b('volume', -10, 'minus', 'Quieter')}${icon('vol')}${b('volume', 10, 'plus', 'Louder')}<span class="sep"></span><button type="button" data-tv="stop" data-v="0">Stop</button></div></section>`);
  };

  const fix = () => { const m = meta || {}; return ask({title: 'Which film or series is it?', text: `The file is called ${info ? info.name : it.name}.`, ok: 'Look up', fields: [
      {name: 'title', label: 'Title', value: m.query || m.title || it.title}, {name: 'year', label: 'Year', value: m.query_year || m.year || '', required: false, placeholder: 'If you know it'}, {name: 'kind', label: 'What is it?', type: 'select', value: m.kind === 'tv' ? 'tv' : 'movie', options: [['movie', 'A film'], ['tv', 'A series']]}],
      run: async v => { const r = await post('api/media/meta/fix', {share, path, ...v}); if (!r.meta || r.meta.status !== 'ok') throw new Error(`Nothing found for “${v.title}”. Check the spelling, or try the original title.`); return r; }}).then(r => r && relook('Found it')); };
  const relook = async msg => { toast(msg); await library('video'); it = LIB.video.items.find(i => keyOf(i) === key) || it; meta = null; page.title(it.title, ['Videos', '#/videos']); draw(); meta = (await api('api/media/meta?' + qs(me))).meta; if (page.open) facts(); };
  page.el.addEventListener('click', async e => {
    const t = e.target.closest('[data-tv]'); if (t) { try { await post('api/tvs/control', {tv: tv.id, op: t.dataset.tv, value: +t.dataset.v}); setTimeout(tvLoad, 500); } catch (err) { fail(err); } return; }
    const f = e.target.closest('[data-f]'); if (!f) return; const a = f.dataset.f;
    if (a === 'play') play(half(prog) ? prog.pos : 0); if (a === 'start') play(0); if (a === 'tv') cast(half(prog) ? prog.pos : 0); if (a === 'fix') fix();
    if (a === 'more') menu(f, [...(half(prog) && phone.matches ? [{label: 'Start over', ic: 'refresh', run: () => play(0)}] : []), {label: 'Download', ic: 'download', run: () => download(fileUrl(share, path))}, {label: 'Show in Files', ic: 'folder', run: () => { location.hash = route(['files', share, ...(it.folder ? it.folder.split('/') : [])]); }}, ...(half(prog) ? [{label: 'Mark as watched', ic: 'check', run: () => { prog = {...prog, pos: prog.dur}; LIB.progress && LIB.progress.set(key, prog); post('api/media/progress', {share, path, pos: prog.dur, dur: prog.dur}).catch(fail); acts(); }}] : []),
      ...(admin ? [null, {label: 'Fix title and poster…', ic: 'edit', run: fix}, ...(known(it.meta) ? [{label: 'Remove poster…', ic: 'trash', danger: true, run: async () => { if (await ask({title: 'Remove the poster?', text: 'The poster, title and description go away, and a picture from the video is shown instead. You can bring them back with “Fix title and poster”.', ok: 'Remove', danger: true, run: () => post('api/media/meta/remove', me)})) relook('Poster removed'); }}] : [])] : [])], it.title);
  });

  draw(); drawEps();
  const jobs = [api('api/media/info?' + qs(me)).then(r => { info = r; prog = r.progress || prog; if (page.open) { facts(); acts(); if (PLAY_NOW === key) { PLAY_NOW = ''; play(half(prog) ? prog.pos : 0); } else if (wait) play(page.then); } })];
  PLAY_NOW = PLAY_NOW === key ? key : '';
  api('api/media/meta?' + qs(me)).then(r => { meta = r.meta; if (page.open) facts(); }).catch(() => {});
  Promise.all([library('video'), getProgress()]).then(() => { if (!page.open) return; const n = LIB.video.items.find(i => keyOf(i) === key); if (n) { const re = n.title !== it.title || !!(n.meta || {}).poster !== !!(it.meta || {}).poster; it = n; if (guess && re && !page.cinema) { page.title(it.title, ['Videos', '#/videos']); draw(); } else facts(); } drawEps(); }).catch(() => {});
  api('api/tvs').then(r => { if (r.tvs.length && page.open) page.every(2500, tvLoad); }).catch(() => {});
  await Promise.all(jobs);
}

// ------------------------------------------------------------------- player
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const SAFARI = IOS || (/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Android/.test(navigator.userAgent));
/* How to play it, best first: the file as it is when this browser really can, otherwise converted on the server while you
   watch (one continuous stream for most browsers, short pieces for iPhone, iPad and Safari). If one fails, the next is tried. */
function waysToPlay(info) {
  const v = document.createElement('video'), e = ext(info.name), hls = !!v.canPlayType('application/vnd.apple.mpegurl'), out = [];
  if (info.native && (e === 'webm' ? v.canPlayType('video/webm; codecs="vp9, opus"') : v.canPlayType('video/mp4; codecs="avc1.4d401f, mp4a.40.2"'))) out.push('direct');
  if (info.can_transcode) out.push(...(hls && SAFARI ? ['hls', 'stream'] : hls ? ['stream', 'hls'] : ['stream']));
  return out;
}

/* Back closes what lies on top (a film, a photo, the music sheet) before it leaves the page. */
function layer(close) {
  let on = true;
  history.pushState({...history.state, layer: Date.now()}, '');
  const pop = () => { if (on) { on = false; removeEventListener('popstate', pop); close(true); } };
  addEventListener('popstate', pop);
  return {
    drop: () => new Promise(r => { if (!on) return r(); on = false; removeEventListener('popstate', pop); addEventListener('popstate', () => r(), {once: true}); history.back(); }),
    forget: () => { on = false; removeEventListener('popstate', pop); },
  };
}

/* The player fills the window. o: {share, path, info, title, line, at, art, from, next, cast(pos), done(pos, dur)} */
function cinema(o) {
  const {share, path, info} = o, ways = waysToPlay(info), subs = info.subtitles, d = document.createElement('dialog');
  let way = 0, offset = 0, saved = -99, beatAt = 0, hls = null, turn = 0, stall, idleT, waitT, seekT, noteT, open = true, pending = null, drag = false, native = false, rate = 1, taps = 0, tapT, skipSum = 0, skipT, over = false, cut = -99, good = false, redo = -99;
  d.className = 'cinema'; d.setAttribute('aria-label', o.title);
  const b = (p, ic, l, extra = '') => `<button type="button" class="ib clear" data-p="${p}" aria-label="${l}" ${extra}>${icon(ic)}</button>`;
  d.innerHTML = `<div class="pl" tabindex="-1"><video playsinline preload="auto"></video><div class="pl-sub"></div><div class="pl-wait">${SPIN}</div>
    <div class="pl-skip l">${icon('back10')}<b></b></div><div class="pl-skip r">${icon('fwd10')}<b></b></div>
    <div class="pl-top"><button type="button" class="ib" data-p="close" aria-label="Close">${icon('x')}</button><div class="grow"><b class="cut">${esc(o.title)}</b>${o.line ? `<small class="cut">${esc(o.line)}</small>` : ''}</div></div>
    <div class="pl-box"><div class="pl-vol">${b('mute', 'vol', 'Mute')}<input type="range" min="0" max="100" aria-label="Volume"></div>
      <div class="pl-go">${b('back', 'back10', 'Back 10 seconds')}<button type="button" class="ib clear pl-play" data-p="play" aria-label="Play">${PP}</button>${b('fwd', 'fwd10', 'Forward 10 seconds')}</div>
      <div class="pl-more">${subs.length ? b('subs', 'subtitle', 'Subtitles') : ''}${b('speed', 'gear', 'Speed')}${o.cast ? b('cast', 'tv', 'Play on a TV') : ''}${b('air', 'airplay', 'AirPlay', 'hidden')}${document.pictureInPictureEnabled ? b('pip', 'pip', 'Picture in picture') : ''}${b('full', 'full', 'Full screen')}</div>
      <div class="pl-seek"><span class="pl-cur">0:00</span><div class="pl-bar"><input type="range" min="0" max="${Math.max(1, Math.floor(info.duration || 0))}" step="1" value="0" aria-label="Position"><output></output></div><span class="pl-end">0:00</span></div></div>
    <div class="pl-note" role="status" hidden></div><div class="pl-mid" hidden></div></div>`;
  document.body.append(d);
  const q = s => $(s, d), pl = q('.pl'), v = q('video'), bar = q('.pl-bar input'), vol = q('.pl-vol input'), sub = q('.pl-sub'), tip = q('.pl-bar output'), pp = q('.pl-play');
  const dur = () => info.duration || (isFinite(v.duration) ? v.duration : 0) || 0, pos = () => pending ?? offset + (v.currentTime || 0), direct = () => ways[way] === 'direct';
  if (P.queue.length) P.audio.pause();

  // ---- what you see
  const show = t => { const D = dur(); bar.max = Math.max(1, Math.floor(D)); if (!drag) bar.value = t; bar.style.setProperty('--v', D ? clamp((drag ? +bar.value : t) / D * 100, 0, 100) : 0); q('.pl-cur').textContent = clock(drag ? +bar.value : t); q('.pl-end').textContent = D ? '-' + clock(D - (drag ? +bar.value : t)) : ''; bar.setAttribute('aria-valuetext', clock(t)); };
  const buffered = () => { const r = v.buffered, D = dur(); let e = 0; for (let i = 0; i < r.length; i++) if (r.start(i) <= v.currentTime + 1) e = r.end(i); bar.style.setProperty('--b', D ? clamp((offset + e) / D * 100, 0, 100) : 0); };
  const wait = on => { clearTimeout(waitT); if (on) waitT = setTimeout(() => pl.classList.add('waiting'), 300); else pl.classList.remove('waiting'); };
  const wake = (stay = false) => { pl.classList.remove('idle'); clearTimeout(idleT); if (!stay) idleT = setTimeout(() => { if (open && !v.paused && !drag && !$('dialog.menu') && !pl.querySelector('.pl-box:hover') && q('.pl-mid').hidden) pl.classList.add('idle'); else if (open) wake(); }, 2600); };
  const note = (t, ms = 4000) => { const n = q('.pl-note'); n.textContent = t; n.hidden = false; anim(n, [{opacity: 0, transform: 'translateY(-10px)'}, {opacity: 1, transform: 'none'}], 'snappy'); clearTimeout(noteT); noteT = setTimeout(() => { n.hidden = true; }, ms); };
  const middle = (html, on) => { const m = q('.pl-mid'); m.innerHTML = html; m.hidden = !html; if (html) { wait(false); wake(true); anim(m, [{opacity: 0, transform: 'scale(.94)'}, {opacity: 1, transform: 'none'}], 'snappy'); m.onclick = e => { const x = e.target.closest('[data-m]'); if (x) on(x.dataset.m); }; } };
  const state = () => { pp.firstChild.classList.toggle('on', !v.paused); pp.setAttribute('aria-label', v.paused ? 'Play' : 'Pause'); pl.classList.toggle('paused', v.paused); if (v.paused) wake(true); else wake(); };
  const loud = () => { const x = v.muted ? 0 : v.volume * 100; vol.value = x; vol.style.setProperty('--v', x); const m = q('[data-p=mute]'); morph(m, icon(x ? 'vol' : 'mute')); m.setAttribute('aria-label', x ? 'Mute' : 'Sound on'); };

  // ---- subtitles: drawn here, so they can move out of the way of the controls
  let pick = !subs.length || store.get('subs') === 'off' ? -1 : Math.max(0, subs.findIndex(s => s.label === store.get('subs')));
  const tracks = () => {
    $$('track', v).forEach(t => t.remove()); sub.replaceChildren(); if (q('[data-p=subs]')) q('[data-p=subs]').classList.toggle('on', pick >= 0);
    if (pick < 0) return;
    const t = document.createElement('track'), s = subs[pick];
    t.kind = 'subtitles'; t.label = langName(s.label); t.srclang = /^[a-z]{2,3}$/i.test(s.label) ? s.label : 'und'; t.default = true;
    t.src = 'api/media/subtitle?' + qs({share, path: s.path, shift: direct() ? 0 : offset});
    v.append(t); t.track.mode = native ? 'showing' : 'hidden';
    t.track.oncuechange = () => { if (native) return sub.replaceChildren(); sub.replaceChildren(...[...(t.track.activeCues || [])].map(c => { const p = document.createElement('p'); p.append(c.getCueAsHTML ? c.getCueAsHTML() : c.text); return p; })); };
  };
  v.addEventListener('webkitbeginfullscreen', () => { native = true; [...v.textTracks].forEach(t => { t.mode = 'showing'; }); });
  v.addEventListener('webkitendfullscreen', () => { native = false; [...v.textTracks].forEach(t => { t.mode = 'hidden'; }); state(); });

  // ---- getting the film
  const stopHls = () => { if (hls) post('api/media/hls/stop', {id: hls}).catch(() => {}); hls = null; };
  const load = async (t, go = true) => {
    const n = ++turn, w = ways[way]; t = w === 'direct' ? t : Math.floor(t);
    clearTimeout(stall); wait(true); stopHls(); middle(''); pl.classList.remove('stuck'); good = false;
    stall = setTimeout(() => { if (open && v.readyState < 2 && v.getAttribute('src')) other(); }, 30000);  // some browsers wait forever for a stream they can't use
    pending = t; show(t);
    if (w === 'hls') {
      try { const r = await post('api/media/hls', {share, path, t}); if (!open || n !== turn) return post('api/media/hls/stop', {id: r.id}).catch(() => {}); hls = r.id; v.src = r.url; } catch (e) { return open && failed(said(e), e.status === 503 || e.status === 0); }
    } else v.src = w === 'stream' ? 'api/media/stream?' + qs({share, path, t}) : fileUrl(share, path, 1);
    offset = w === 'direct' ? 0 : t;
    v.addEventListener('loadedmetadata', () => { if (n !== turn) return; if (w === 'direct' && t) v.currentTime = t; pending = null; }, {once: true});
    tracks(); v.playbackRate = v.defaultPlaybackRate = rate;
    if (go) v.play().catch(() => { wait(false); state(); });
  };
  const failed = (msg, again) => {  // again: it can work in a moment
    clearTimeout(noteT); q('.pl-note').hidden = true; pl.classList.add('stuck'); clearTimeout(stall); stopHls(); wait(false); const m = String(msg).trim(), at = pos(), first = again ? 'again' : o.cast ? 'cast' : 'down', bt = (a, ic, l) => `<button type="button" class="${a === first ? 'white' : ''}" data-m="${a}">${icon(ic)}${l}</button>`;
    middle(`${icon('alert')}<h2>This film ${again ? 'can’t play right now' : 'won’t play here'}</h2><p>${esc(m)}${/[.!?]$/.test(m) ? '' : '.'}</p><div class="acts">${again ? bt('again', 'refresh', 'Try again') : ''}${o.cast ? bt('cast', 'tv', 'Play on a TV') : ''}${again && o.cast ? '' : bt('down', 'download', 'Download')}</div>`,
      a => { if (a === 'again') { way = 0; load(at); } else if (a === 'cast') cast(); else download(fileUrl(share, path)); });
  };
  const other = async () => {
    const at = pos();
    if (good && Math.abs(at - redo) > 3) { redo = at; return load(at); }  // it was playing: the connection broke, or it was paused for very long
    if (ways[way] === 'stream') try {  // busy is not the same as "can't play this"
      const r = await fetch('api/media/stream?' + qs({share, path, t: Math.floor(at)}), {method: 'HEAD'}); if (!open) return;
      if (r.status === 503) { v.removeAttribute('src'); pending = at; return failed('The server is busy converting other films.', true); }
    } catch (e) {}
    if (way < ways.length - 1) { way++; note('That didn’t work here. Trying another way.'); return load(at); }
    clearTimeout(stall);  // nothing left to try: ask the server what went wrong
    let why = 'This browser can’t play the video.', again = false; const w = ways[way], url = w === 'stream' ? 'api/media/stream?' + qs({share, path, t: Math.floor(at)}) : w === 'hls' ? v.getAttribute('src') : fileUrl(share, path, 1);
    try { const r = await fetch(url, {headers: {Range: 'bytes=0-1'}}); if (!r.ok) { again = r.status === 503 || (w === 'hls' && r.status === 404); why = (await r.json()).error || why; } else if (r.body) r.body.cancel(); } catch (e) { again = true; why = 'The server can’t be reached. Check that it is on.'; }
    if (!open) return; v.removeAttribute('src'); pending = at; failed(why, again);
  };
  const within = (r, t) => { for (let i = 0; i < r.length; i++) if (t >= r.start(i) && t <= r.end(i) - .5) return true; return false; };
  const seek = t => {
    t = clamp(t, 0, Math.max(0, dur() - 1)); over = false; middle(''); clearTimeout(seekT);
    if (direct()) { v.currentTime = t; pending = null; return show(t); }
    const l = t - offset; if (l >= 0 && within(v.seekable, l) && within(v.buffered, l)) { v.currentTime = l; pending = null; return show(t); }
    pending = t; show(t); wait(true); seekT = setTimeout(() => load(t, true), 380);  // several quick jumps are one jump
  };
  const skip = s => {
    seek(pos() + s); wake(); clearTimeout(skipT); if (skipSum * s < 0) skipSum = 0; skipSum += s;
    const e = q('.pl-skip.' + (s < 0 ? 'l' : 'r')); $('b', e).textContent = `${Math.abs(skipSum)} seconds`; e.getAnimations().forEach(a => a.cancel());
    anim(e, [{opacity: 0, transform: 'scale(.8)'}, {opacity: 1, transform: 'none', offset: .25}, {opacity: 1, transform: 'none', offset: .7}, {opacity: 0, transform: 'none'}], {duration: 760, easing: 'ease-out'}); skipT = setTimeout(() => { skipSum = 0; }, 800);
  };
  const toggle = () => { if (v.paused) { if (over) return seek(0), v.play().catch(() => {}); v.play().catch(() => {}); } else v.pause(); };
  const cast = () => { const t = pos(); v.pause(); close().then(() => o.cast(t)); };
  const full = () => {
    const on = document.fullscreenElement || document.webkitFullscreenElement, req = pl.requestFullscreen || pl.webkitRequestFullscreen;
    if (on) return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    if (!req) return v.webkitEnterFullscreen && v.webkitEnterFullscreen();
    Promise.resolve(req.call(pl)).then(() => { if (phone.matches && info.width > info.height && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); }).catch(() => {});
  };
  const onFull = () => { const on = !!(document.fullscreenElement || document.webkitFullscreenElement), f = q('[data-p=full]'); if (f) { morph(f, icon(on ? 'small' : 'full')); f.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen'); } };

  // ---- telling the server where you are
  const save = force => { const p = pos(), D = dur(); if (!D || (!force && Math.abs(p - saved) < 10)) return; saved = p; post('api/media/progress', {share, path, pos: Math.min(p, D), dur: D}).catch(() => {}); };
  const beat = () => { beatAt = Date.now(); reportPlaying({share, path, pos: pos(), dur: dur(), paused: v.paused}); };
  v.onplay = () => { state(); beat(); }; v.onpause = () => { state(); if (open) { save(true); beat(); } };
  v.ontimeupdate = () => { if (pending == null) show(pos()); if (Date.now() - beatAt > 10000) beat(); if (pending == null) save(false); };
  v.onprogress = buffered; v.onwaiting = v.onseeking = () => wait(true); v.onplaying = v.onseeked = v.oncanplay = () => wait(false); v.onvolumechange = loud;
  v.addEventListener('loadeddata', () => { clearTimeout(stall); good = true; });
  v.onerror = () => { if (open && v.error && v.getAttribute('src')) { clearTimeout(stall); other(); } };
  v.onended = () => {
    // A converted film can stop short when the connection breaks: carry on from there.
    if (!direct() && dur() && pos() < dur() - 30 && Math.abs(pos() - cut) > 5) { cut = pos(); return load(cut); }
    over = true; post('api/media/progress', {share, path, pos: dur(), dur: dur()}).catch(() => {}); saved = dur(); wake(true);
    if (!o.next) return;
    let left = 10; const n = o.next; middle(`<p>Next</p><h2>${esc(n.epn || n.title)}</h2><div class="acts"><button type="button" class="white" data-m="next">${icon('play')}Play in <span>10</span></button><button type="button" data-m="stay">Not now</button></div>`, a => { clearInterval(t); if (a === 'next') nextUp(); else close(); });
    const t = setInterval(() => { const s = q('.pl-mid [data-m=next] span:last-child'); if (!open || !s) return clearInterval(t); s.textContent = --left; if (left <= 0) { clearInterval(t); nextUp(); } }, 1000);
  };
  const nextUp = () => { PLAY_NOW = keyOf(o.next); close().then(() => { location.hash = watchTo(o.next); }); };

  // ---- hands
  pl.addEventListener('click', e => {
    const p = e.target.closest('[data-p]'); if (!p) return; wake(); const a = p.dataset.p;
    if (a === 'close') close(); if (a === 'play') toggle(); if (a === 'back') skip(-10); if (a === 'fwd') skip(10); if (a === 'full') full(); if (a === 'cast') cast();
    if (a === 'mute') { v.muted = !v.muted; if (!v.muted && !v.volume) v.volume = .6; }
    if (a === 'pip') (document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture()).catch(() => toast('Picture in picture didn’t start', true));
    if (a === 'air') v.webkitShowPlaybackTargetPicker();
    if (a === 'subs') menu(p, [{label: 'No subtitles', ic: pick < 0 ? 'check' : 'none', run: () => { pick = -1; store.set('subs', 'off'); tracks(); wake(); }}, null, ...subs.map((s, i) => ({label: langName(s.label), ic: pick === i ? 'check' : 'none', run: () => { pick = i; store.set('subs', s.label); tracks(); wake(); }}))], 'Subtitles');
    if (a === 'speed') menu(p, [.75, 1, 1.25, 1.5, 2].map(r => ({label: r === 1 ? 'Normal' : r < 1 ? 'Slower, ' + r + '×' : r + '×', ic: rate === r ? 'check' : 'none', run: () => { v.playbackRate = v.defaultPlaybackRate = rate = r; wake(); }})), 'Speed');
  });
  const surface = e => e.target === v || e.target === pl || e.target === sub || e.target.closest('.pl-sub,.pl-wait');
  pl.addEventListener('pointerup', e => {
    if (!surface(e) || e.button > 0) return;
    if (e.pointerType === 'mouse') { clearTimeout(tapT); if (++taps === 2) { taps = 0; return full(); } tapT = setTimeout(() => { if (taps === 1) toggle(); taps = 0; }, 230); return; }
    // touch: one tap shows or hides the controls, two on a side jump ten seconds
    const x = e.clientX / innerWidth, side = x < .36 ? -1 : x > .64 ? 1 : 0; clearTimeout(tapT);
    if (++taps >= 2 && side) { skip(side * 10); tapT = setTimeout(() => { taps = 0; }, 420); return; }
    const was = pl.classList.contains('idle'); tapT = setTimeout(() => { if (taps === 1) { if (was || pl.classList.contains('idle')) wake(v.paused); else if (!v.paused) { clearTimeout(idleT); pl.classList.add('idle'); } } else if (taps >= 2) toggle(); taps = 0; }, 240);
  });
  pl.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') wake(v.paused); });
  bar.oninput = () => { drag = true; show(pos()); wake(true); tipAt(+bar.value / Math.max(1, dur())); };
  bar.onchange = () => { drag = false; seek(+bar.value); tip.classList.remove('on'); wake(); };
  const tipAt = f => { tip.textContent = clock(f * dur()); tip.style.left = clamp(f, 0, 1) * 100 + '%'; tip.classList.add('on'); };
  bar.parentElement.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !drag) { const r = bar.getBoundingClientRect(); tipAt(clamp((e.clientX - r.left) / r.width, 0, 1)); } });
  bar.parentElement.addEventListener('pointerleave', () => { if (!drag) tip.classList.remove('on'); });
  vol.oninput = () => { v.muted = false; v.volume = +vol.value / 100; store.set('volume', v.volume); };
  d.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || $('dialog.menu')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, on = e.target.matches('button') && (k === ' ' || k === 'Enter'), rng = e.target.matches('input[type=range]') && /^Arrow/.test(k);
    const f = {' ': toggle, k: toggle, ArrowLeft: () => skip(-10), ArrowRight: () => skip(10), j: () => skip(-10), l: () => skip(10), ArrowUp: () => { v.muted = false; v.volume = clamp(v.volume + .1, 0, 1); }, ArrowDown: () => { v.volume = clamp(v.volume - .1, 0, 1); }, f: full, m: () => { v.muted = !v.muted; },
      c: () => { if (subs.length) { pick = pick < 0 ? Math.max(0, subs.findIndex(s => s.label === store.get('subs'))) : -1; store.set('subs', pick < 0 ? 'off' : subs[pick].label); tracks(); note(pick < 0 ? 'Subtitles off' : 'Subtitles: ' + langName(subs[pick].label), 1600); } }}[k];
    if (f && !on && !(rng && e.target === vol)) { e.preventDefault(); f(); } wake(v.paused);
  });
  v.addEventListener('webkitplaybacktargetavailabilitychanged', e => { q('[data-p=air]').hidden = e.availability !== 'available'; });
  document.addEventListener('fullscreenchange', onFull); document.addEventListener('webkitfullscreenchange', onFull);

  // ---- opening and closing
  let done;
  const finished = new Promise(r => { done = r; });
  const close = (quiet = false) => {
    if (!open) return finished;
    const at = Math.min(pos(), dur() || 0), D = dur(), out = document.fullscreenElement || document.webkitFullscreenElement;
    save(true); open = false; [stall, idleT, waitT, seekT, noteT, tapT].forEach(clearTimeout); v.pause(); reportStopped(); stopHls();
    if (out) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    document.removeEventListener('fullscreenchange', onFull); document.removeEventListener('webkitfullscreenchange', onFull);
    if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; if (P.queue.length) mediaInfo(); }
    const end = async () => {
      await (quiet === true && !d.isConnected ? 0 : anim(d, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(1.03)'}], {duration: 200, easing: 'ease-in'}, {fill: 'both'}));
      v.onplay = v.onpause = v.ontimeupdate = v.onended = v.onerror = null; v.removeAttribute('src'); v.load(); if (d.open) d.close(); d.remove();
      if (quiet === true) top.forget(); else await top.drop();
      o.done(over ? D : at, D); done();
    };
    end(); return finished;
  };
  d.addEventListener('cancel', e => { e.preventDefault(); close(); });
  const top = layer(() => close());
  d.showModal(); pl.focus({preventScroll: true});
  anim(d, [{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'});
  v.volume = clamp(+store.get('volume', 1) || 1, 0, 1); loud(); wake(); show(o.at || 0);
  if ('mediaSession' in navigator) {
    const S = navigator.mediaSession, h = (a, f) => { try { S.setActionHandler(a, f); } catch (e) {} };
    S.metadata = new MediaMetadata({title: o.title, artist: String(o.line || ''), artwork: o.art ? [{src: o.art}] : []});
    h('play', () => v.play()); h('pause', () => v.pause()); h('seekbackward', () => skip(-10)); h('seekforward', () => skip(10)); h('seekto', e => seek(e.seekTime)); h('previoustrack', null); h('nexttrack', o.next ? nextUp : null);
  }
  load(o.at || 0);
  return {close, get video() { return v; }};
}

// -------------------------------------------------------------------- music
const P = {queue: [], i: -1, audio: new Audio(), offset: 0, transcode: false, dur: 0, shuffle: store.get('shuffle') === '1', repeat: store.get('repeat') === '1', left: [], past: [], drag: false};
P.audio.preload = 'auto'; P.audio.volume = clamp(+store.get('volume', 1) || 1, 0, 1);
const albumName = f => baseOf(f || '') || 'Other songs';
const artistName = f => { const a = baseOf(parentOf(f || '')); return /^(music|musikk|audio)$/i.test(a) ? '' : a; };
const isNow = t => { const c = P.queue[P.i]; return !!c && keyOf(c) === keyOf(t); };
const mix = n => { const l = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };

function playQueue(items, i) { P.queue = items; P.past = []; P.left = mix(items.length).filter(x => x !== i); playAt(i); }
function playAt(i) {
  if (i < 0 || i >= P.queue.length) return;
  P.i = i; P.left = P.left.filter(x => x !== i);
  const t = P.queue[i];
  P.transcode = !NATIVE_AUDIO.includes(ext(t.name)) && ME.ffmpeg; P.dur = 0;
  loadAudio(0); drawDock(); mediaInfo();
  if (P.transcode) api('api/media/info?' + qs({share: t.share, path: t.path})).then(x => { if (isNow(t)) { P.dur = x.duration || 0; tickDock(); } }).catch(() => {});
}
function mediaInfo() {
  const t = P.queue[P.i]; if (!t || !('mediaSession' in navigator)) return;
  const S = navigator.mediaSession, h = (a, f) => { try { S.setActionHandler(a, f); } catch (e) {} };
  S.metadata = new MediaMetadata({title: trackTitle(t.name), album: albumName(t.folder), artist: artistName(t.folder), artwork: t.cover ? [{src: thumbUrl(t.share, t.cover)}] : []});
  h('previoustrack', () => step(-1)); h('nexttrack', () => step(1)); h('play', () => P.audio.play()); h('pause', () => P.audio.pause()); h('seekto', e => seekAudio(e.seekTime)); h('seekbackward', null); h('seekforward', null);
}
function loadAudio(t) {
  const it = P.queue[P.i]; t = Math.floor(t);
  P.offset = P.transcode ? t : 0;
  P.audio.src = P.transcode ? 'api/media/stream?' + qs({share: it.share, path: it.path, t}) : fileUrl(it.share, it.path, 1);
  if (!P.transcode && t) P.audio.currentTime = t;
  P.audio.play().catch(() => {});
}
function seekAudio(t) { if (P.transcode) loadAudio(t); else P.audio.currentTime = t; tickDock(); }
function step(d) {
  const n = P.queue.length; if (!n) return;
  if (d < 0) {
    if (P.audio.currentTime > 4) return seekAudio(0);
    return playAt(P.past.length ? P.past.pop() : Math.max(P.i - 1, 0));
  }
  let to = P.i + 1;
  if (P.shuffle && n > 1) { if (!P.left.length && P.repeat) P.left = mix(n).filter(x => x !== P.i); to = P.left.length ? P.left.shift() : n; }
  else if (to >= n && P.repeat) to = 0;
  if (to < n) { P.past.push(P.i); playAt(to); }
}
function toggleAudio() { if (P.audio.paused) P.audio.play().catch(() => {}); else P.audio.pause(); }
function stopPlayer() {
  if (P.queue.length) reportStopped();
  P.audio.pause(); P.audio.removeAttribute('src'); P.queue = []; P.i = -1; html.classList.remove('has-dock', 'playing');
  const k = $('.dock'); if (k) anim(k, [{transform: 'none', opacity: 1}, {transform: 'translateY(40px)', opacity: 0}], 'quick', {fill: 'both'}).then(() => k.remove());
  markTrack();
}
P.audio.onended = () => step(1);
P.audio.onloadedmetadata = () => { if (!P.transcode && isFinite(P.audio.duration)) P.dur = P.audio.duration; tickDock(); };
P.audio.onerror = () => { if (P.queue.length && P.audio.getAttribute('src')) { toast(`${trackTitle(P.queue[P.i].name)} can’t be played`, true); if (P.i < P.queue.length - 1) step(1); } };
let musicBeatAt = 0;
const musicBeat = force => {
  const t = P.queue[P.i]; if (!t || (!force && Date.now() - musicBeatAt < 10000)) return; musicBeatAt = Date.now();
  reportPlaying({share: t.share, path: t.path, cover: t.cover || '', pos: P.offset + (P.audio.currentTime || 0), dur: P.dur, paused: P.audio.paused});
};
P.audio.ontimeupdate = () => { tickDock(); musicBeat(false); };
P.audio.onplay = P.audio.onpause = () => { html.classList.toggle('playing', !P.audio.paused); tickDock(); musicBeat(true); };

const coverOf = t => `<span class="pic">${icon('audio')}${t.cover ? `<img data-hide alt="" src="${thumbUrl(t.share, t.cover)}">` : ''}</span>`;
const mBtn = (a, ic, l, on = null) => `<button type="button" class="ib clear" data-m="${a}" aria-label="${l}" ${on === null ? '' : `aria-pressed="${on}"`}>${ic}</button>`;
const mSeek = '<div class="m-seek"><span data-m-cur>0:00</span><input type="range" min="0" max="1" step="1" value="0" aria-label="Position"><span data-m-end>0:00</span></div>';
const mGo = () => `${mBtn('shuffle', icon('shuffle'), 'Shuffle', P.shuffle)}${mBtn('prev', icon('prev'), 'Previous')}<button type="button" class="ib clear m-play" data-m="play" aria-label="Play">${PP}</button>${mBtn('next', icon('next'), 'Next')}${mBtn('repeat', icon('repeat'), 'Repeat', P.repeat)}`;

// The bar at the bottom: a floating player on computers, a small capsule above the tabs on phones that opens to a full page.
function drawDock() {
  const root = $('#player-root'), t = P.queue[P.i]; if (!root || !t) return;
  const now = `${coverOf(t)}<span class="grow"><b class="cut">${esc(trackTitle(t.name))}</b><small class="cut">${esc([artistName(t.folder), albumName(t.folder)].filter(Boolean).join(', '))}</small></span>`;
  let k = $('.dock', root);
  if (!k || k.getAnimations().some(a => a.effect.getTiming().fill === 'both')) {
    root.innerHTML = `<section class="dock" aria-label="Music player"><button type="button" class="dk-now" data-m="open" aria-label="What’s playing"></button><div class="dk-go">${mGo()}</div>${mSeek}
      <div class="dk-vol">${icon('vol')}<input type="range" min="0" max="100" value="${P.audio.volume * 100}" style="--v:${P.audio.volume * 100}" aria-label="Volume" data-m-vol></div><button type="button" class="ib clear dk-x" data-m="close" aria-label="Stop the music">${icon('x')}</button></section>`;
    k = $('.dock', root); html.classList.add('has-dock'); wireMusic(k);
    anim(k, [{transform: 'translateY(110px)', opacity: 0}, {transform: 'none', opacity: 1}], 'snappy');
  }
  const b = $('.dk-now', k); if (b.innerHTML !== now) { b.innerHTML = now; anim(b, [{opacity: .2}, {opacity: 1}], {duration: 260, easing: 'ease-out'}); }
  const s = $('.np-w'); if (s) drawNp(s);
  markTrack(); tickDock();
}
function tickDock() {
  const cur = P.offset + (P.audio.currentTime || 0), on = !P.audio.paused;
  $$('.m-seek').forEach(s => {
    const r = $('input', s), v = P.drag ? +r.value : cur; r.max = Math.max(1, Math.floor(P.dur)); if (!P.drag) r.value = cur;
    r.style.setProperty('--v', P.dur ? clamp(v / P.dur * 100, 0, 100) : 0); $('[data-m-cur]', s).textContent = clock(v); $('[data-m-end]', s).textContent = P.dur ? '-' + clock(P.dur - v) : '';
  });
  $$('.m-play').forEach(b => { b.firstChild.classList.toggle('on', on); b.setAttribute('aria-label', on ? 'Pause' : 'Play'); });
}
function markTrack() { $$('.tr[data-k]').forEach(e => { const [share, path] = e.dataset.k.split('\n'); e.classList.toggle('now', isNow({share, path})); }); $$('.tile[data-album]').forEach(e => { const c = P.queue[P.i]; e.classList.toggle('now', !!c && e.dataset.album === c.share + '\n' + (c.folder || '')); }); }
function wireMusic(el) {
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return; const a = b.dataset.m;
    if (a === 'play') toggleAudio(); if (a === 'prev') step(-1); if (a === 'next') step(1); if (a === 'close') stopPlayer();
    if (a === 'shuffle' || a === 'repeat') { P[a] = !P[a]; store.set(a, P[a] ? 1 : 0); if (a === 'shuffle') P.left = mix(P.queue.length).filter(x => x !== P.i); $$(`[data-m=${a}]`).forEach(x => x.setAttribute('aria-pressed', P[a])); const s = $('.np-w'); if (s) drawNp(s); }
    if (a === 'open') { if (phone.matches) openNp(); else { const t = P.queue[P.i]; location.hash = albumTo(t); } }
    if (a === 'album') { const to = albumTo(P.queue[P.i]), d = b.closest('dialog'); d.done(); setTimeout(() => { location.hash = to; }, 280); }
    if (a === 'go') { P.past.push(P.i); playAt(+b.dataset.i); }
  });
  el.addEventListener('input', e => { if (e.target.closest('.m-seek')) { P.drag = true; tickDock(); } if ('mVol' in e.target.dataset) { P.audio.volume = +e.target.value / 100; e.target.style.setProperty('--v', e.target.value); store.set('volume', P.audio.volume); } });
  el.addEventListener('change', e => { if (e.target.closest('.m-seek')) { P.drag = false; seekAudio(+e.target.value); } });
}
const albumTo = t => route(['music', t.share, ...((t.folder || '').split('/'))]);
function openNp() {
  const d = modal('<div class="np-w"></div>', {cls: 'np'}), w = $('.np-w', d); d.setAttribute('aria-label', 'Now playing');
  drawNp(w); wireMusic(d); tickDock(); dragDown(d, $('.np-c', d), () => d.done(null));
}
function drawNp(w) {
  const t = P.queue[P.i]; if (!t) return;
  const nx = P.shuffle ? P.left : [...P.queue.keys()].slice(P.i + 1);
  if (!w.firstChild) w.innerHTML = `<div class="np-b" aria-hidden="true"></div><div class="np-c"></div><div class="np-t"></div>${mSeek}<div class="np-go">${mGo()}</div><div class="np-q"></div>`;
  const src = t.cover ? thumbUrl(t.share, t.cover) : '';
  const nb = $('.np-b', w); if (nb.dataset.src !== src) { nb.dataset.src = src; nb.innerHTML = src ? `<img alt="" src="${src}">` : ''; } morph($('.np-c', w), coverOf(t));
  morph($('.np-t', w), `<b class="cut">${esc(trackTitle(t.name))}</b><button type="button" class="link cut" data-m="album">${esc(artistName(t.folder) || albumName(t.folder))}</button>`);
  morph($('.np-q', w), nx.length ? `<h3>Playing next</h3>${nx.slice(0, 40).map(i => `<button type="button" class="clear np-r" data-m="go" data-i="${i}" data-key="${i}">${coverOf(P.queue[i])}<span class="grow"><b class="cut">${esc(trackTitle(P.queue[i].name))}</b><small class="cut">${esc(artistName(P.queue[i].folder) || albumName(P.queue[i].folder))}</small></span></button>`).join('')}` : '');
}

async function viewMusic(parts, page) {
  const share = parts[0], folder = parts.slice(1).join('/');
  const albums = () => { const m = new Map(); LIB.audio.items.forEach(i => { const k = i.share + '\n' + (i.folder || ''); if (!m.has(k)) m.set(k, []); m.get(k).push(i); }); return m; };
  const art = l => { const t = l.find(x => x.cover); return t ? thumbUrl(t.share, t.cover) : ''; };
  if (share) {
    page.title(albumName(folder), ['Music', '#/music']); page.hero = () => page.$('.ab-pic');
    let list = [];
    const draw = () => {
      list = albums().get(share + '\n' + folder) || []; const src = art(list), by = artistName(folder);
      if (!list.length) return page.draw(empty('audio', 'This album isn’t there', 'It may have been moved or deleted.', '<a class="btn" href="#/music">All albums</a>'));
      page.draw(`<div class="f-back soft" aria-hidden="true">${src ? `<img alt="" src="${src}">` : ''}</div>
        <section class="album"><div class="pic ab-pic">${icon('audio')}${src ? `<img data-hide alt="" src="${src}">` : ''}</div><div class="ab-t"><h1>${esc(albumName(folder))}</h1>${by ? `<p class="ab-by">${esc(by)}</p>` : ''}<p class="cap">${plural(list.length, 'song')}, ${bytes(list.reduce((a, t) => a + t.size, 0))}</p>
          <div class="acts"><button type="button" class="primary big-b" data-a="play">${icon('play')}Play</button><button type="button" class="big-b" data-a="mix">${icon('shuffle')}Shuffle</button></div></div></section>
        <ol class="tracks">${list.map((t, i) => `<li><button type="button" class="clear tr" data-i="${i}" data-k="${esc(keyOf(t))}"><span class="tn">${i + 1}</span>${EQ}<span class="cut">${esc(trackTitle(t.name))}</span><small>${bytes(t.size)}</small></button></li>`).join('')}</ol>`);
      markTrack();
    };
    page.el.addEventListener('click', e => {
      const r = e.target.closest('.tr'), a = e.target.closest('[data-a]');
      if (r) { const t = list[+r.dataset.i]; if (isNow(t)) toggleAudio(); else playQueue([...list], +r.dataset.i); }
      if (a) { P.shuffle = a.dataset.a === 'mix'; store.set('shuffle', P.shuffle ? 1 : 0); playQueue([...list], P.shuffle ? Math.floor(Math.random() * list.length) : 0); $$('[data-m=shuffle]').forEach(x => x.setAttribute('aria-pressed', P.shuffle)); }
    });
    if (LIB.audio) return draw();
    page.bones('rows'); await library('audio'); if (page.open) draw();
    return;
  }
  page.title('Music');
  let q = '';
  page.hero = k => page.$$('[data-hero]').find(e => e.dataset.hero === k.slice(6));
  const draw = () => {
    const lib = LIB.audio, all = [...albums()].sort((a, b) => albumName(a[1][0].folder).localeCompare(albumName(b[1][0].folder), undefined, {numeric: true}));
    if (!page.$('#m-body')) {
      page.draw(head('Music', '', `<label class="find">${icon('search')}<span class="sr">Search your music</span><input type="search" id="m-q" placeholder="Search music" enterkeyhint="search" autocomplete="off"></label>${lib.items.length ? `<button type="button" id="m-mix">${icon('shuffle')}Shuffle all</button>` : ''}`) + '<div id="m-body"></div>');
      page.$('#m-q').oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
      const m = page.$('#m-mix'); if (m) m.onclick = () => { P.shuffle = true; store.set('shuffle', 1); const l = [...LIB.audio.items]; playQueue(l, Math.floor(Math.random() * l.length)); };
    }
    const hit = q ? all.filter(([k]) => k.toLowerCase().includes(q)) : all, songs = q ? lib.items.filter(i => trackTitle(i.name).toLowerCase().includes(q)).slice(0, 60) : [];
    morph(page.$('#m-body'), (hit.length ? `<div class="tiles sq" data-key="albums">${hit.map(([k, l]) => { const src = art(l), f = l[0].folder || ''; return `<div class="tile sq" data-key="${esc(k)}" data-album="${esc(k)}"><a href="${albumTo(l[0])}"><span class="pic" data-hero="${esc((l[0].share + '/' + f).replace(/\/$/, '/'))}">${icon('audio')}${src ? `<img loading="lazy" data-hide alt="" src="${src}">` : ''}</span><b class="cut">${esc(albumName(f))}</b><small class="cut">${esc(artistName(f) || plural(l.length, 'song'))}</small></a>
        <button type="button" class="ib t-play" data-play aria-label="Play ${esc(albumName(f))}">${icon('play')}${EQ}</button></div>`; }).join('')}</div>` : '')
      + (songs.length ? `<section data-key="songs"><div class="sec"><h2>Songs</h2><span class="n">${songs.length}</span></div><ol class="tracks">${songs.map((t, i) => `<li data-key="${esc(keyOf(t))}"><button type="button" class="clear tr" data-s="${i}" data-k="${esc(keyOf(t))}">${coverOf(t)}<span class="grow"><span class="cut">${esc(trackTitle(t.name))}</span><small class="cut">${esc([artistName(t.folder), albumName(t.folder)].filter(Boolean).join(', '))}</small></span></button></li>`).join('')}</ol></section>` : '')
      || (q ? empty('search', 'Nothing found', 'Try part of an album, artist or song.') : lib.scanning ? `<div class="empty">${SPIN}<h2>Looking through your folders</h2></div>` : empty('audio', 'No music yet', 'Copy music into a media folder, with one folder for each album: Music, then the artist, then the album.', ME.user.readonly ? '' : '<a class="btn primary" href="#/files">Open Files</a>')));
    page.songs = songs; markTrack();
  };
  page.el.addEventListener('click', e => {
    const p = e.target.closest('[data-play]'), s = e.target.closest('[data-s]');
    if (p) { const k = p.closest('.tile').dataset.key, l = albums().get(k), c = P.queue[P.i]; if (c && k === c.share + '\n' + (c.folder || '')) toggleAudio(); else playQueue([...l], P.shuffle ? Math.floor(Math.random() * l.length) : 0); }
    if (s) { const i = +s.dataset.s, t = page.songs[i]; if (isNow(t)) toggleAudio(); else playQueue([...page.songs], i); }
  });
  if (LIB.audio) draw(); else page.bones('tiles');
  await library('audio'); if (page.open) draw();
  if (LIB.audio.scanning) page.every(4000, async () => { if (LIB.audio.scanning) { await library('audio'); if (page.open) draw(); } });
}

// ------------------------------------------------------------------- photos
async function viewPhotos(parts, page) {
  page.title('Photos');
  let sets = [];
  const draw = () => {
    const lib = LIB.image, m = new Map(); lib.items.forEach(i => { const k = i.share + '/' + (i.folder || ''); if (!m.has(k)) m.set(k, []); m.get(k).push(i); }); sets = [...m.values()];
    if (!page.$('#ph-body')) { page.draw(head('Photos', '', ME.user.readonly ? '' : `<button class="primary" type="button" data-up aria-label="Upload photos">${icon('upload')}Upload</button>`).replace('"head"', '"head one"') + '<div id="ph-body"></div>'); }
    const shares = new Set(lib.items.map(i => i.share)).size;
    morph(page.$('#ph-body'), sets.map((l, g) => { const f = l[0].folder || '', up = parentOf(f); return `<section data-key="${esc(l[0].share + '/' + f)}"><div class="sec"><h2>${esc(baseOf(f) || l[0].share)}</h2><span class="n">${l.length}</span>${shares > 1 && f ? `<span class="n">in ${esc(l[0].share)}</span>` : ''}</div>
      <div class="photos">${l.map((p, i) => `<button type="button" class="pic" data-g="${g}" data-i="${i}" data-key="${esc(p.path)}" aria-label="${esc(p.name)}"><img loading="lazy" data-hide alt="" src="${thumbUrl(p.share, p.path, p.mtime)}"></button>`).join('')}</div></section>`; }).join('')
      || (lib.scanning ? `<div class="empty">${SPIN}<h2>Looking through your folders</h2></div>` : empty('image', 'No photos yet', 'Upload pictures from this device, or copy them into a media folder.', ME.user.readonly ? '' : `<button class="primary" type="button" data-up>${icon('upload')}Upload photos</button>`)));
  };
  const fresh = async () => { await library('image'); if (page.open) draw(); };
  page.el.addEventListener('click', e => {
    if (e.target.closest('[data-up]')) return uploadTo({title: 'Upload photos', text: 'Which folder should they go in?', prefer: /^(photos?|pictures?|images?|bilder)$/i, accept: 'image/*,.heic,.heif', after: () => { setTimeout(() => page.open && fresh().catch(() => {}), 2500); }});
    const t = e.target.closest('[data-g]'); if (t) { const g = +t.dataset.g; lightbox(sets[g], +t.dataset.i, i => page.$(`[data-g="${g}"][data-i="${i}"]`)); }
  });
  if (LIB.image) draw(); else page.bones('tiles');
  await fresh();
}

/* The photo viewer. The picture grows out of its place in the grid; swipe or use the arrow keys for the next one,
   pinch or double-tap to zoom, drag it down to put it back. from(i) gives the small picture on the page. */
function lightbox(items, i, from = () => null) {
  const d = document.createElement('dialog'), many = items.length > 1, GAP = 28; let W = innerWidth, H = innerHeight, open = true, hid = null, zoom = 1, zx = 0, zy = 0;
  d.className = 'lb'; d.setAttribute('aria-label', 'Photo viewer');
  d.innerHTML = `<div class="lb-bg"></div><div class="lb-x"></div><div class="lb-top"><button type="button" class="ib" data-l="close" aria-label="Close">${icon('x')}</button><div class="grow"><b class="cut"></b><small></small></div><button type="button" class="ib" data-l="down" aria-label="Download">${icon('download')}</button></div>
    ${many ? `<button type="button" class="ib lb-p" data-l="prev" aria-label="Previous">${icon('left')}</button><button type="button" class="ib lb-n" data-l="next" aria-label="Next">${icon('right')}</button>` : ''}`;
  document.body.append(d);
  const st = $('.lb-x', d), bg = $('.lb-bg', d), slides = new Map(), X = k => k * (W + GAP);
  const fit = s => { const r = s.r || 1.5, m = phone.matches ? 0 : 64, w = Math.min(W - m, (H - m) * r), h = w / r; Object.assign(s.f, {w, h}); s.box.style.cssText = `width:${w}px;height:${h}px;left:${(W - w) / 2}px;top:${(H - h) / 2}px`; s.el.style.transform = `translateX(${X(s.k)}px)`; };
  const slide = k => {
    if (slides.has(k) || k < 0 || k >= items.length) return slides.get(k);
    const it = items[k], el = document.createElement('div'), small = $('img', from(k) || document.createElement('i')); el.className = 'lb-s';
    el.innerHTML = `<div class="lb-i"><img alt="" src="${esc(thumbUrl(it.share, it.path, it.mtime))}"></div>`;
    const s = {k, el, box: el.firstChild, f: {}, r: small && small.naturalWidth ? small.naturalWidth / small.naturalHeight : 0}, t = $('img', el);
    t.onload = () => { if (!s.big) { s.r = t.naturalWidth / t.naturalHeight; fit(s); } }; slides.set(k, s); fit(s); st.append(el); return s;
  };
  const sharp = (k, then) => {  // the full picture, over the small one
    const s = slide(k); if (!s || s.img) return then && then(); const it = items[k], img = new Image(); s.img = img; img.alt = it.name; img.className = 'lb-f';
    img.onload = () => { s.big = true; s.r = img.naturalWidth / img.naturalHeight; fit(s); s.box.append(img); anim(img, [{opacity: 0}, {opacity: 1}], {duration: 180, easing: 'ease-out'}); if (then) then(); };
    img.onerror = () => { s.bad = true; label(); }; img.src = fileUrl(it.share, it.path, 1);
  };
  const label = () => { const it = items[i], s = slides.get(i); $('b', d).textContent = it.name; $('small', d).textContent = s && s.bad ? `Small version: this browser can’t open ${ext(it.name).toUpperCase()} files` : many ? `${i + 1} of ${items.length}` : ''; };
  const hide = k => { if (hid) hid.style.visibility = ''; hid = open ? from(k) : null; if (hid) hid.style.visibility = 'hidden'; };
  const settle = () => { [...slides.keys()].forEach(k => { if (Math.abs(k - i) > 1) { slides.get(k).el.remove(); slides.delete(k); } }); slide(i - 1); slide(i + 1); label(); sharp(i, () => open && sharp(i + 1)); hide(i); if (many) { $('.lb-p', d).disabled = i === 0; $('.lb-n', d).disabled = i === items.length - 1; } };
  const at = () => new DOMMatrix(getComputedStyle(st).transform).m41;
  const go = (k, x = at()) => { k = clamp(k, 0, items.length - 1); unzoom(); i = k; slide(k); st.getAnimations().forEach(a => a.cancel()); st.style.transform = `translateX(${-X(k)}px)`; anim(st, [{transform: `translateX(${x}px)`}, {transform: `translateX(${-X(k)}px)`}], 'snappy'); settle(); };
  const setZoom = (z, x, y, glide) => { const s = slides.get(i), b = s.box, was = b.style.transform || 'none'; zoom = clamp(z, 1, 6); const mx = Math.max(0, (s.f.w * zoom - W) / 2), my = Math.max(0, (s.f.h * zoom - H) / 2); zx = zoom === 1 ? 0 : clamp(x, -mx, mx); zy = zoom === 1 ? 0 : clamp(y, -my, my);
    b.style.transform = zoom === 1 ? '' : `translate(${zx}px,${zy}px) scale(${zoom})`; if (glide) anim(b, [{transform: was}, {transform: b.style.transform || 'none'}], 'snappy'); d.classList.toggle('zoomed', zoom > 1); };
  const unzoom = () => { if (zoom !== 1 && slides.get(i)) setZoom(1, 0, 0, false); };
  const zoomAt = (z, cx, cy, glide) => { const k = clamp(z, 1, 6) / zoom, x = cx - W / 2, y = cy - H / 2; setZoom(z, x - (x - zx) * k, y - (y - zy) * k, glide); };
  // where the small picture is on the page, as a transform and a crop of the big one
  const place = s => { const t = from(i), im = t && $('img', t), r = t && t.getBoundingClientRect(); if (!im || !r.width || r.bottom < 0 || r.top > H) return null; const f = s.f, k = Math.max(r.width / f.w, r.height / f.h), cx = Math.max(0, (f.w - r.width / k) / 2), cy = Math.max(0, (f.h - r.height / k) / 2);
    return {transform: `translate(${r.left + r.width / 2 - W / 2}px,${r.top + r.height / 2 - H / 2}px) scale(${k})`, clipPath: `inset(${cy}px ${cx}px round ${parseFloat(getComputedStyle(t).borderTopLeftRadius) / k || 0}px)`}; };
  const close = async (back, y = 0, sc = 1, x = 0) => {
    if (!open) return; open = false; d.classList.add('out'); unzoom();
    const s = slides.get(i), to = place(s), now = {transform: `translate(${x}px,${y}px) scale(${sc})`, clipPath: 'inset(0px 0px round 0px)', opacity: 1}, o0 = getComputedStyle(bg).opacity;
    s.box.style.transform = now.transform; anim(bg, [{opacity: o0}, {opacity: 0}], {duration: 240, easing: 'ease-out'}, {fill: 'both'});
    await anim(s.box, [now, to ? {...to, opacity: 1} : {transform: `translate(${x}px,${y + 40}px) scale(${sc * .9})`, clipPath: now.clipPath, opacity: 0}], to ? {duration: 320, easing: 'cubic-bezier(.3,.9,.3,1)'} : 'quick', {fill: 'both'});
    hide(i); removeEventListener('resize', size); d.close(); d.remove(); if (back !== true) top.drop();
  };
  const size = () => { W = innerWidth; H = innerHeight; slides.forEach(fit); st.getAnimations().forEach(a => a.cancel()); st.style.transform = `translateX(${-X(i)}px)`; };
  addEventListener('resize', size);
  d.addEventListener('cancel', e => { e.preventDefault(); close(); });
  d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') go(i - 1); if (e.key === 'ArrowRight') go(i + 1); });
  d.addEventListener('click', e => { const a = e.target.closest('[data-l]'); if (!a) return; const l = a.dataset.l; if (l === 'close') close(); if (l === 'prev') go(i - 1); if (l === 'next') go(i + 1); if (l === 'down') download(fileUrl(items[i].share, items[i].path)); });
  // fingers and mouse
  const pt = new Map(); let g = null, tapAt = 0, tapT;
  st.addEventListener('pointerdown', e => {
    if (e.button > 0 || !open) return; st.setPointerCapture(e.pointerId); pt.set(e.pointerId, e);
    if (pt.size === 2) { const [a, b] = [...pt.values()]; g = {pinch: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: zoom}; slides.get(i).box.style.opacity = ''; }
    else g = {x: e.clientX, y: e.clientY, sx: at(), t: e.timeStamp, lx: e.clientX, ly: e.clientY, v: 0, vy: 0, zx, zy, dir: ''};
  });
  st.addEventListener('pointermove', e => {
    if (!g || !pt.has(e.pointerId)) return; pt.set(e.pointerId, e);
    if (g.pinch) { const [a, b] = [...pt.values()]; if (b) zoomAt(g.z * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / g.pinch, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2); return; }
    const dx = e.clientX - g.x, dy = e.clientY - g.y, dt = Math.max(1, e.timeStamp - g.t); g.v = (e.clientX - g.lx) / dt; g.vy = (e.clientY - g.ly) / dt; g.lx = e.clientX; g.ly = e.clientY; g.t = e.timeStamp;
    if (!g.dir && Math.hypot(dx, dy) > 7) { g.dir = zoom > 1 ? 'pan' : Math.abs(dx) > Math.abs(dy) ? (many ? 'x' : 'no') : dy > 0 ? 'y' : 'no'; st.getAnimations().forEach(a => a.cancel()); }
    if (g.dir === 'pan') setZoom(zoom, g.zx + dx, g.zy + dy);
    if (g.dir === 'x') { const edge = (i === 0 && dx > 0) || (i === items.length - 1 && dx < 0); st.style.transform = `translateX(${g.sx + dx * (edge ? .3 : 1)}px)`; }
    if (g.dir === 'y') { g.dy = dy; g.dx = dx; const k = clamp(1 - Math.max(dy, 0) / H * .5, .6, 1); slides.get(i).box.style.transform = `translate(${dx}px,${dy}px) scale(${k})`; g.k = k; bg.style.opacity = clamp(1 - Math.max(dy, 0) / 380, .15, 1); d.classList.add('drag'); }
  });
  const up = e => {
    if (!pt.delete(e.pointerId) || !g) return;
    if (g.pinch) { if (!pt.size) { if (zoom < 1.08) setZoom(1, 0, 0, true); g = null; } else { const r = [...pt.values()][0]; g = {x: r.clientX, y: r.clientY, sx: at(), t: r.timeStamp, lx: r.clientX, ly: r.clientY, v: 0, vy: 0, zx, zy, dir: 'pan'}; } return; }
    const h = g; g = null; d.classList.remove('drag');
    if (h.dir === 'x') { const m = e.clientX - h.x; return go(i + (m < -W * .3 || h.v < -.45 ? 1 : m > W * .3 || h.v > .45 ? -1 : 0)); }
    if (h.dir === 'y') { if (h.dy > 110 || h.vy > .6) return close(false, h.dy, h.k, h.dx); const b = slides.get(i).box, was = b.style.transform; b.style.transform = ''; anim(b, [{transform: was}, {transform: 'none'}], 'bouncy'); bg.style.opacity = ''; return; }
    if (h.dir) return;
    clearTimeout(tapT);
    if (e.timeStamp - tapAt < 300) { tapAt = 0; return zoomAt(zoom > 1 ? 1 : 2.6, e.clientX, e.clientY, true); }
    tapAt = e.timeStamp; const out = e.pointerType === 'mouse' && zoom === 1 && !e.composedPath().some(x => x.className === 'lb-i') && (() => { const f = slides.get(i).f; return Math.abs(e.clientX - W / 2) > f.w / 2 || Math.abs(e.clientY - H / 2) > f.h / 2; })();
    tapT = setTimeout(() => { if (out) close(); else d.classList.toggle('bare'); }, 300);
  };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  st.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey || zoom > 1) zoomAt(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? .012 : .003)), e.clientX, e.clientY); }, {passive: false});
  // open
  const top = layer(() => close(true)); d.showModal();
  const s = slide(i); st.style.transform = `translateX(${-X(i)}px)`; const p = place(s);
  anim(bg, [{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'});
  anim(s.box, p ? [{...p, opacity: 1}, {transform: 'none', clipPath: 'inset(0px 0px round 0px)', opacity: 1}] : [{opacity: 0, transform: 'scale(.94)', clipPath: 'none'}, {opacity: 1, transform: 'none', clipPath: 'none'}], 'smooth').then(() => open && sharp(i, () => open && sharp(i + 1)));
  label(); hide(i); slide(i - 1); slide(i + 1); if (many) { $('.lb-p', d).disabled = i === 0; $('.lb-n', d).disabled = i === items.length - 1; }
}

