'use strict';
/* Apps, Security and the Cleaner. */

// ------------------------------------------------------------------- apps
const APP_PIC = {jellyfin: 'play', navidrome: 'audio', audiobookshelf: 'book', photoprism: 'image', nextcloud: 'cloud', syncthing: 'refresh', stirling: 'file', ittools: 'tools', mealie: 'pot', freshrss: 'rss', homeassistant: 'home', adguard: 'shield', uptimekuma: 'pulse', minecraft: 'cube'};
const appPic = a => `<span class="ap-i" style="--c:${esc(a.color || '#6a6a72')}">${icon(APP_PIC[a.id] || 'apps')}</span>`;
const APP_SAY = {  // while it happens, when it's done, when it went wrong
  install: ['Installing…', 'is ready', 'couldn’t be installed'], update: ['Updating…', 'is up to date', 'couldn’t be updated'], remove: ['Removing…', 'is removed', 'couldn’t be removed'],
  start: ['Starting…', 'is running', 'didn’t start'], stop: ['Stopping…', 'is stopped', 'didn’t stop'], restart: ['Restarting…', 'has restarted', 'didn’t restart']};

function viewApps(_, page) {
  if (!ME.user.admin) return viewDashboard(_, page);
  let D = null, was = '', hid = 0, n = 0; const seen = new Set();
  page.title('Apps');
  page.draw(head('Apps', 'Add things to your server with one click. Each app runs in its own box, apart from Stratum and your system.') + `<div id="ap-n"></div><div id="ap"><div class="grid">${'<div class="bone c c4"></div>'.repeat(6)}</div></div>`);
  const by = id => D.apps.find(a => a.id === id) || {id, name: id}, at = a => `${location.hostname}:${a.port}`, url = a => 'http://' + at(a);
  const jobOf = id => D.waiting.find(w => w.app === id) || (D.job && D.job.state === 'running' && D.job.app === id ? D.job : null);
  const mem = m => String(m || '').split('/')[0].trim().replace(/(\d+(?:\.\d+)?)\s*([KMG])i?B/i, (_m, v, u) => `${u === 'G' ? (+v).toFixed(1) : Math.round(v)} ${u}B`);
  const opener = (a, cls = 'primary') => `<a class="btn ${cls}" href="${esc(url(a))}" target="_blank" rel="noopener">Open</a>`;
  const copyable = t => `<div class="code-l"><code>${esc(t)}</code><button type="button" class="sm" data-copy="${esc(t)}">Copy</button></div>`;

  const mine = a => {
    const j = jobOf(a.id), on = a.state === 'running', log = j && j.log && j.log[j.log.length - 1];
    const [led, say] = j ? ['', APP_SAY[j.op][0]] : on ? (a.answers ? ['', 'Running'] : ['warn', 'Starting up']) : a.state === 'restarting' ? ['bad', 'It keeps crashing'] : ['off', 'Stopped'];
    return `<section class="card c4 ap-m" data-key="${a.id}"><div class="ap-h">${appPic(a)}<div class="grow"><h2 class="cut">${esc(a.name)}</h2><p class="cap ap-s">${j ? SPIN : `<i class="led ${led}"></i>`}${say}</p></div>${j ? '' : `<button type="button" class="ib clear" data-more aria-label="More for ${esc(a.name)}">${icon('more')}</button>`}</div>
      <p class="cap ap-f">${j ? esc(log || 'Waiting for the server…') : on && a.memory ? `${esc(mem(a.memory))} of memory, ${esc(a.cpu)} processor` : esc(a.about)}</p>
      ${j ? '<div class="ap-w"><i></i></div>' : `<div class="acts">${on ? (a.web ? opener(a) : '') : '<button type="button" class="primary" data-op="start">Start</button>'}<button type="button" data-about>${a.password ? 'First sign-in' : on && !a.web ? 'Address' : 'About'}</button></div>`}</section>`;
  };
  const other = a => `<div class="ap-r" data-key="${a.id}"><button type="button" class="clear ap-b" data-about>${appPic(a)}<span class="t"><b>${esc(a.name)}</b><small>${esc(a.about)}</small></span></button><button type="button" class="sm" data-op="install" aria-label="Install ${esc(a.name)}">Install</button></div>`;

  const draw = () => {
    if (!page.open) return; const j = D.job, now = D.now || Date.now() / 1000, x = `<button type="button" class="ib clear x" data-hide aria-label="Close">${icon('x')}</button>`, a = j && by(j.app);
    const busy = !!D.waiting.length || !!(j && j.state === 'running'), recent = j && j.state !== 'running' && !D.waiting.length && now - j.time < 300 && hid !== j.time, stuck = D.waiting.some(w => +w.id && now - w.id > 90) && !(j && j.state === 'running');
    morph(page.$('#ap-n'), stuck ? note('warn', 'alert', 'The server isn’t starting the work', 'Run <code>sudo stratum update</code> on the server, then come back here.')
      : recent && j.state === 'failed' ? note('crit', 'alert', `${esc(a.name)} ${APP_SAY[j.op][2]}`, esc(j.log[j.log.length - 1] || 'The server gave no reason.'), x) + (j.log.length > 1 ? `<details class="log"><summary>${icon('right')}What the server did</summary><pre>${esc(j.log.join('\n'))}</pre></details>` : '')
      : recent && j.op === 'install' && a.state ? hero('ok', 'check', `${esc(a.name)} is ready`, esc(a.note || (a.web ? 'Open it to set it up.' : `Its address is ${at(a)}.`)), (a.password ? '<button type="button" data-first>First sign-in</button>' : '') + (a.web ? opener(a) : '') + x) : '');
    const have = D.apps.filter(v => v.state || jobOf(v.id)), rest = D.apps.filter(v => !have.includes(v)), groups = [...new Set(rest.map(v => v.group))];
    morph(page.$('#ap'), (have.length ? `<section data-key="mine"><div class="sec"><h2>On your server</h2></div><div class="grid">${have.map(mine).join('')}</div></section>` : '')
      + groups.map(g => `<section data-key="g-${esc(g)}"><div class="sec"><h2>${esc(g)}</h2></div><div class="card ap-g">${rest.filter(v => v.group === g).map(other).join('')}</div></section>`).join('')
      + `<p class="g-c" data-key="foot">Everyone on your network can open these apps, so set a password in each of them. ${D.docker ? `They run in Docker ${esc(D.docker)}.` : 'Docker, which runs them, is installed together with your first app.'}</p>`);
    page.$$('.ap-m').forEach(c => { if (!seen.has(c.dataset.key)) { if (was) anim(c, [{opacity: 0, transform: 'scale(.92)'}, {opacity: 1, transform: 'none'}], 'bouncy'); seen.add(c.dataset.key); } });
    [...seen].forEach(k => { if (!have.some(v => v.id === k)) seen.delete(k); });
    if (was === 'busy' && !busy && j) toast(`${a.name} ${APP_SAY[j.op][j.state === 'done' ? 1 : 2]}`, j.state !== 'done');
    was = busy ? 'busy' : 'idle';
  };
  const load = async () => { D = await api('api/admin/apps'); draw(); };
  const send = async body => { await post('api/admin/apps', body); D.waiting = [...D.waiting, {op: body.op, app: body.app}]; was = 'busy'; draw(); };
  const about = (a, first) => {
    const j = jobOf(a.id), have = !!a.state, on = a.state === 'running';
    const d = modal(`<div class="ap-d">${appPic(a)}<h2>${esc(a.name)}</h2><p class="cap">${have ? esc(a.group) : `${esc(a.group)}, about ${esc(a.size.replace(' + ', ' plus '))}`}</p></div>${first ? '' : `<p>${esc(a.about)}</p>`}
      ${have && a.note ? `<p class="ap-t">${icon('info')}<span>${esc(a.note)}</span></p>` : ''}${a.password ? `<h3>First sign-in</h3><p>Change it after you have signed in.</p>${copyable(a.login)}${copyable(a.password)}` : ''}${have ? `<h3>Address</h3>${copyable(a.web ? url(a) : at(a))}` : ''}${a.media ? '<p class="foot">It can read your films, music and photos, but never change them.</p>' : ''}
      <div class="dlg-acts">${!have ? '<button type="button" data-close>Close</button><button type="button" class="primary" data-get>Install</button>' : on && a.web ? `<button type="button" data-close>Close</button>${opener(a)}` : '<button type="button" class="primary" data-close>Done</button>'}</div>`);
    const g = $('[data-get]', d); if (g) { g.disabled = !!j; g.onclick = () => { d.done(); install(a); }; }
  };
  const install = a => ask({title: `Install ${a.name}?`, ok: 'Install', text: `It downloads about ${a.size.replace(' + ', ', plus the ')} to the system disk.${a.media ? ' It can read your films, music and photos, but never change them.' : ''}${D.docker ? '' : ' Docker, which runs the apps, is installed first.'}`,
    html: `<div class="ap-d lead-i">${appPic(a)}</div>${a.agree ? `<label class="ck"><input type="checkbox" name="agree" required> <span>${esc(a.agree)}</span></label>` : ''}`, run: () => send({op: 'install', app: a.id, agree: !!a.agree})});
  const remove = a => ask({title: `Remove ${a.name}?`, text: 'Your own films, music and files are never touched.', ok: 'Remove', danger: true,
    fields: [{name: 'data', type: 'switch', label: 'Also delete what is saved in it', note: `Settings and accounts${a.id === 'minecraft' ? ', and the world' : a.id === 'nextcloud' ? ', and all files in Nextcloud' : ''}. Leave it off if you may want ${esc(a.name)} back.`}], run: v => send({op: 'remove', app: a.id, data: !!v.data})});
  page.el.addEventListener('click', async e => {
    if (e.target.closest('[data-hide]')) { hid = D.job.time; return draw(); } if (e.target.closest('[data-first]')) return about(by(D.job.app), true);
    const box = e.target.closest('[data-key]'), a = box && D && D.apps.find(v => v.id === box.dataset.key); if (!a) return;
    const go = op => send({op, app: a.id}).catch(fail), more = e.target.closest('[data-more]'), b = e.target.closest('[data-op]');
    if (more) return menu(more, [a.state === 'running' ? {label: 'Stop', ic: 'pause', run: () => go('stop')} : {label: 'Start', ic: 'play', run: () => go('start')}, a.state === 'running' && {label: 'Restart', ic: 'repeat', run: () => go('restart')}, {label: 'Update', ic: 'refresh', run: () => go('update')}, {label: `About ${a.name}`, ic: 'info', run: () => about(a)}, null, {label: 'Remove…', ic: 'trash', danger: true, run: () => remove(a)}].filter(v => v !== false), a.name);
    if (b) return b.dataset.op === 'install' ? install(a) : go(b.dataset.op); if (e.target.closest('[data-about]')) about(a);
  });
  // The numbers in the list are a few minutes old: ask the server to look again.
  post('api/admin/apps', {op: 'status'}).then(() => sleep(4000)).then(() => page.open && load()).catch(() => {});
  return page.every(2000, () => (was === 'busy' || n++ % 7 === 0 ? load() : null));
}

