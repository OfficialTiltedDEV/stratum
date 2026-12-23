'use strict';
/* Files: shared folders, a folder as list or pictures, choosing, renaming, deleting, and uploads. */

const OPENS = ['pdf', 'txt', 'log', 'md'];  // the browser can show these itself

async function viewFiles(parts, page) {
  const share = parts[0], path = parts.slice(1).filter(Boolean).join('/');
  if (!share) {
    page.title('Files'); page.bones('cards');
    const d = await api('api/shares');
    page.draw(head('Files', d.shares.length ? 'Your shared folders. They are also network drives on your computers.' : '') + (d.shares.length ? `<div class="grid">${d.shares.map(s => `<a class="card share c4" href="${route(['files', s.name])}">
       <span class="row between">${FOLD}<span class="row">${s.media ? pill('Media') : ''}${s.writable ? '' : pill('View only')}</span></span><b>${esc(s.name)}</b>
       ${s.missing ? `<span class="cap bad">The folder is missing. Is its disk unplugged?</span>` : `${meter(s.used / s.total * 100, lvl(s.used / s.total * 100))}<span class="cap">${bytes(s.free)} free of ${bytes(s.total)}</span>`}</a>`).join('')}</div>`
      : empty('folder', 'No shared folders', ME.user.admin ? 'Set up a disk, or share a folder you already have.' : 'Ask the person who runs this server to share one with you.', ME.user.admin ? '<a class="btn primary" href="#/disks">Set up a disk</a>' : '')));
    return;
  }
  const dirs = path ? path.split('/') : [], up = dirs.length ? [dirs[dirs.length - 2] || share, route(['files', share, ...dirs.slice(0, -1)])] : ['Files', '#/files'], name = dirs[dirs.length - 1] || share;
  page.title(name, up);
  page.bones('rows');
  let d = await api('api/files/list?' + qs({share, path})), entries = [], q = '', found = null, picking = false, last = -1, sort = (store.get('sort') || 'name,1').split(','), look = store.get('files-look', 'list');
  if (!page.open) return;
  const w = d.writable, sel = new Set(), full = e => e.path ?? joinPath(path, e.name), find = `<label class="find">${icon('search')}<span class="sr">Search in this folder</span><input type="search" id="f-q" placeholder="Search ${esc(name)}" enterkeyhint="search" autocomplete="off"></label>`;
  page.draw(head(esc(name), `<nav class="crumbs" aria-label="Path"><a href="#/files">Files</a>${dirs.length ? [share, ...dirs.slice(0, -1)].map((s, i) => `${icon('right')}<a href="${route(['files', share, ...dirs.slice(0, i)])}">${esc(s)}</a>`).join('') : ''}<span id="f-n"></span></nav>`,
    `${find}${seg('look', [['list', '<span class="sr">List</span>' + icon('rows')], ['grid', '<span class="sr">Pictures</span>' + icon('grid')]], look, 'View')}<button class="ib" id="f-more" aria-label="Sort and select">${icon('more')}</button>
     ${w ? `<button id="f-dir">${icon('plus')}New folder</button><button class="primary" id="f-up" aria-label="Upload">${icon('upload')}Upload</button>` : pill('View only')}`) +
    `<section class="card files" id="f-card"><div class="fh" id="f-head"></div><div class="fl" id="f-list"></div><div class="drop" aria-hidden="true">${icon('upload')}<b>Drop to upload to ${esc(name)}</b></div></section>
     ${w ? `<p class="foot">From another computer at home: open <code>${esc(location.protocol + '//' + ((STATS && STATS.host.ips[0]) || location.hostname) + (location.port ? ':' + location.port : ''))}</code> in its browser. Big files carry on by themselves if the connection drops.</p>` : ''}
     <div class="selbar" id="f-sel" hidden role="toolbar" aria-label="Selected files"></div>
     <input type="file" id="f-file" multiple hidden><input type="file" id="f-folder" webkitdirectory hidden>`);
  const $p = s => page.$(s), list = $p('#f-list'), card = $p('#f-card');

  const order = () => {
    const [k, dir] = sort, src = found || d.entries.filter(e => !q || e.name.toLowerCase().includes(q));
    entries = [...src].sort((a, b) => (b.dir - a.dir) || (k === 'name' ? a.name.localeCompare(b.name, undefined, {numeric: true}) : k === 'size' ? a.size - b.size || a.name.localeCompare(b.name) : (a.mtime || 0) - (b.mtime || 0)) * dir);
  };
  const pic = e => (e.dir ? FOLD : e.kind === 'image' || e.kind === 'video' ? `<span class="pic">${icon(kindIcon(e.kind))}<img loading="lazy" data-hide src="${thumbUrl(share, full(e), e.mtime)}" alt=""></span>` : e.kind === 'audio' ? `<span class="pic">${icon('audio')}</span>` : docIcon(e.name));
  const link = e => (e.dir ? route(['files', share, ...full(e).split('/')]) : e.kind === 'video' ? route(['watch', share, ...full(e).split('/')]) : fileUrl(share, full(e), 1));
  const draw = () => {
    order();
    card.classList.toggle('grid-look', look === 'grid'); card.classList.toggle('some', sel.size > 0 || picking);
    $p('#f-n').textContent = `${plural(entries.length, found ? 'match' : 'item', found ? 'matches' : 'items')}`;
    const col = (k, l) => `<button class="clear ${sort[0] === k ? 'on' : ''}" data-sort="${k}" aria-label="Sort by ${l.toLowerCase()}">${l}${sort[0] === k ? icon('down', +sort[1] > 0 ? '' : 'flip') : ''}</button>`;
    morph($p('#f-head'), `<input type="checkbox" id="f-all" aria-label="Select everything" ${sel.size && sel.size === entries.length ? 'checked' : ''} ${found ? 'hidden' : ''}><span></span>${col('name', 'Name')}${col('mtime', 'Changed')}${col('size', 'Size')}<span></span>`);
    morph(list, entries.map((e, i) => `<div class="fr${sel.has(e.name) && !found ? ' sel' : ''}" data-key="${esc(full(e))}" data-i="${i}">${found ? '<span></span>' : `<input type="checkbox" data-sel aria-label="Select ${esc(e.name)}" ${sel.has(e.name) ? 'checked' : ''}>`}
        <span class="fp">${pic(e)}</span><a class="fn" href="${esc(link(e))}"><span class="cut">${esc(e.name)}</span>${e.path ? `<small class="cut">in ${esc(parentOf(e.path) || name)}</small>` : `<small class="cut fm">${e.dir ? when(e.mtime, false) : `${bytes(e.size)}, ${whenL(e.mtime, false)}`}</small>`}</a>
        <span class="fd">${when(e.mtime)}</span><span class="fs">${e.dir ? '' : bytes(e.size)}</span><button class="ib sm clear" data-more aria-label="Actions for ${esc(e.name)}">${icon('more')}</button></div>`).join('')
      || (q || found ? empty('search', 'Nothing found', found ? 'No file or folder in here has that in its name.' : 'Nothing in this folder has that in its name.') : empty('folder', 'This folder is empty', !w ? '' : phone.matches ? 'Press the blue arrow at the top to add files.' : 'Drop files here, or press Upload.')));
    if (q && !found) list.insertAdjacentHTML('beforeend', `<button class="clear deep" data-deep data-key="deep">${icon('search')}Search all folders in ${esc(name)} for “${esc(q)}”</button>`); if (q && !found) list._html = null;
    bar();
  };
  const bar = () => {
    const b = $p('#f-sel'), n = sel.size, was = !b.hidden;
    if (!n) { if (was && !b._out) { b._out = 1; anim(b, [{transform: 'none', opacity: 1}, {transform: 'translateY(40px)', opacity: 0}], 'quick').then(() => { b._out = 0; if (!sel.size) b.hidden = true; }); } return; }
    b.innerHTML = `<b>${n} selected</b><button data-a="zip">${icon('download')}<span>Download</span></button>${w ? `<button data-a="rename" ${n === 1 ? '' : 'disabled'}>${icon('edit')}<span>Rename</span></button><button class="soft-red" data-a="delete">${icon('trash')}<span>Delete</span></button>` : ''}<button class="ib clear" data-a="none" aria-label="Clear the selection">${icon('x')}</button>`;
    if (!was || b._out) { b.hidden = false; b._out = 0; anim(b, [{transform: 'translateY(60px)', opacity: 0}, {transform: 'none', opacity: 1}], 'snappy'); }
  };
  const reload = async () => { d = await api('api/files/list?' + qs({share, path})); if (!page.open) return; const now = new Set(d.entries.map(e => e.name)); [...sel].forEach(n => now.has(n) || sel.delete(n)); if (found) await deep(); else draw(); };
  const deep = async () => { const r = await api('api/files/search?' + qs({share, path, q})); if (!page.open || !q) return; found = r.results; sel.clear(); draw(); };

  const open = e => {
    const p = full(e), same = entries.filter(x => x.kind === e.kind && !x.dir);
    if (e.dir || e.kind === 'video') return location.hash = link(e).slice(1);
    if (e.kind === 'image') return lightbox(same.map(x => ({share, path: full(x), name: x.name})), same.indexOf(e), i => list.querySelector(`[data-key="${CSS.escape(full(same[i]))}"] .pic`));
    if (e.kind === 'audio') return playQueue(same.map(x => ({share, path: full(x), name: x.name, folder: parentOf(full(x))})), same.indexOf(e));
    if (OPENS.includes(ext(e.name))) return window.open(fileUrl(share, p, 1), '_blank', 'noopener');
    download(fileUrl(share, p));
  };
  const get = l => { if (l.length === 1 && !l[0].dir) download(fileUrl(share, full(l[0]))); else { download('api/files/zip?' + new URLSearchParams([['share', share], ...l.map(x => ['p', full(x)])])); toast('Packing into one file. The download starts in a moment.'); } };
  const rename = e => ask({title: 'Rename', ok: 'Rename', fields: [{name: 'name', label: 'Name', value: e.name, pick: e.dir ? e.name.length : stem(e.name).length}],
    run: async v => { if (v.name === e.name) return; await post('api/files/rename', {share, path: full(e), name: v.name.trim()}); sel.clear(); await reload(); toast('Renamed'); }});
  const remove = async l => {
    const ok = await ask({title: l.length === 1 ? `Delete “${l[0].name}”?` : `Delete ${l.length} items?`, text: `${l.some(x => x.dir) ? 'Everything inside goes too. ' : ''}You can’t get ${l.length === 1 ? 'it' : 'them'} back afterwards.`, ok: 'Delete', danger: true, ic: 'trash',
      run: () => post('api/files/delete', {share, paths: l.map(full)})});
    if (!ok) return;
    await Promise.all(l.slice(0, 30).map(e => collapse(list.querySelector(`[data-key="${CSS.escape(full(e))}"]`))));
    list._html = null; sel.clear(); await reload(); toast(`Deleted ${l.length === 1 ? '1 item' : l.length + ' items'}`);
  };
  const actions = (e, at) => menu(at, [
    e.dir || e.kind !== 'file' ? {label: e.dir ? 'Open' : e.kind === 'audio' || e.kind === 'video' ? 'Play' : 'View', ic: e.dir ? 'folder' : e.kind === 'image' ? 'image' : 'play', run: () => open(e)} : OPENS.includes(ext(e.name)) ? {label: 'Open', ic: 'file', run: () => open(e)} : null,
    {label: e.dir ? 'Download as a zip' : 'Download', ic: 'download', run: () => get([e])}, ...(w ? [{label: 'Rename…', ic: 'edit', run: () => rename(e)}, null, {label: 'Delete…', ic: 'trash', danger: true, run: () => remove([e])}] : [])].filter((x, i) => x || i), e.name);

  const pick = (i, on, range) => { const [a, b] = range && last >= 0 ? [Math.min(last, i), Math.max(last, i)] : [i, i]; for (let k = a; k <= b; k++) on ? sel.add(entries[k].name) : sel.delete(entries[k].name); last = i; draw(); };
  list.onclick = e => {
    if (e.target.closest('[data-deep]')) return deep().catch(fail);
    const r = e.target.closest('.fr'); if (!r) return; const i = +r.dataset.i, en = entries[i];
    if (e.target.matches('[data-sel]')) return pick(i, e.target.checked, e.shiftKey);
    if (e.target.closest('[data-more]')) return actions(en, e.target.closest('[data-more]'));
    if (e.metaKey || e.ctrlKey) { if (e.target.closest('a') && !found) { e.preventDefault(); pick(i, !sel.has(en.name)); } return; }
    e.preventDefault();
    if (picking && !found) return pick(i, !sel.has(en.name));
    open(en);
  };
  list.oncontextmenu = e => { const r = e.target.closest('.fr'); if (r && !phone.matches) { e.preventDefault(); actions(entries[+r.dataset.i], {getBoundingClientRect: () => new DOMRect(e.clientX + 236, e.clientY - 6, 0, 0)}); } };
  $p('#f-head').onclick = e => {
    if (e.target.id === 'f-all') { if (e.target.checked) entries.forEach(x => sel.add(x.name)); else sel.clear(); return draw(); }
    const b = e.target.closest('[data-sort]'); if (b) setSort(b.dataset.sort);
  };
  const setSort = k => { sort = [k, sort[0] === k ? -sort[1] : k === 'name' ? 1 : -1]; store.set('sort', sort); draw(); };
  const setPick = on => { picking = on; if (!on) sel.clear(); draw(); };
  $p('#f-more').onclick = e => menu(e.currentTarget, [...(found ? [] : [{label: picking ? 'Stop selecting' : 'Select files', ic: picking ? 'x' : 'pick', run: () => setPick(!picking)}, {label: sel.size === entries.length && sel.size ? 'Select none' : 'Select everything', ic: 'picks', run: () => { const all = sel.size === entries.length; sel.clear(); if (!all) entries.forEach(x => sel.add(x.name)); draw(); }}, null]),
    {label: 'Sort by name', ic: sort[0] === 'name' ? 'check' : 'none', run: () => setSort('name')}, {label: 'Sort by date', ic: sort[0] === 'mtime' ? 'check' : 'none', run: () => setSort('mtime')}, {label: 'Sort by size', ic: sort[0] === 'size' ? 'check' : 'none', run: () => setSort('size')}]);
  segs(page.el, v => { look = v; store.set('files-look', v); draw(); });
  $p('#f-sel').onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a, l = entries.filter(x => sel.has(x.name));
    if (a === 'zip') get(l); if (a === 'rename') rename(l[0]); if (a === 'delete') remove(l); if (a === 'none') setPick(false);
  };
  let qt; const Q = $p('#f-q');
  Q.oninput = () => { q = Q.value.trim().toLowerCase(); found = null; clearTimeout(qt); draw(); };
  Q.onkeydown = e => { if (e.key === 'Enter' && q) deep().catch(fail); if (e.key === 'Escape') { Q.value = ''; q = ''; found = null; draw(); } };
  const keys = e => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox' || $('dialog[open]')) return;
    if (e.key === 'Escape' && (sel.size || picking)) setPick(false);
    if (e.key === 'Delete' && w && sel.size) remove(entries.filter(x => sel.has(x.name)));
    if (e.key === 'a' && (e.ctrlKey || e.metaKey) && !found) { e.preventDefault(); entries.forEach(x => sel.add(x.name)); draw(); }
  };
  addEventListener('keydown', keys); page.leave(() => removeEventListener('keydown', keys));
  if (w) {
    const newDir = () => ask({title: 'New folder', ok: 'Create', fields: [{name: 'name', label: 'Name', placeholder: 'Holiday photos'}], run: async v => { await post('api/files/mkdir', {share, path, name: v.name.trim()}); await reload(); flash(joinPath(path, v.name.trim())); }});
    $p('#f-dir').onclick = newDir;
    $p('#f-up').onclick = e => menu(e.currentTarget, [{label: 'Choose files…', ic: 'file', run: () => $p('#f-file').click()}, {label: 'Choose a whole folder…', ic: 'folder', run: () => $p('#f-folder').click()}, ...(phone.matches ? [null, {label: 'New folder…', ic: 'plus', run: newDir}] : [])], phone.matches ? 'Upload' : '');
    ['#f-file', '#f-folder'].forEach(s => { $p(s).onchange = e => { uploadFiles([...e.target.files], share, path); e.target.value = ''; }; });
    let depth = 0; const m = $('#view'), files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    m.ondragenter = e => { if (files(e)) { e.preventDefault(); depth++; card.classList.add('over'); } };
    m.ondragover = e => { if (files(e)) e.preventDefault(); };
    m.ondragleave = () => { if (--depth <= 0) { depth = 0; card.classList.remove('over'); } };
    m.ondrop = e => { e.preventDefault(); depth = 0; card.classList.remove('over'); if (e.dataTransfer.files.length) uploadFiles([...e.dataTransfer.files], share, path); };
    page.leave(() => { m.ondragenter = m.ondragover = m.ondragleave = m.ondrop = null; });
  }
  const flash = k => { const r = list.querySelector(`[data-key="${CSS.escape(k)}"]`); if (r) { r.scrollIntoView({block: 'nearest'}); anim(r, [{backgroundColor: 'color-mix(in srgb,var(--link) 34%,transparent)'}, {backgroundColor: 'transparent'}], {duration: 1400, easing: 'ease-out'}); } };
  const changed = e => { if (e.detail.share === share && (e.detail.path === path || e.detail.path.startsWith(path + '/') || !path)) reload().catch(() => {}); };
  document.addEventListener('files-changed', changed); page.leave(() => document.removeEventListener('files-changed', changed));
  draw();
}

