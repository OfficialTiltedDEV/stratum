'use strict';
/* Settings (for admins) and Account. Everything is saved the moment you change it: there is no Save button to forget.
   On a computer the list of settings stands on the left; on a phone each one opens as its own page. */

const SETS = [
  [['updates', 'Updates and restart', 'refresh', '#6b6b76'], ['notifications', 'Notifications', 'bell', '#e5484d']],
  [['people', 'People', 'people', '#2f6bf0'], ['folders', 'Shared folders', 'folder', '#1f9bde']],
  [['media', 'Films and posters', 'film', '#7a5af0'], ['screens', 'TVs and tablets', 'tv', '#12a07a']],
  [['network', 'Devices at home', 'wifi', '#0a93b8'], ['electricity', 'Electricity', 'bolt', '#e8960c'], ['services', 'Watched services', 'pulse', '#d6498f']],
];
const tile = (ic, colour) => `<span class="tl" style="--tc:${colour}">${icon(ic)}</span>`;
const li = (title, sub, right = '', left = '', attrs = '') => `<div class="li" ${attrs}>${left}<div class="t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${right}</div>`;
const group = (body, cap = '', title = '') => `${title ? `<h3 class="g-h">${title}</h3>` : ''}<section class="card g">${body}</section>${cap ? `<p class="g-c">${cap}</p>` : ''}`;
const saved = () => toast('Saved');