// --------------------------------------------------------------- security
const codeOnly = t => esc(t).replace(/&lt;(\/?)code&gt;/g, '<$1code>');  // the server marks commands with <code>
const listed = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);

function viewSecurity(_, page) {
  if (!ME.user.admin) return viewDashboard(_, page);
  let D = null, looking = false, all = false;
  page.title('Security');
  page.draw(head('Security', 'Who is signed in, who tried to get in, and what others on your network can reach.', '<button type="button" id="se-c"></button>', 'one') + '<div id="se-n"><div class="bone" style="height:92px"></div></div><div class="se" id="se"><div class="bone c"></div><div class="bone c"></div></div>');
  const btn = () => { const b = page.$('#se-c'); b.disabled = looking; b.innerHTML = looking ? `${SPIN}<span>Checking…</span>` : `${icon('refresh')}<span>${D && !D.checked ? 'Check now' : 'Check again'}</span>`; };
  const dev = s => { const k = /iphone|phone|android(?!.*tablet)/i.test(s) ? 'phone' : /ipad|tablet/i.test(s) ? 'tablet' : /tv/i.test(s) ? 'tv' : /pc|mac|windows|linux|computer/i.test(s) ? 'computer' : 'globe'; return `<span class="sq">${icon(k)}</span>`; };
  const own = ip => ip === D.my_ip || /^(127\.|::1$)/.test(ip), stop = ip => (own(ip) || D.blocks.some(b => b.ip === ip) ? '' : `<button type="button" class="sm" data-block="${esc(ip)}">Block…</button>`);
  const sq = (ic, cls = '') => `<span class="sq ${cls}">${icon(ic)}</span>`;
  const box = (key, title, body, cap = '', right = '') => `<section class="se-s se-${key}" data-key="${key}"><div class="g-h2"><h2>${title}</h2>${right}</div><div class="card g">${body}</div>${cap ? `<p class="g-c">${cap}</p>` : ''}</section>`;
  const none = t => `<div class="li"><div class="t"><small>${t}</small></div></div>`;
  const EV = {login: e => [sq('check', 'ok'), `${esc(e.user)} signed in`], failed: e => [sq('lock', 'warn'), `${e.n > 1 ? `${e.n} wrong passwords` : 'Wrong password'} for ${esc(e.user)}`], 'failed-old': e => [sq('lock', 'warn'), `${esc(e.user)} typed the wrong current password`],
    blocked: e => [sq('shield', 'bad'), `${esc(e.ip)} was blocked`], unblocked: e => [sq('shield'), `${esc(e.ip)} was unblocked`]};
  const draw = () => {
    if (!page.open) return; const bad = D.checks.filter(c => c.state === 'warn').length, others = D.sessions.filter(s => !s.me).length, ssh = D.ssh || {failed: [], accepted: []}, open = (D.ports || []).filter(p => !p.local), inner = (D.ports || []).length - open.length;
    btn(); morph(page.$('#se-n'), D.checked || bad ? hero(bad ? 'warn' : 'ok', bad ? 'shield' : 'check', bad ? `${plural(bad, 'thing')} to look at` : 'Nothing needs your attention', D.checked ? `Checked ${ago(D.checked)}.` : 'The full check hasn’t run yet. Press “Check now”.') : hero('', 'shield', 'Not checked yet', 'Press “Check now”. It takes a few seconds.'));
    const ev = []; D.events.forEach(e => { const l = ev[ev.length - 1]; if (l && e.kind === 'failed' && l.kind === 'failed' && l.ip === e.ip && l.user === e.user) l.n++; else ev.push({...e, n: 1}); });
    const doors = new Map(); open.forEach(p => { const k = p.name || p.program || 'Unknown program', d = doors.get(k) || {name: p.name, ports: [], by: new Set()}; if (!d.ports.includes(p.port)) d.ports.push(p.port); if (p.program) d.by.add(p.program); doors.set(k, d); });
    morph(page.$('#se'), `<div class="se-a" data-key="a">`
      + box('checks', 'Checks', D.checks.map(c => `<div class="li" data-key="${esc(c.title)}">${sq(c.state === 'warn' ? 'alert' : c.state === 'ok' ? 'check' : 'info', c.state === 'warn' ? 'warn' : c.state === 'ok' ? 'ok' : '')}<div class="t"><b>${esc(c.title)}</b><small>${codeOnly(c.text)}</small></div></div>`).join(''))
      + box('events', 'Sign-ins', ev.length ? ev.slice(0, all ? 40 : 6).map(e => { const [i, t] = (EV[e.kind] || EV.login)(e); return li(t, [/blocked/.test(e.kind) ? `by ${esc(e.user)}` : esc(e.device), /blocked/.test(e.kind) ? '' : esc(e.ip), whenL(e.time)].filter(Boolean).join(', '), e.kind === 'failed' ? stop(e.ip) : '', i, `data-key="${e.time}${e.kind}"`); }).join('') + (ev.length > 6 && !all ? '<button type="button" class="clear add" data-all>Show more</button>' : '') : none('Nobody has signed in yet. New sign-ins show up here.'))
      + box('ssh', 'Terminal sign-ins', !D.ssh ? none('Not checked yet.') : !ssh.failed.length && !ssh.accepted.length ? none('Nobody has signed in, or tried to.')
        : ssh.failed.map(f => li(`${f.count === 1 ? 'One try' : `${f.count} tries`} as ${esc(listed(f.users))}, refused`, `${esc(f.ip)}, last ${whenL(f.last)}`, stop(f.ip), sq('lock', 'warn'), `data-key="f${esc(f.ip)}"`)).join('') + ssh.accepted.map(f => li(`${esc(f.user)} signed in`, `${/^(127\.|::1$)/.test(f.ip) ? 'From the Terminal page' : esc(f.ip)}, ${whenL(f.time)}`, '', sq('terminal', 'ok'), `data-key="a${f.time}"`)).join(''), 'Over SSH, in the last 7 days.')
      + '</div><div class="se-b" data-key="b">'
      + box('who', 'Signed in now', D.sessions.map(s => li(esc(s.user), [esc(s.device || 'Unknown device'), esc(s.ip), s.me ? '' : `seen ${ago(s.seen)}`].filter(Boolean).join(', '), s.me ? pill('This device') : `<button type="button" class="sm" data-out="${esc(s.id)}">Sign out</button>`, dev(s.device || ''), `data-key="${esc(s.id)}"`)).join('') + (others > 1 ? '<button type="button" class="clear add bad" data-others>Sign out all the others…</button>' : ''))
      + box('blocks', 'Blocked', (D.blocks.length ? D.blocks.map(b => li(esc(b.ip), `${esc(b.reason)}, ${b.until ? 'until ' + whenL(b.until) : 'until you unblock it'}`, `<button type="button" class="sm" data-unblock="${esc(b.ip)}">Unblock</button>`, sq('shield', 'bad'), `data-key="${esc(b.ip)}"`)).join('') : none('Nobody is blocked.')) + `<button type="button" class="clear add" data-new>${icon('plus')}Block an address…</button>`, 'Stratum blocks an address by itself after 10 wrong passwords in an hour.')
      + box('doors', 'What others can reach', !D.ports ? none('Not checked yet.') : !doors.size ? none('Nothing.') : [...doors].map(([k, d]) => li(esc(k), `${d.ports.length > 1 ? 'Ports' : 'Port'} ${listed(d.ports)}${d.name && d.by.size ? `, ${esc([...d.by].join(', '))}` : ''}`, d.name ? '' : pill('Not known', 'warn'), sq(d.name ? 'globe' : 'info', d.name ? '' : 'warn'), `data-key="${esc(k)}"`)).join(''), `Devices in your home can reach these. The internet can’t, unless you opened them in your router.${inner ? ` ${inner} more can only be used by the server itself.` : ''}`)
      + '</div>');
  };
  const load = async () => { D = await api('api/admin/security'); draw(); };
  const act = async (body, msg) => { await post('api/admin/security', body); await load(); toast(msg); };
  const block = ip => ask({title: ip ? `Block ${ip}?` : 'Block an address', text: 'That device can’t reach the server at all, not even to sign in.', ok: 'Block', danger: !!ip,
    fields: [!ip && {name: 'ip', label: 'Address', placeholder: '192.168.1.20'}, {name: 'hours', type: 'select', label: 'For how long', value: '168', options: [['24', 'One day'], ['168', 'One week'], ['0', 'Until I unblock it']]}].filter(Boolean), run: v => act({op: 'block', ip: ip || v.ip.trim(), hours: +v.hours}, 'Blocked')});
  page.el.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || !D) return;
    if (b.id === 'se-c') { looking = true; btn(); try { await serverJob('refresh', page, 60); if (page.open) { await load(); toast('Checked'); } } catch (x) { fail(x); } looking = false; if (page.open) btn(); return; }
    if ('all' in b.dataset) { all = true; return draw(); } if ('new' in b.dataset) return block(''); if (b.dataset.block) return block(b.dataset.block);
    if ('others' in b.dataset) return sure('Sign out all the others?', 'Every other phone, computer and TV has to sign in again with a password.', 'Sign them out', true, () => act({op: 'sign-out-others'}, 'Everyone else is signed out'));
    if (b.dataset.out || b.dataset.unblock) { b.disabled = true; try { await act(b.dataset.out ? {op: 'sign-out', id: b.dataset.out} : {op: 'unblock', ip: b.dataset.unblock}, b.dataset.out ? 'Signed out' : 'Unblocked'); } catch (x) { b.disabled = false; fail(x); } }
  });
  btn(); return page.every(15000, load);
}