// ------------------------------------------------------------------ uploads
/* Uploads go up in 32 MB pieces. If the network drops or the PC sleeps, each file picks up where
   it stopped; uploading the same file again later also resumes instead of starting over. */
const CHUNK = 32 * 1024 * 1024;
const UP = {active: 0, rows: [], open: false};
addEventListener('beforeunload', e => { if (UP.active) { e.preventDefault(); e.returnValue = ''; } });
const eta = s => (!isFinite(s) || s <= 0 ? '' : s < 60 ? `${Math.ceil(s)} sec` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`);

function putChunk(url, blob, onProgress, row) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    row.xhr = x;
    x.open('PUT', url);
    x.setRequestHeader('X-Stratum', '1');
    x.upload.onprogress = e => onProgress(e.loaded);
    x.onload = () => {
      let data = {}; try { data = JSON.parse(x.responseText); } catch (e) {}
      if (x.status < 300) res(data); else { const err = new Error(data.error || x.statusText || 'The upload failed'); err.status = x.status; rej(err); }
    };
    x.onerror = x.ontimeout = () => rej(new Error('Connection lost'));
    x.onabort = () => rej(new Error('cancelled'));
    x.send(blob);
  });
}

async function uploadOne(row) {
  const f = row.file, base = {share: row.share, path: row.path, name: row.name, total: f.size}, statusUrl = 'api/files/upload-status?' + qs(base);
  let offset = (await api(statusUrl)).received, tries = 0;
  row.done = offset; row.note = offset ? `Carrying on from ${bytes(offset)}` : '';
  while (true) {
    if (row.cancelled) throw new Error('cancelled');
    const end = Math.min(offset + CHUNK, f.size);
    try {
      const r = await putChunk('api/files/upload?' + qs({...base, offset}), f.slice(offset, end), n => { row.done = offset + n; row.note = ''; upDraw(); }, row);
      tries = 0; offset = r.received; row.done = offset; upDraw();
      if (r.done) return r;
    } catch (e) {
      if (row.cancelled) throw new Error('cancelled');
      if (e.status && e.status !== 409 && e.status < 500) throw e;          // e.g. no permission, disk full
      if (++tries > 60) throw new Error('Gave up: the server could not be reached. Upload the same file again to carry on.');
      for (let i = Math.min(2 * tries, 15); i > 0; i--) { if (row.cancelled) throw new Error('cancelled'); row.note = `${said(e).replace(/\.$/, '')}. Trying again in ${i} s`; upDraw(); await sleep(1000); }
      try { offset = (await api(statusUrl)).received; row.done = offset; } catch (err) {}
    }
  }
}

function upBox() {
  let box = $('#uploads'); if (box) return box;
  box = document.createElement('section'); box.id = 'uploads'; box.setAttribute('aria-label', 'Uploads');
  box.innerHTML = `<div class="up-h"><button class="clear up-t" id="up-open" aria-expanded="false"><svg class="up-r" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="14"/><circle class="on" cx="18" cy="18" r="14" stroke-dasharray="${2 * Math.PI * 14}" stroke-dashoffset="${2 * Math.PI * 14}"/></svg><span class="grow"><b class="cut"></b><small class="cut"></small></span>${icon('down')}</button><button class="ib sm clear" id="up-x" aria-label="Close">${icon('x')}</button></div><div class="up-l" id="up-l" hidden></div>`;
  document.body.append(box);
  anim(box, [{opacity: 0, transform: 'translateY(40px)'}, {opacity: 1, transform: 'none'}], 'snappy');
  $('#up-open').onclick = () => { UP.open = !UP.open; $('#up-l').hidden = !UP.open; $('#up-open').setAttribute('aria-expanded', UP.open); upDraw(true); if (UP.open) anim($('#up-l'), [{height: 0, opacity: 0}, {height: $('#up-l').offsetHeight + 'px', opacity: 1}], 'smooth'); };
  $('#up-x').onclick = async () => {
    if (UP.active && !await sure('Stop uploading?', 'Files that are done stay on the server. The rest can carry on later: just upload them again.', 'Stop')) return;
    UP.rows.forEach(r => { if (!r.end) { r.cancelled = true; r.xhr?.abort(); } }); upClose();
  };
  $('#up-l').onclick = e => { const b = e.target.closest('[data-u]'); if (b) { const r = UP.rows[+b.dataset.u]; r.cancelled = true; r.xhr?.abort(); if (!r.busy) { r.end = 'cancelled'; upDraw(true); } } };
  return box;
}
function upClose() { const b = $('#uploads'); UP.rows = []; UP.open = false; UP.t0 = 0; if (b) anim(b, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(30px)'}], 'quick', {fill: 'both'}).then(() => b.remove()); }
let upLast = 0;
function upDraw(now) {
  const t = performance.now(); if (!now && t - upLast < 200) return; upLast = t;
  const box = $('#uploads'); if (!box) return;
  const R = UP.rows, all = R.reduce((a, r) => a + r.file.size, 0), done = R.reduce((a, r) => a + (r.end === 'ok' ? r.file.size : r.end ? r.file.size : r.done), 0), left = R.filter(r => !r.end).length, bad = R.filter(r => r.end && r.end !== 'ok').length, good = R.filter(r => r.end === 'ok').length;
  if (!UP.t0) { UP.t0 = t; UP.d0 = done; }
  const secs = (t - UP.t0) / 1000, speed = secs > 1.5 ? (done - UP.d0) / secs : 0, p = all ? done / all : 1;
  $('b', box).textContent = left ? `Uploading ${R.length === 1 ? R[0].name : plural(left, 'file')}` : bad ? `${good} of ${R.length} uploaded` : R.length === 1 ? 'Uploaded' : `${R.length} files uploaded`;
  $('small', box).textContent = left ? `${bytes(done)} of ${bytes(all)}${speed > 0 && all > done ? `, ${eta((all - done) / speed)} left` : ''}` : bad ? 'See the list for what went wrong' : R.length === 1 ? R[0].name : bytes(all);
  $('.up-r .on', box).style.strokeDashoffset = 2 * Math.PI * 14 * (1 - p); $('.up-r', box).classList.toggle('bad', !left && bad > 0); $('.up-r', box).classList.toggle('ok', !left && !bad);
  if (UP.open) morph($('#up-l'), R.map((r, i) => `<div class="up-u" data-key="${i}"><div class="grow"><span class="cut">${esc(r.name)}</span>${r.end ? '' : meter(r.file.size ? r.done / r.file.size * 100 : 0, '').replace('meter', 'meter thin')}
     <small class="cut ${r.end === 'ok' ? 'ok' : r.end && r.end !== 'cancelled' ? 'bad' : ''}">${r.end === 'ok' ? 'Done' : r.end === 'cancelled' ? 'Stopped. Upload it again to carry on.' : r.end ? esc(r.end) : r.note ? esc(r.note) : r.busy ? `${Math.floor(r.file.size ? r.done / r.file.size * 100 : 100)}% of ${bytes(r.file.size)}${speed > 0 ? ', ' + rate(speed) : ''}` : 'Waiting'}</small></div>${r.end ? '' : `<button class="ib sm clear" data-u="${i}" aria-label="Stop ${esc(r.name)}">${icon('x')}</button>`}</div>`).join(''));
}
async function uploadFiles(list, share, path, onDone) {
  if (!list.length) return;
  clearTimeout(UP.hide);
  const rows = list.map(f => ({file: f, name: f.webkitRelativePath || f.name, share, path, done: 0, note: '', end: ''}));
  UP.rows.push(...rows); UP.active++; UP.t0 = 0; upBox(); upDraw(true);
  let ok = 0;
  for (const r of rows) {
    if (r.cancelled) { r.end = 'cancelled'; continue; }
    r.busy = true;
    try { await uploadOne(r); r.end = 'ok'; ok++; } catch (e) { r.end = said(e); }
    r.busy = false; upDraw(true);
  }
  UP.active--; upDraw(true);
  if (ok) document.dispatchEvent(new CustomEvent('files-changed', {detail: {share, path}}));
  if (!UP.active && UP.rows.length && UP.rows.every(r => r.end === 'ok')) UP.hide = setTimeout(() => { if (!UP.active) upClose(); }, 5000);
  if (onDone) onDone();
}
// Something is going on that a reload would interrupt.
function busyNow() { const v = $('video'), f = document.activeElement; return UP.active > 0 || (P.queue.length > 0 && !P.audio.paused) || (!!v && !v.paused) || !!f && /INPUT|TEXTAREA/.test(f.tagName) || !!$('.st-term'); }