function viewAdmin(parts, page) {
  if (!ME.user.admin) return viewDashboard(parts, page);
  const all = SETS.flat(), mob = phone.matches, first = all[0][0], pick = id => (all.some(s => s[0] === id) ? id : mob ? '' : first);
  const flip = () => again(); phone.addEventListener('change', flip); page.leave(() => phone.removeEventListener('change', flip));
  let part = null; page.leave(() => part && part.close());
  const nav = `<nav class="set-n" aria-label="Settings"><i class="set-on"></i>${SETS.map(g => `<div class="set-g">${g.map(([id, name, ic, c]) => `<a href="#/admin/${id}" data-s="${id}">${tile(ic, c)}<span class="cut">${name}</span><small class="cut" data-sum="${id}"></small>${icon('right')}</a>`).join('')}</div>`).join('')}</nav>`;
  const mark = id => {
    page.$$('.set-n a').forEach(a => { const on = a.dataset.s === id; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const a = page.$('.set-n .on'), m = page.$('.set-on'); if (!a || !m) return;
    if (!m._on) m.style.transition = 'none'; m.style.transform = `translateY(${a.offsetTop}px)`; m.style.height = a.offsetHeight + 'px'; if (!m._on) { m.offsetWidth; m.style.transition = ''; m._on = 1; }
  };
  const show = id => {
    const s = all.find(x => x[0] === id), was = part; if (was) was.close();
    const p = part = new Page('set', 'admin', [id]); p.title = () => {};
    page.title(mob ? s[1] : 'Settings', mob ? ['Settings', '#/admin'] : null); if (!mob) document.title = `${s[1]} – ${STATS ? STATS.host.hostname : 'Stratum'}`;
    p.el.innerHTML = `<${mob ? 'h1' : 'h2'} class="set-h">${s[1]}</${mob ? 'h1' : 'h2'}><div class="set-c"><div class="bone c"></div></div>`; p.c = $('.set-c', p.el); p.draw = h => { if (p.open) morph(p.c, h); };
    p.sum = t => { const e = page.$(`[data-sum="${id}"]`); if (e) e.textContent = t; };
    page.$('.set-b').replaceChildren(p.el); mark(id); if (was) anim(p.el, [{opacity: 0}, {opacity: 1}], {duration: 180, easing: 'ease-out'});
    const bad = e => { if (e.status !== 401 && p.open) { p.c._html = null; p.draw(empty('alert', 'This didn’t load', esc(said(e)), '<button type="button" data-again>Try again</button>')); $('[data-again]', p.c).onclick = () => show(id); } };
    try { return Promise.resolve(SET[id](p)).catch(bad); } catch (e) { bad(e); }
  };
  const id = pick(parts[0]);
  page.draw(mob && id ? '<div class="set-b"></div>' : `<header class="head"><div class="head-t"><h1>Settings</h1></div></header><div class="set">${nav}${mob ? '' : '<div class="set-b"></div>'}</div>`);
  if (mob && !id) { page.title('Settings'); return sums(page); }
  page.inside = r => { const to = pick(r[0]); if (mob || !to || !page.open) return false; show(to); if (scrollY > 60) scrollTo({top: 0}); return true; };
  if (!mob) sums(page);
  return show(id);
}

// The short state on the right of each entry on a phone: "On", "4 ready", "9 online".
async function sums(page) {
  const put = (id, t) => { const e = page.$(`[data-sum="${id}"]`); if (e && page.open) e.textContent = t; };
  page.health(H => { const u = (H.health || {}).updates || {}; put('updates', u.reboot_required ? 'Restart needed' : u.pending ? `${u.pending} ready` : H.health ? 'Up to date' : ''); });
  const get = (path, f) => api(path).then(f).catch(() => {});
  await Promise.all([get('api/admin/notify', n => put('notifications', n.enabled ? 'On' : 'Off')), get('api/admin/users', u => put('people', u.users.length)),
    get('api/admin/config', c => { put('folders', c.shares.length); put('services', c.services.length); }), get('api/admin/meta', m => put('media', !m.enabled ? 'Off' : m.has_tmdb_key ? 'TMDB' : 'Wikipedia')),
    get('api/tvs', t => put('screens', t.tvs.length ? plural(t.tvs.length, 'TV') : '')), get('api/admin/devices', d => put('network', `${d.devices.filter(v => v.online).length} online`)),
    get('api/admin/energy', e => put('electricity', e.settings.area === 'fixed' ? 'Fixed price' : e.settings.area))]);
}

const hero = (state, ic, title, text, acts = '') => `<section class="card hero ${state}" data-key="hero"><span class="hero-i">${ic === 'spin' ? SPIN : icon(ic)}</span><div class="grow"><h3>${title}</h3><p>${text}</p></div>${acts ? `<div class="acts">${acts}</div>` : ''}</section>`;
const steps = list => `<ol class="steps">${list.map(s => `<li><div>${s}</div></li>`).join('')}</ol>`;

const SET = {
  // ------------------------------------------------------ updates, restart
  async updates(p) {
    let H = null, job = '', since = 0, began = 0;
    const draw = () => {
      const u = (H.health || {}).updates || {}, n = u.pending || 0, checked = H.age != null ? `Checked ${agoS(H.age)}.` : '';
      const list = (u.packages || []).slice(0, 8), check = '<button type="button" data-a="refresh">Check now</button>';
      const top = job === 'update' ? hero('', 'spin', 'Installing updates', 'This can take a few minutes. You can leave this page.')
        : job === 'refresh' ? hero('', 'spin', 'Looking for updates', 'This takes about half a minute.')
        : !H.health ? hero('', 'refresh', 'Not checked yet', 'Stratum looks for updates a minute after it starts.', check)
        : u.supported === false ? hero('', 'info', 'Updates can’t be handled here', 'Stratum can install updates on Debian and Ubuntu.')
        : u.reboot_required ? hero('warn', 'power', 'A restart is needed', `Some updates only start working after the server restarts. ${checked}`, '<button type="button" class="primary" data-a="reboot">Restart…</button>')
        : n ? hero('blue', 'download', `${plural(n, 'update')} ready`, `${u.security ? `${u.security === n ? 'All' : u.security} of them fix security problems. ` : ''}${list.length ? esc(list.join(', ')) + (n > list.length ? ` and ${n - list.length} more` : '') + '. ' : ''}${checked}`, `<button type="button" class="primary" data-a="update">Install</button>${check}`)
        : hero('ok', 'check', 'Everything is up to date', checked, check);
      p.draw(top + group(li('Security updates by themselves', u.auto ? 'Linux installs them every day. You don’t have to do anything.' : 'Turned off. Type <code>sudo stratum update</code> in the terminal once to turn them on.', pill(u.auto ? 'On' : 'Off', u.auto ? 'ok' : 'warn'))
          + li(`Stratum ${esc(ME.version)}`, 'To get the newest version, type <code>sudo stratum update</code> in the terminal.', `<button type="button" class="sm" data-copy="sudo stratum update">${icon('copy')}<span>Copy</span></button>`))
        + group(li('Restart the server', 'Takes a minute or two. Films, uploads and terminals are cut off.', '<button type="button" class="sm soft-red" data-a="reboot">Restart…</button>'))
        + (H.action_log ? `<details class="log" data-key="log"><summary>${icon('right')}What the server did last</summary><pre>${esc(H.action_log)}</pre></details>` : ''));
      p.sum(u.reboot_required ? 'Restart needed' : n ? `${n} ready` : H.health ? 'Up to date' : '');
    };
    const load = async () => {
      H = await api('api/health');
      if (job && ((H.health || {}).collected_at || 0) !== since) { toast(job === 'update' ? 'Updates installed' : 'Checked'); job = ''; pollHealth(); }
      if (job && Date.now() - began > (job === 'update' ? 36e5 : 18e4)) job = '';
      if (p.open) draw();
    };
    p.c.addEventListener('click', async e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const a = b.dataset.a;
      if (a === 'reboot') {
        if (!await sure('Restart the server?', 'Everything on it stops for a minute or two: films, uploads, apps and terminals. This page comes back by itself.', 'Restart')) return;
        try { await post('api/admin/action', {action: a}); RESTARTING = Date.now(); toast('The server restarts in a few seconds'); } catch (err) { fail(err); }
        return;
      }
      try { since = (H.health || {}).collected_at || 0; began = Date.now(); await post('api/admin/action', {action: a}); job = a; draw(); } catch (err) { fail(err); }
    });
    await load(); p.every(3000, () => (job ? load() : null));
  },

  // ---------------------------------------------------------- notifications
  async notifications(p) {
    let N = await api('api/admin/notify');
    const topic = () => 'stratum-' + [...crypto.getRandomValues(new Uint8Array(9))].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 16);
    const save = async ch => { try { N = await post('api/admin/notify', {...N, ...ch}); p.sum(N.enabled ? 'On' : 'Off'); } catch (e) { fail(e); p.c._html = null; } draw(); };
    const draw = () => {
      p.draw(group(toggle('on', 'Send alerts to your phone', N.enabled, 'You find out about a full disk or a stopped fan wherever you are, through the free app ntfy.'))
        + (!N.enabled ? '' : group(steps([
          'Get the app <b>ntfy</b> on your phone, from the <a href="https://apps.apple.com/app/ntfy/id1625396347" target="_blank" rel="noopener noreferrer">App Store</a> or <a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" target="_blank" rel="noopener noreferrer">Google Play</a>.',
          `Press <b>+</b> in the app and type this topic exactly:<span class="code-l"><code>${esc(N.topic)}</code><button type="button" class="sm" data-copy="${esc(N.topic)}">${icon('copy')}<span>Copy</span></button></span>`,
          `Check that it works.<span class="code-l"><button type="button" class="sm" data-a="test">${icon('bell')}<span>Send a test</span></button></span>`]), '', 'Set up your phone')
          + group(options('min_severity', [['info', 'Everything', 'Also small things, like a restart that is needed'], ['warn', 'Warnings and problems', 'And when a new device joins your network'], ['crit', 'Only serious problems', 'A disk that is failing, a fan that has stopped']], N.min_severity), '', 'Tell me about')
          + group(li('Topic', 'Anyone who knows it can read your alerts. Make a new one if you shared it by mistake.', '<button type="button" class="sm" data-a="new">New topic…</button>')
            + li('Server', esc(N.server.replace(/^https:\/\//, '')), '<button type="button" class="sm" data-a="server">Change…</button>'))));
    };
    p.c.addEventListener('change', e => { if (e.target.name === 'on') save({enabled: e.target.checked, topic: N.topic || topic()}); });
    p.c.addEventListener('click', async e => {
      const o = e.target.closest('.opt'), b = e.target.closest('[data-a]');
      if (o) return save({min_severity: o.dataset.v}); if (!b) return; const a = b.dataset.a;
      if (a === 'test') { b.classList.add('busy'); try { await post('api/admin/notify/test'); toast('Sent. Look at your phone.'); } catch (err) { fail(err); } b.classList.remove('busy'); }
      if (a === 'new' && await sure('Make a new topic?', 'The old one stops working. Remove it in the ntfy app and add the new one.', 'New topic', false)) save({topic: topic()});
      if (a === 'server') { const v = await ask({title: 'ntfy server', text: 'Only change this if you run your own ntfy server.', ok: 'Save', fields: [{name: 'server', label: 'Address', value: N.server, placeholder: 'https://ntfy.sh'}], run: async x => { N = await post('api/admin/notify', {...N, server: x.server}); }}); if (v) { draw(); saved(); } }
    });
    draw();
  },

  // ---------------------------------------------------------------- people
  async people(p) {
    let U = (await api('api/admin/users')).users;
    const change = async (body, msg) => { try { U = (await post('api/admin/users', body)).users; draw(); if (msg) toast(msg); } catch (e) { fail(e); } };
    const draw = () => { p.sum(U.length); p.draw(group(U.map(u => li(esc(u.name) + (u.name === ME.user.name ? ' <span class="dim">(you)</span>' : ''), [u.admin ? 'Admin' : '', u.readonly ? 'Can look and play, not change anything' : 'Can add, change and delete files'].filter(Boolean).join('. '),
        `<button type="button" class="ib clear" data-u="${esc(u.name)}" aria-label="Change ${esc(u.name)}">${icon('more')}</button>`, `<span class="face">${esc(u.name[0])}</span>`, `data-key="${esc(u.name)}"`)).join('')
      + `<button type="button" class="clear add" data-add>${icon('plus')}Add a person</button>`, 'Give everyone at home their own name and password. Then everybody has their own place in films, and you can choose who may delete things.')); };
    p.c.addEventListener('click', async e => {
      if (e.target.closest('[data-add]')) {
        const v = await ask({title: 'Add a person', ok: 'Add', fields: [{name: 'username', label: 'Name to sign in with', placeholder: 'kari', max: 32}, {name: 'password', label: 'Password', type: 'password', min: 8, auto: 'new-password', note: 'At least 8 characters.'},
          {name: 'write', type: 'switch', label: 'Can change files', value: true, note: 'Upload, rename and delete'}, {name: 'admin', type: 'switch', label: 'Admin', note: 'Settings, terminal, apps and disks'}],
          run: async x => { U = (await post('api/admin/users', {action: 'add', username: x.username, password: x.password, admin: x.admin, readonly: !x.write})).users; }});
        if (v) { draw(); toast(`${v.username} can sign in now`); }
      }
      const b = e.target.closest('[data-u]'); if (!b) return; const u = U.find(x => x.name === b.dataset.u), me = u.name === ME.user.name, up = c => change({action: 'update', username: u.name, ...c}, 'Saved');
      menu(b, [{label: 'Change password…', ic: 'key', run: () => ask({title: `New password for ${u.name}`, text: me ? 'Your other devices are signed out.' : `${u.name} is signed out everywhere and uses the new one from now on.`, ok: 'Change', fields: [{name: 'password', label: 'New password', type: 'password', min: 8, auto: 'new-password', note: 'At least 8 characters.'}], run: x => post('api/admin/users', {action: 'update', username: u.name, password: x.password})}).then(v => v && toast('Password changed'))},
        {label: u.readonly ? 'Let them change files' : 'Look only, no changes', ic: u.readonly ? 'edit' : 'lock', run: () => up({readonly: !u.readonly})},
        ...(me ? [] : [{label: u.admin ? 'Take away admin' : 'Make admin', ic: 'shield', run: async () => { if (u.admin || await sure(`Make ${u.name} an admin?`, 'Admins can change everything here: people, disks, apps and the terminal.', 'Make admin', false)) up({admin: !u.admin}); }},
          null, {label: 'Remove…', ic: 'trash', danger: true, run: async () => { if (await sure(`Remove ${u.name}?`, `${u.name} can’t sign in any more. Files are not touched.`, 'Remove')) change({action: 'delete', username: u.name}, `${u.name} is removed`); }}])], u.name);
    });
    draw();
  },

  // -------------------------------------------------------- shared folders
  async folders(p) {
    let C = await api('api/admin/config');
    const save = async shares => { C = await post('api/admin/config', {shares, services: C.services}); forgetLibrary(); };
    const draw = () => { p.sum(C.shares.length); p.draw(group(C.shares.map((s, i) => `<button type="button" class="clear li tap" data-i="${i}" data-key="${esc(s.name)}">${FOLD}<div class="t"><b>${esc(s.name)}</b><small>${esc([s.media && 'Shows up in Videos, Music and Photos', s.readonly && 'can’t be changed', s.allow && s.allow.length ? 'only for ' + s.allow.join(' and ') : ''].filter(Boolean).join(', ') || 'Files for everyone').replace(/^./, m => m.toUpperCase())}</small></div>${icon('right')}</button>`).join('')
      + `<button type="button" class="clear add" data-add>${icon('plus')}Share another folder</button>`, `A shared folder is what people see under Files. A new disk gets one by itself when you set it up under <a href="#/disks">Disks</a>.`)); };
    const edit = i => {
      const s = C.shares[i] || {name: '', path: '', media: false, readonly: false, allow: []}, some = s.allow && s.allow.length;
      return ask({title: C.shares[i] ? s.name : 'Share a folder', text: C.shares[i] ? '' : 'Pick a folder that is already on the server. Stratum’s own account must be allowed to read it.', ok: C.shares[i] ? 'Save' : 'Share',
        fields: [{name: 'name', label: 'Name', value: s.name, placeholder: 'Holiday films', max: 40}, {name: 'path', label: 'Folder on the server', value: s.path, placeholder: '/srv/films'},
          {name: 'media', type: 'switch', label: 'Films, music or photos', value: s.media, note: 'Show what’s in it under Videos, Music and Photos'}, {name: 'readonly', type: 'switch', label: 'Protect from changes', value: s.readonly, note: 'Nobody can upload, rename or delete'},
          {name: 'everyone', type: 'switch', label: 'Everyone can see it', value: !some}],
        after: `<div class="only"><p class="lbl">Who can see it</p>${C.users.map(u => `<label class="ck"><input type="checkbox" name="u:${esc(u)}" ${some && s.allow.includes(u) ? 'checked' : ''}><span>${esc(u)}</span></label>`).join('')}</div>`,
        extra: C.shares[i] && {label: 'Stop sharing…', run: async () => { if (await ask({title: `Stop sharing ${s.name}?`, text: 'It disappears from Files and the media pages. Everything in the folder stays on the disk.', ok: 'Stop sharing', danger: true, run: () => save(C.shares.filter((_, k) => k !== i))})) { draw(); toast(`${s.name} is no longer shared`); } }},
        run: async v => {
          const allow = v.everyone ? [] : C.users.filter(u => v['u:' + u]); if (!v.everyone && !allow.length) throw new Error('Choose at least one person, or turn on “Everyone can see it”.');
          const n = {name: v.name.trim(), path: v.path.trim(), media: v.media, readonly: v.readonly, allow}; await save(C.shares[i] ? C.shares.map((x, k) => (k === i ? n : x)) : [...C.shares, n]);
        }}).then(v => { if (v) { draw(); toast(C.shares[i] ? 'Saved' : 'Shared'); } });
    };
    p.c.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) edit(+b.dataset.i); if (e.target.closest('[data-add]')) edit(-1); });
    draw();
  },

  // ----------------------------------------------------- films and posters
  async media(p) {
    const LANG = [['en-US', 'English'], ['nb-NO', 'Norwegian'], ['sv-SE', 'Swedish'], ['da-DK', 'Danish'], ['fi-FI', 'Finnish'], ['de-DE', 'German'], ['fr-FR', 'French'], ['es-ES', 'Spanish'], ['nl-NL', 'Dutch'], ['pl-PL', 'Polish'], ['th-TH', 'Thai']];
    let [M, C] = await Promise.all([api('api/admin/meta'), api('api/admin/config')]);
    const save = async (ch, msg = 'Saved') => { try { M = await post('api/admin/meta', {enabled: M.enabled, tmdb_key: null, language: M.language, ...ch}); forgetLibrary(); toast(msg); } catch (e) { fail(e); p.c._html = null; } draw(); };
    const draw = () => {
      const hw = C.hw || {}, how = !C.ffmpeg ? null : hw.nvenc ? 'The NVIDIA graphics card does it' : hw.vaapi ? 'Intel Quick Sync does it' : 'The processor does it';
      p.sum(!M.enabled ? 'Off' : M.has_tmdb_key ? 'TMDB' : 'Wikipedia');
      p.draw(group(toggle('on', 'Get posters and descriptions', M.enabled, 'Stratum looks up films and series by their file name.')
          + (M.enabled ? li('Where they come from', M.has_tmdb_key ? 'TMDB: good posters, ratings and your language.' : 'Wikipedia, in English. With a free key from TMDB you get better posters, ratings and your own language.', M.has_tmdb_key ? '<button type="button" class="sm" data-a="unkey">Remove key…</button>' : '<button type="button" class="sm" data-a="key">Add a key…</button>')
            + (M.has_tmdb_key ? li('Language', '', `<select name="lang" aria-label="Language">${(LANG.some(l => l[0] === M.language) ? LANG : [[M.language, M.language], ...LANG]).map(([v, l]) => `<option value="${esc(v)}" ${v === M.language ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`) : '') : ''))
        + group(li('Converting video', how ? `Needed when a browser or phone can’t play a file as it is. ${how}.` : 'The program ffmpeg is missing, so some videos won’t play in the browser. Type <code>sudo apt install ffmpeg</code> in the terminal.', how ? pill(hw.nvenc || hw.vaapi ? 'Fast' : 'Works', hw.nvenc || hw.vaapi ? 'ok' : '') : pill('Missing', 'warn'))
          + (how && hw.status ? li('Graphics card', esc(hw.status)) : ''))
        + group(li('Look for new files', 'Stratum does this by itself. Do it now if something is missing.', '<button type="button" class="sm" data-a="scan">Look now</button>')));
    };
    p.c.addEventListener('change', e => { if (e.target.name === 'on') save({enabled: e.target.checked}, e.target.checked ? 'Posters are on. They come in one by one.' : 'Posters are off'); if (e.target.name === 'lang') save({language: e.target.value}, 'Saved. Texts are fetched again.'); });
    p.c.addEventListener('click', async e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const a = b.dataset.a;
      if (a === 'scan') { try { await post('api/media/rescan'); forgetLibrary(); toast('Looking through your folders'); } catch (err) { fail(err); } }
      if (a === 'key') { const v = await ask({title: 'Add a TMDB key', html: steps(['Make a free account at <a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener noreferrer">themoviedb.org</a>.', 'Open Settings there, then API, and ask for a key.', 'Copy the API key and paste it here.']), ok: 'Add', fields: [{name: 'key', label: 'API key or read access token', type: 'password'}],
        run: async x => { M = await post('api/admin/meta', {enabled: true, tmdb_key: x.key.trim(), language: M.language}); forgetLibrary(); }}); if (v) { draw(); toast('Posters are fetched again, one by one'); } }
      if (a === 'unkey' && await sure('Remove the TMDB key?', 'Stratum uses Wikipedia for new films. The posters you have stay.', 'Remove')) save({tmdb_key: ''}, 'The key is removed');
    });
    draw();
  },

  // ------------------------------------------------------- TVs and tablets
  async screens(p) {
    let D = {panels: [], pending: []}, T = [];
    const draw = () => {
      p.sum(T.length ? plural(T.length, 'TV') : ''); const url = location.origin + '/panel';
      p.draw(D.pending.map(x => `<section class="card hero blue" data-key="p${esc(x.code)}"><span class="hero-i">${icon('tablet')}</span><div class="grow"><h3>A screen wants to connect</h3><p>It shows <b class="num code-n">${esc(x.code.slice(0, 3))} ${esc(x.code.slice(3))}</b> and has the address ${esc(x.ip)}.</p></div><div class="acts"><button type="button" class="primary" data-ok="${esc(x.code)}">Connect…</button></div></section>`).join('')
        + group(T.map(t => li(esc(t.name), !t.status.online ? 'Turned off' : t.status.playing ? `${t.status.paused ? 'Paused' : 'Playing'} ${esc(t.status.title || 'a film')}` : 'Turned on', `<button type="button" class="sm" data-snd="${esc(t.id)}" aria-label="Click sounds on ${esc(t.name)}">${icon('vol')}Sounds…</button><button type="button" class="ib clear" data-tv="${esc(t.id)}" aria-label="Remove ${esc(t.name)}">${icon('trash')}</button>`, `<span class="sq">${icon('tv')}</span>`, `data-key="${esc(t.id)}"`)).join('')
          + `<button type="button" class="clear add" data-add>${icon('plus')}Add a TV</button>`, 'A small Raspberry Pi behind a TV plays your films there, with the TV’s own remote.', 'TVs')
        + group(D.panels.map(x => li(esc(x.name), `${esc(x.ip)}, connected ${whenL(x.created, false)}`, `<button type="button" class="ib clear" data-un="${esc(x.id)}" aria-label="Disconnect ${esc(x.name)}">${icon('trash')}</button>`, `<span class="sq">${icon('tablet')}</span>`, `data-key="${esc(x.id)}"`)).join('')
          + `<div class="how"><p>${D.panels.length ? 'To add another one, open' : 'Have an old tablet? Let it show how the server is doing, all day. Open'} this address on it. A code appears there, and here you press Connect.</p><span class="code-l"><code>${esc(url)}</code><button type="button" class="sm" data-copy="${esc(url)}">${icon('copy')}<span>Copy</span></button></span></div>`, 'A connected screen can only show things. It can’t open your files.', 'Tablets and other screens'));
    };
    const load = async () => { [D, T] = await Promise.all([api('api/admin/panels'), api('api/tvs').then(r => r.tvs)]); if (p.open) draw(); };
    p.c.addEventListener('click', async e => {
      const q = s => e.target.closest(`[data-${s}]`), ok = q('ok'), un = q('un'), tv = q('tv'), snd = q('snd');
      if (ok) { const v = await ask({title: 'Connect this screen?', text: `Check that it shows ${ok.dataset.ok.slice(0, 3)} ${ok.dataset.ok.slice(3)}.`, ok: 'Connect', fields: [{name: 'name', label: 'Name', value: 'Tablet'}], run: async x => { D = await post('api/admin/panels', {action: 'approve', code: ok.dataset.ok, name: x.name}); }}); if (v) { draw(); toast(`${v.name} is connected`); } }
      if (un) { const x = D.panels.find(k => k.id === un.dataset.un); if (x && await sure(`Disconnect ${x.name}?`, 'It asks for a new code the next time.', 'Disconnect', true, async () => { D = await post('api/admin/panels', {action: 'delete', id: x.id}); })) draw(); }
      if (tv) { const x = T.find(k => k.id === tv.dataset.tv); if (x && await sure(`Remove ${x.name}?`, 'It stops working until you set it up again.', 'Remove', true, () => post('api/admin/tvs/remove', {id: x.id}))) load(); }
      if (snd) {   // the TV itself plays the example, so you hear how it sounds there
        const t = T.find(k => k.id === snd.dataset.snd); if (!t) return; const v = (t.status.version || '').split('.').map(Number), old = t.status.version && (v[0] < 3 || (v[0] === 3 && v[1] < 1)), on = t.status.online && !old && !t.status.playing;
        Click.choose({title: `Click sounds on ${t.name}`, now: {sound: t.sound, loud: t.loud}, look: StratumThemes.server(), here: !on, save: o => { Object.assign(t, o); post('api/admin/tvs/sound', {id: t.id, sound: t.sound, loud: t.loud}).catch(fail); },
          note: old ? 'The Raspberry Pi behind this TV needs the newest version first. Type <code>sudo stratum update</code> on it.' : on ? 'For the TV’s remote. The TV plays an example when you choose.' : t.status.playing ? 'For the TV’s remote. A film is on there now, so you hear the example here.' : 'For the TV’s remote. The TV is off now, so you hear the example here.',
          end: '<div class="dlg-acts"><button type="button" class="primary" data-close>Done</button></div>'});
      }
      if (e.target.closest('[data-add]')) {
        let r; const v = await ask({title: 'Add a TV', text: 'You need a Raspberry Pi with Raspberry Pi OS Lite (64-bit), connected to the TV with HDMI and to your network.', ok: 'Next', fields: [{name: 'name', label: 'Which TV is it?', value: 'Living room TV'}], run: async x => { r = await post('api/admin/tvs/add', {name: x.name}); }}); if (!v) return;
        const server = r.server || location.origin, cmd = `curl -fsSL https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/pi/setup-tv.sh | sudo sh -s ${server} ${r.code}`;
        modal(`<h2>Type this on the Raspberry Pi</h2><div class="cmd"><pre>${esc(cmd)}</pre><button type="button" class="sm" data-copy="${esc(cmd)}">${icon('copy')}<span>Copy</span></button></div><p>It sets everything up by itself. The TV shows your overview when it’s done, after about 10 minutes.</p>
          ${kv([['Server', `<code>${esc(server)}</code>`], ['Setup code', `<b class="num">${esc(r.code)}</b>`]])}<p class="cap">The code works once, for 15 minutes.</p><div class="dlg-acts"><button type="button" class="primary" data-close>Done</button></div>`, {cls: 'wide'});
      }
    });
    await load(); p.every(3000, load);
  },

  // ------------------------------------------------------- devices at home
  async network(p) {
    let D = await api('api/admin/devices'), looking = 0;
    const nice = v => v.label || (v.kind_name && v.kind ? cap1(v.kind_name.replace(/^An? /, '')) : '') || v.name || 'Unknown device';
    const act = async (body, msg) => { try { D = await post('api/admin/devices', body); draw(); pollHealth(); if (msg) toast(msg); } catch (e) { fail(e); } };
    const row = v => `<div class="li" data-key="${esc(v.mac)}"><button type="button" class="clear tap" data-mac="${esc(v.mac)}"><span class="sq">${icon(DEV_ICON[v.kind] || 'wifi')}</span><span class="t"><b>${esc(nice(v))}</b><small>${esc([v.ip, v.label ? v.kind && v.kind_name.replace(/^An? /, w => w.toLowerCase()) : v.name !== nice(v) && v.name].filter(Boolean).join(', '))}</small></span></button>${v.known ? '' : `<button type="button" class="sm" data-mine="${esc(v.mac)}">It’s mine</button>`}${v.known ? icon('right') : ''}</div>`;
    const draw = () => {
      const l = D.devices, fresh = l.filter(v => !v.known), on = l.filter(v => v.known && v.online), off = l.filter(v => v.known && !v.online); p.sum(`${l.filter(v => v.online).length} online`);
      p.draw(group(toggle('on', 'Tell me when a new device joins', D.enabled, 'If a phone you don’t know turns up, someone may have your <span class="nowrap">Wi-Fi</span> password.'))
        + (fresh.length ? group(fresh.map(row).join('') + (fresh.length > 1 ? `<button type="button" class="clear add" data-all>${icon('check')}They’re all mine</button>` : ''), '', fresh.length > 1 ? `${fresh.length} new devices` : 'New device') : '')
        + (on.length ? group(on.map(row).join(''), '', 'On your network now') : '') + (off.length ? group(off.map(row).join(''), '', 'Not here right now') : '')
        + (!l.length ? empty('wifi', 'No devices found yet', 'Stratum looks around a minute after it starts.') : '')
        + `<div class="acts">${looking ? `<button type="button" disabled>${SPIN}Looking…</button>` : '<button type="button" data-scan>Look now</button>'}${D.last_scan ? `<span class="cap">Looked ${ago(D.last_scan)}</span>` : ''}</div>`);
    };
    p.c.addEventListener('change', e => { if (e.target.name === 'on') act({action: e.target.checked ? 'enable' : 'disable'}); });
    p.c.addEventListener('click', async e => {
      const m = e.target.closest('[data-mac]'), y = e.target.closest('[data-mine]');
      if (y) { await collapse(y.closest('.li')); p.c._html = null; act({action: 'known', mac: y.dataset.mine}, 'Marked as yours'); }
      if (e.target.closest('[data-all]')) act({action: 'all_known'}, 'Marked as yours');
      if (e.target.closest('[data-scan]')) { const t = D.last_scan; looking = 1; draw(); try { await post('api/admin/devices', {action: 'scan'}); } catch (err) { fail(err); }
        for (let i = 0; i < 12 && p.open; i++) { await sleep(1000); D = await api('api/admin/devices'); if (D.last_scan !== t) break; } looking = 0; if (p.open) draw(); }
      if (m) { const v = D.devices.find(x => x.mac === m.dataset.mac); if (!v) return;
        const r = await ask({title: nice(v), html: kv([['Kind', esc(cap1((v.kind_name || 'Unknown').replace(/^An? /, '')))], v.name && ['Calls itself', esc(v.name)], ['Address', esc(v.ip)], ['Hardware address', `<span class="nowrap">${esc(v.mac)}</span>`], ['First seen', when(v.first_seen)], ['Last seen', v.online ? 'Now' : when(v.last_seen)]]),
          fields: [{name: 'label', label: 'Your name for it', value: v.label, placeholder: nice(v), required: false, max: 40}], ok: 'Save', extra: {label: 'Forget it…', run: async () => { if (await sure(`Forget ${nice(v)}?`, 'It counts as new if it comes back.', 'Forget')) act({action: 'forget', mac: v.mac}); }}}); if (r) act({action: 'label', mac: v.mac, label: r.label}, 'Saved'); }
    });
    draw(); p.every(20000, async () => { if (!looking) { D = await api('api/admin/devices'); if (p.open) draw(); } });
  },

  // ----------------------------------------------------------- electricity
  async electricity(p) {
    const AREA = {NO1: 'Norway, east (NO1)', NO2: 'Norway, south (NO2)', NO3: 'Norway, middle (NO3)', NO4: 'Norway, north (NO4)', NO5: 'Norway, west (NO5)', SE1: 'Sweden, far north (SE1)', SE2: 'Sweden, north (SE2)', SE3: 'Sweden, middle (SE3)', SE4: 'Sweden, south (SE4)'};
    let [D, E] = await Promise.all([api('api/admin/energy'), api('api/energy')]);
    const num = (name, label, v, unit, note = '') => li(`<label for="e-${name}">${label}</label>`, note, `<span class="unit"><input type="text" inputmode="decimal" id="e-${name}" name="${name}" value="${esc(String(v).replace(/\.0$/, ''))}"><span>${unit}</span></span>`);
    const save = async ch => { try { D = await post('api/admin/energy', {...D.settings, ...ch}); E = await api('api/energy'); saved(); } catch (e) { fail(e); p.c._html = null; } if (p.open) draw(); };
    const draw = () => {
      const s = D.settings, kr = /^(nok|sek|dkk)$/i.test(s.currency) ? 'kr' : esc(s.currency), per = `${kr} per kWh`; p.sum(s.area === 'fixed' ? 'Fixed price' : s.area);
      const hour = E.price_now == null ? null : E.watts / 1000 * E.price_now;
      p.draw(hero('', 'bolt', `${Math.round(E.watts)} W right now`, hour == null ? 'There is no price for this hour yet.' : `About ${money(hour * 24, E.currency)} a day, ${money(Math.round(hour * 720), E.currency).replace('.00', '')} a month at this price.`)
        + group(li('<label for="e-area">Price</label>', '', `<select name="area" id="e-area"><option value="fixed" ${s.area === 'fixed' ? 'selected' : ''}>The same all the time</option>${D.areas.map(a => `<option value="${a}" ${s.area === a ? 'selected' : ''}>${esc(AREA[a] || a)}</option>`).join('')}</select>`)
          + (s.area === 'fixed' ? num('fixed_price', 'What you pay', s.fixed_price, per) + li('<label for="e-currency">Currency</label>', '', `<span class="unit"><input type="text" id="e-currency" name="currency" value="${esc(s.currency)}" maxlength="8"></span>`) : '')
          + num('extra', 'Added to it', s.extra, per, 'Grid fee and your supplier’s own part') + toggle('vat', 'Add 25% VAT', s.vat), s.area === 'fixed' ? '' : 'The price for every hour is fetched from the Nordic power exchange.', '')
        + group(num('other_watts', 'The rest of the PC', s.other_watts, 'W', 'Motherboard, disks, fans and power supply. The processor and graphics card are measured.')
          + num('fallback_watts', 'If nothing can be measured', s.fallback_watts, 'W'), 'A power meter in the socket shows the true total. Type the difference here to make the numbers right.', 'How much it uses'));
    };
    p.c.addEventListener('change', e => { const t = e.target, k = t.name; if (!k) return; if (k === 'vat') return save({vat: t.checked}); if (k === 'area' || k === 'currency') return save({[k]: t.value.trim()});
      const v = parseFloat(t.value.replace(',', '.')); if (isNaN(v) || v < 0) { shake(t.parentElement); t.value = D.settings[k]; return toast('Type a number, like 1.5', true); } save({[k]: v}); });
    p.c.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
    draw();
  },

  // ------------------------------------------------------ watched services
  async services(p) {
    const NAME = {smbd: 'Windows file sharing', nmbd: 'Windows network names', minidlna: 'Films for older TVs (DLNA)', docker: 'Your apps (Docker)', tailscaled: 'Tailscale, for when you’re away', ssh: 'Remote sign-in (SSH)', sshd: 'Remote sign-in (SSH)', nginx: 'Web server', 'stratum-fans': 'Fan control', cron: 'Scheduled jobs'};
    let C = await api('api/admin/config'), S = STATS ? STATS.services || [] : [];
    const save = async services => { C = await post('api/admin/config', {shares: C.shares, services}); };
    const draw = () => { p.sum(C.services.length); p.draw(group(C.services.map(n => { const s = S.find(x => x.name === n), st = s && s.state, ok = st === 'active';
        return li(esc(NAME[n] || n), `${NAME[n] ? esc(n) + ', ' : ''}${!st ? 'checking' : ok ? 'running' : st === 'failed' ? 'crashed' : st === 'unknown' || st === 'not-found' ? 'not installed' : 'stopped'}`, `<button type="button" class="ib clear" data-rm="${esc(n)}" aria-label="Stop watching ${esc(n)}">${icon('x')}</button>`, `<i class="led ${!st ? 'off' : ok ? '' : st === 'failed' ? 'bad' : 'warn'}"></i>`, `data-key="${esc(n)}"`); }).join('')
      + `<button type="button" class="clear add" data-add>${icon('plus')}Watch another one</button>`, 'These are programs that should always run. You get an alert if one of them stops.')); };
    p.stats(s => { S = s.services || []; draw(); });
    p.c.addEventListener('click', async e => {
      const b = e.target.closest('[data-rm]');
      if (b) { await collapse(b.closest('.li')); p.c._html = null; try { await save(C.services.filter(x => x !== b.dataset.rm)); } catch (err) { fail(err); } draw(); }
      if (e.target.closest('[data-add]')) { const v = await ask({title: 'Watch a service', ok: 'Add', fields: [{name: 'name', label: 'Name of the service in Linux', placeholder: 'nginx', note: 'For example smbd, docker or nginx.'}], run: x => { const n = x.name.trim().replace(/\.service$/, ''); if (!/^[\w@.-]+$/.test(n)) throw new Error('Type one name, with letters and numbers.'); return save([...new Set([...C.services, n])]); }}); if (v) draw(); }
    });
    draw();
  },
};

// ----------------------------------------------------------------- account
function viewAccount(_, page) {
  page.title('Account');
  const T = window.StratumThemes, u = ME.user, nameOf = id => (T.list.find(t => t.id === id) || {}).name || id;
  page.draw(`<section class="acc"><span class="face xl">${esc(u.name[0] || '?')}</span><div><h1>${esc(u.name)}</h1><p class="lead">${[u.admin ? 'Admin' : '', u.readonly ? 'can look and play, not change anything' : ''].filter(Boolean).join(', ').replace(/^./, m => m.toUpperCase()) || 'Can add, change and delete files'}</p></div></section>
    <div class="sec"><h2>Look</h2></div><div class="looks" id="looks" role="radiogroup" aria-label="Look" data-quiet></div>
    <section class="card g acc-o">${toggle('device', 'Only on this device', T.deviceOnly(), '<span id="look-n"></span>')}</section>
    <div class="sec"><h2>Click sounds</h2></div><div class="looks snds" id="snds" role="radiogroup" aria-label="Click sounds" data-quiet></div>
    <section class="card g acc-o" id="snd-v" data-quiet>${li('Volume', '', seg('loud', [['quiet', 'Quiet'], ['normal', 'Normal'], ['loud', 'Loud']], Click.loud(), 'Volume of the click sounds'))}</section>
    <p class="g-c">Only on this device, and never during a film or music${/iP(hone|ad|od)/.test(navigator.userAgent) ? ', or when the iPhone is on silent' : ''}.${u.admin ? ' A TV has a choice of its own: Settings, <a href="#/admin/screens">TVs and tablets</a>.' : ''}</p>
    <div class="sec"><h2>Signing in</h2></div><section class="card g acc-o">${li('Password', 'Your other devices are signed out when you change it.', '<button type="button" class="sm" data-a="pw">Change…</button>')}${li('Sign out', `On this device, from ${esc(STATS ? STATS.host.hostname : 'the server')}.`, '<button type="button" class="sm" data-a="out">Sign out</button>')}</section>
    <p class="g-c">Stratum ${esc(ME.version)}</p>`);
  const draw = () => {
    const cur = T.get();
    morph(page.$('#looks'), T.list.map(t => `<button type="button" class="clear look" role="radio" aria-checked="${cur === t.id}" data-t="${t.id}"><span class="lk lk-${t.id}"><i></i><i></i><i></i><i></i></span><b>${esc(t.name)}</b><small>${esc(t.about)}</small></button>`).join(''));
    const c = page.$('[name=device]'); c.checked = T.deviceOnly(); if (!u.admin) { c.checked = true; c.disabled = !T.deviceOnly(); }
    page.$('#look-n').textContent = T.deviceOnly() ? `Your other devices use ${nameOf(T.server())}.` : u.admin ? 'Off: computers, phones and the tablet all change at once.' : 'Only an admin can change it for every device.';
  };
  const hear = () => { page.$('#snd-v').hidden = Click.choice() === 'off'; morph(page.$('#snds'), Click.NAMES.map(([id, n, about]) => `<button type="button" class="clear look snd" role="radio" aria-checked="${id === Click.choice()}" data-s="${id}" data-key="${id}"><span class="snd-w">${Click.art(id)}</span><b>${n}</b><small>${id === 'look' ? `Now ${Click.name(Click.real(id))}` : about}</small></button>`).join('')); };
  draw(); hear(); T.onChange(() => { if (page.open) { draw(); hear(); } });
  segs(page.$('#snd-v'), v => { Click.save({loud: v}); Click.hush(); Click.play('tap'); });
  // The new look spreads out from the place you pressed.
  const spread = (at, f) => {
    if (!document.startViewTransition || calm.matches) return f();
    const r = at.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 3, R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)); let out;
    html.classList.add('vt-look'); const vt = document.startViewTransition(async () => { out = f(); try { await out; } catch (e) {} });
    vt.ready.then(() => html.animate({clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`]}, {duration: 620, easing: 'cubic-bezier(.4,0,.1,1)', pseudoElement: '::view-transition-new(root)'})).catch(() => {});
    vt.finished.catch(() => {}).then(() => html.classList.remove('vt-look')); return vt.updateCallbackDone.then(() => out);
  };
  page.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-t]'), a = (e.target.closest('[data-a]') || {dataset: {}}).dataset.a;
    const s = e.target.closest('[data-s]'); if (s) { Click.save({sound: s.dataset.s}); hear(); Click.example(s.dataset.s, $('.snd-w', s)); }
    if (b) Click.play('go', {as: Click.real(Click.choice(), b.dataset.t)});   // the new look answers with its own sound
    if (b && b.dataset.t !== T.get()) { const id = b.dataset.t; try { await spread(b, () => (page.$('[name=device]').checked || !u.admin ? T.setDevice(id) : T.setAll(id))); } catch (err) { fail(err); } }
    if (a === 'out') signOut();
    if (a === 'pw' && await ask({title: 'Change your password', ok: 'Change', fields: [{name: 'old', label: 'Password you have now', type: 'password', auto: 'current-password'}, {name: 'new', label: 'New password', type: 'password', min: 8, auto: 'new-password', note: 'At least 8 characters.'}, {name: 'again', label: 'New password again', type: 'password', auto: 'new-password'}],
      run: async v => { if (v.new !== v.again) throw new Error('The two new passwords are different. Type them again.'); await post('api/account/password', {old: v.old, new: v.new}); }})) toast('Password changed');
  });
  page.$('[name=device]').onchange = e => { T.setDevice(e.target.checked ? T.get() : ''); };
}