// ---------------------------------------------------------------- cleaner
const CL_KIND = n => (/\.(mkv|mp4|avi|mov|m4v|webm|ts|m2ts|wmv|mpe?g)$/i.test(n) ? 'video' : /\.(jpe?g|png|gif|webp|heic|bmp|tiff?)$/i.test(n) ? 'image' : /\.(mp3|flac|m4a|ogg|opus|wav|aac|wma)$/i.test(n) ? 'audio' : '');

function viewCleaner(_, page) {
  if (!ME.user.admin) return viewDashboard(_, page);
  let D = null, tab = store.get('cl-tab', 'duplicates'), hid = 0, was = '', shown = '', freed = 0; const picked = new Map();
  page.title('Cleaner');
  page.draw(head('Cleaner', 'See what fills your disks and make room. Nothing is deleted until you choose it.', `<button type="button" class="primary" id="cl-go"></button>`) + '<div class="grid" id="cl-d"><div class="bone c c6"></div><div class="bone c c6"></div></div><div id="cl-n"></div><div id="cl-b"></div><div class="selbar" id="cl-s" hidden role="toolbar" aria-label="Chosen files"></div>');
  const key = f => f.share + '\n' + f.path, busy = () => D && (D.scan.state === 'scanning' || !!(D.job && D.job.state === 'running')), $p = s => page.$(s);
  const pic = f => { const k = CL_KIND(f.path); return k === 'video' || k === 'image' ? `<span class="pic">${icon(kindIcon(k))}<img loading="lazy" data-hide src="${thumbUrl(f.share, f.path, f.mtime)}" alt=""></span>` : k === 'audio' ? `<span class="pic">${icon('audio')}</span>` : docIcon(f.path); };
  const row = (f, extra = '') => `<label class="cl-f" data-key="${esc(key(f))}"><input type="checkbox" data-size="${f.size}" ${f.locked ? 'disabled' : ''} ${picked.has(key(f)) ? 'checked' : ''}><span class="fp">${pic(f)}</span><span class="t"><b class="cut">${esc(f.path.split('/').pop())}</b><small class="cut">${esc([f.share, parentOf(f.path)].filter(Boolean).join(', '))}${f.locked ? ' (can’t be changed)' : ''}</small></span>${extra}<span class="num">${bytes(f.size)}</span></label>`;

  // ---- the disks: what each shared folder takes of them
  const disks = () => {
    const r = D.result, size = n => { const s = r && r.shares.find(v => v.name === n); return s ? s.size : 0; }, names = D.disks.flatMap(d => d.shares);
    return D.disks.map(d => {
      const parts = d.shares.map(n => [n, size(n), `var(--s${names.indexOf(n) % 8 + 1})`]).filter(p => p[1] > d.total * .002).sort((a, b) => b[1] - a[1]), rest = Math.max(0, d.used - parts.reduce((a, p) => a + p[1], 0)), sys = !d.shares.length, p = d.used / d.total * 100;
      const segs_ = parts.length ? [...parts, ...(rest > d.total * .004 ? [['Everything else', rest, 'var(--faint)']] : [])] : [[sys ? 'Linux, apps and Stratum' : 'Used', d.used, p > 90 ? 'var(--bad)' : p > 80 ? 'var(--warn)' : 'var(--accent)']];
      return `<section class="card c6 cl-k" data-key="${d.dev}"><div class="card-h"><h2>${sys ? 'System disk' : esc(listed(d.shares))}</h2><div class="right"><b>${bytes(d.free)} free</b> of ${bytes(d.total)}</div></div><div class="cl-m" role="img" aria-label="${Math.round(p)}% full">${segs_.map(([, v, c]) => `<i style="width:${(v / d.total * 100).toFixed(2)}%;background:${c}"></i>`).join('')}</div>
        <div class="cl-l">${segs_.map(([n, v, c]) => `<span><i style="background:${c}"></i>${esc(n)} <b>${bytes(v)}</b></span>`).join('')}</div></section>`;
    }).join('') + `<section class="card ${D.disks.length % 2 ? 'c6' : 'c12'} cl-y" data-key="sys"><div class="li"><span class="sq">${icon('server')}</span><div class="t"><b>Clean up the system</b><small>Old update files, system logs and leftovers from app updates. Your own files are not touched.</small></div><button type="button" data-sys>Clean up…</button></div></section>`;
  };
  const NONE = {duplicates: ['No file is saved twice', ''], versions: ['No film is there twice', ''], biggest: ['No big files', 'Nothing is over 50 MB.'], junk: ['No leftovers', '']};
  const results = () => {
    const r = D.result, T = [['duplicates', 'Saved twice', r.duplicates_waste, r.duplicates.length], ['versions', 'Films in two versions', r.versions.reduce((a, v) => a + v.waste, 0), r.versions.length], ['junk', 'Leftovers', r.junk_size, r.junk.length], ['biggest', 'Biggest files', r.biggest.reduce((a, f) => a + f.size, 0), r.biggest.length], ['folders', 'Biggest folders', r.shares.reduce((a, s) => a + s.size, 0), 1]];
    if (!T.some(t => t[0] === tab)) tab = 'duplicates';
    const top = (text, btn = '') => `<div class="cl-h"><p class="cap">${text}</p>${btn}</div>`, L = r[tab] || [], max = (r.folders[0] || {}).size || 1;
    const body = tab !== 'folders' && !L.length ? empty('check', NONE[tab][0], NONE[tab][1]) : {
      duplicates: () => top('One copy of each file always stays. Before a copy is deleted, it is compared with the one that stays, byte for byte.', '<button type="button" data-auto>Choose all extra copies</button>') + L.map(g => `<div class="cl-g" data-key="${esc(key(g.files[0]))}">${g.files.map((f, i) => row(f, i ? '' : pill('Keep', 'ok'))).join('')}</div>`).join(''),
      versions: () => top('Usually the same film in different quality. Look before you delete: a special edition can look the same here.') + L.map(g => `<div class="cl-g" data-key="${esc(g.title + g.year + g.episode)}"><h3>${esc(g.title)}${g.year ? ` (${g.year})` : ''}${g.episode ? ' ' + esc(g.episode) : ''}</h3>${g.files.map(f => row(f, f.quality ? pill(esc(f.quality)) : '')).join('')}</div>`).join(''),
      junk: () => top('Unfinished downloads, and hidden files that Windows and Mac left behind.', '<button type="button" data-every>Choose all</button>') + `<div class="cl-g">${L.map(f => row(f)).join('')}</div>`,
      biggest: () => `<div class="cl-g">${L.map(f => row(f)).join('')}</div>`,
      folders: () => (r.folders.length ? r.folders.map(f => `<a class="cl-u" href="${route(['files', f.share, ...f.path.split('/')])}"><span class="fp">${FOLD}</span><span class="t"><b class="cut">${esc(f.path)}</b><small class="cut">${esc(f.share)}</small></span><span class="cl-v"><i style="width:${(f.size / max * 100).toFixed(1)}%"></i></span><span class="num">${bytes(f.size)}</span></a>`).join('') : empty('folder', 'No folders yet', '')),
    }[tab]();
    return `<div class="cl-t" role="tablist" data-key="tabs"><i class="cl-on"></i>${T.map(([k, n, s, c]) => `<button type="button" class="clear" role="tab" data-tab="${k}" aria-selected="${k === tab}"><b class="num">${c ? bytes(s) : 'None'}</b><span>${n}</span></button>`).join('')}</div><section class="card cl-c" data-key="c-${tab}">${body}</section><p class="g-c" data-key="f">Looked through ${plural(r.files, 'file')}${D.scan.time ? `, ${whenL(D.scan.time)}` : ''}.</p>`;
  };
  const on = glide => { const b = $p('.cl-t [aria-selected=true]'), i = $p('.cl-on'); if (!b || !i) return; if (!glide) i.style.transition = 'none'; i.style.transform = `translate(${b.offsetLeft}px,${b.offsetTop}px)`; i.style.width = b.offsetWidth + 'px'; i.style.height = b.offsetHeight + 'px'; if (!glide) { i.offsetWidth; i.style.transition = ''; } };
  const bar = () => {
    const n = busy() ? 0 : picked.size, s = $p('#cl-s'), size = [...picked.values()].reduce((a, v) => a + v, 0), up = s.hidden;
    if (n) { s.hidden = false; s.innerHTML = `<b>${plural(n, 'file')}, ${bytes(size)}</b><button type="button" class="ib" data-clear aria-label="Choose none">${icon('x')}</button><button type="button" class="red cl-del" data-del>Delete…</button>`; if (up) anim(s, [{opacity: 0, transform: 'translateY(30px) scale(.94)'}, {opacity: 1, transform: 'none'}], 'bouncy'); } else s.hidden = true;
  };
  const sync = () => { page.$$('.cl-f').forEach(l => { $('input', l).checked = picked.has(l.dataset.key); }); bar(); };
  const draw = () => {
    if (!page.open) return; const s = D.scan, j = D.job, b = $p('#cl-go'), go = s.state === 'scanning', x = `<button type="button" class="ib clear x" data-hide aria-label="Close">${icon('x')}</button>`;
    b.hidden = !D.result && !go; b.disabled = busy(); b.innerHTML = go ? `${SPIN}<span>Scanning…</span>` : `${icon('search')}<span>${D.result ? 'Scan again' : 'Scan'}</span>`;
    morph($p('#cl-d'), disks());
    const done = j && j.state === 'done' && (D.now || Date.now() / 1000) - j.time < 300 && hid !== j.time;
    morph($p('#cl-n'), go ? hero('', 'spin', esc(s.step), `${plural(s.files, 'file')} so far. You can leave this page.`) : s.state === 'failed' ? note('crit', 'alert', 'The scan stopped', esc(s.error))
      : j && j.state === 'running' ? hero('', 'spin', `${j.done} of ${plural(j.total, 'file')} deleted`, esc(j.step)) : done ? (j.errors.length ? note('warn', 'alert', `Freed ${bytes(j.freed)}, but not everything could be deleted`, j.errors.map(esc).join('<br>'), x) : hero('ok', 'check', `Freed <span class="num" id="cl-fr">${bytes(j.freed)}</span>`, 'The files are gone from the disk.', x))
      : !D.result ? `<section class="card">${empty('broom', 'Find out what you can delete', 'Stratum looks for files saved twice, films in two versions, leftovers and the biggest files. It only looks. On a full disk it takes a few minutes.', '<button type="button" class="primary" data-scan>Scan</button>')}</section>` : '');
    const sig = D.result ? JSON.stringify([tab, s.time, j && j.state === 'done' && j.time, D.result.duplicates_waste, D.result.biggest.length, D.result.junk_size]) : '', first = !shown;
    if (sig !== shown) { shown = sig; const box = $p('#cl-b'); morph(box, D.result ? results() : ''); on(!first); }
    $p('#cl-b').inert = busy(); $p('#cl-b').classList.toggle('wait', busy());
    if (was === 'job' && j && j.state === 'done') { picked.clear(); sync(); forgetLibrary(); freed = j.freed; const f = $p('#cl-fr'); if (f && !calm.matches) { f._n = 0; num(f, 0, bytes); num(f, freed, bytes); } }
    was = j && j.state === 'running' ? 'job' : go ? 'scan' : 'idle'; bar();
  };
  const load = async () => { D = await api('api/admin/cleaner'); draw(); };
  const scan = async () => { try { picked.clear(); await post('api/admin/cleaner/scan', {}); D.scan = {state: 'scanning', files: 0, step: 'Looking through your files'}; draw(); } catch (e) { fail(e); } };
  const remove = () => {
    const list = [...picked.keys()], split = k => { const i = k.indexOf('\n'); return {share: k.slice(0, i), path: k.slice(i + 1)}; }, size = [...picked.values()].reduce((a, v) => a + v, 0);
    ask({title: `Delete ${plural(list.length, 'file')}?`, text: `This frees ${bytes(size)}. There is no trash, so ${list.length > 1 ? 'they' : 'it'} can’t be brought back.`, ok: 'Delete for good', danger: true,
      html: `<div class="cl-w">${list.slice(0, 100).map(k => { const f = split(k); return `<div><b class="cut">${esc(f.path.split('/').pop())}</b><small class="cut">${esc([f.share, parentOf(f.path)].filter(Boolean).join(', '))}</small></div>`; }).join('')}${list.length > 100 ? `<div><small>and ${list.length - 100} more</small></div>` : ''}</div>`,
      run: async () => {  // each copy is checked against one that stays
        const groups = tab === 'duplicates' ? D.result.duplicates : [];
        await post('api/admin/cleaner/delete', {items: list.map(k => { const g = groups.find(v => v.files.some(f => key(f) === k)), stay = g && g.files.find(f => !picked.has(key(f))); return {...split(k), keep: stay ? {share: stay.share, path: stay.path} : null}; })}); was = 'job'; await load(); scrollTo({top: 0, behavior: calm.matches ? 'auto' : 'smooth'});
      }});
  };
  page.el.addEventListener('change', e => {
    const l = e.target.closest('.cl-f'); if (!l) return; const k = l.dataset.key; if (e.target.checked) picked.set(k, +e.target.dataset.size); else picked.delete(k);
    const g = tab === 'duplicates' && D.result.duplicates.find(v => v.files.some(f => key(f) === k)); if (g && g.files.every(f => picked.has(key(f)))) { picked.delete(k); e.target.checked = false; shake(l); toast('One copy has to stay', true); } bar();
  });
  page.el.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || !D) return; const d = b.dataset;
    if (b.id === 'cl-go' || 'scan' in d) return scan(); if ('hide' in d) { hid = D.job.time; return draw(); } if ('clear' in d) { picked.clear(); return sync(); } if ('del' in d) return remove();
    if (d.tab) { if (d.tab === tab) return; tab = d.tab; store.set('cl-tab', tab); picked.clear(); page.$$('.cl-t button').forEach(t => t.setAttribute('aria-selected', t === b)); on(true); b.scrollIntoView({block: 'nearest', inline: 'center', behavior: calm.matches ? 'auto' : 'smooth'}); return draw(); }
    if ('auto' in d) { D.result.duplicates.forEach(g => g.files.slice(1).forEach(f => { if (!f.locked) picked.set(key(f), f.size); })); return sync(); }
    if ('every' in d) { D.result.junk.forEach(f => { if (!f.locked) picked.set(key(f), f.size); }); return sync(); }
    if ('sys' in d && await sure('Clean up the system?', 'It removes downloaded update files, old system logs and leftovers from app updates. Your own files are not touched.', 'Clean up', false)) {
      const free = l => l.reduce((a, v) => a + v.free, 0), before = free(D.disks); b.disabled = true; b.innerHTML = `${SPIN}Cleaning…`;
      try { if (await serverJob('clean-system', page, 180)) { await load(); const got = free(D.disks) - before; toast(got > 1e6 ? `Freed ${bytes(got)}` : 'The system is clean'); } } catch (x) { fail(x); } if (b.isConnected) { b.disabled = false; b.textContent = 'Clean up…'; }
    }
  });
  const size = () => on(false); addEventListener('resize', size); page.leave(() => removeEventListener('resize', size));
  return page.every(1000, () => (!D || busy() ? load() : null));
}
