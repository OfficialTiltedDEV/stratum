// Apps, Security and Disk cleaner pages. Uses the helpers from app.js when a page is opened.
'use strict';

const boxNote = (cls, ic, k, t, m = '') => `<div class="alert-box ${cls}" style="margin-bottom:14px"><div class="al-icon">${icon(ic)}</div>
  <div class="al-body"><div class="al-k">${k}</div><div class="al-t">${t}</div>${m ? `<div class="al-m">${m}</div>` : ''}</div></div>`;
const agoText = t => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? 'just now' : uptime(s) + ' ago'; };

// -------------------------------------------------------------------- apps
async function viewApps() {
  if (!ME.user.admin) return viewDashboard();
  view().innerHTML = pageHead('control / apps', 'Apps', 'Add things to your server with one click. Each app runs in its own box, apart from Stratum and your system.') +
    '<div id="ap-job"></div><div id="ap-list"><div class="empty">loading…</div></div>';
  let data = null, timer = null, wasBusy = false, alive = true, shown = '';
  const verb = {install: 'Installing', update: 'Updating', remove: 'Removing', start: 'Starting', stop: 'Stopping', restart: 'Restarting'};
  const url = a => `http://${location.hostname}:${a.port}`;
  const jobOf = id => data.waiting.find(w => w.app === id) || (data.job && data.job.state === 'running' && data.job.app === id ? data.job : null);

  const card = a => {
    const job = jobOf(a.id), have = !!a.state, on = a.state === 'running';
    const pill = job ? `<span class="pill info">${verb[job.op] || 'Working'}…</span>` : !have ? '' :
      on ? (a.answers ? '<span class="pill good">Running</span>' : '<span class="pill warn">Starting up</span>') :
      a.state === 'restarting' ? '<span class="pill bad">Keeps crashing</span>' : '<span class="pill">Stopped</span>';
    const address = `${location.hostname}:${a.port}`, dis = job ? 'disabled' : '';
    return `<section class="panel app-card" data-id="${a.id}"><div class="pb">
      <div class="app-top"><span class="app-ic" style="--c:${a.color}">${esc(a.name[0])}</span><div><b>${esc(a.name)}</b><div class="sub">${esc(a.group)} · ${esc(a.size)}</div></div>${pill}</div>
      <p>${esc(a.about)}</p>
      ${have ? `<div class="sub app-facts">${a.web ? '' : `address: <b>${esc(address)}</b><br>`}${a.memory ? `memory ${esc(a.memory)} · CPU ${esc(a.cpu)}` : esc(a.status || '')}</div>
        ${a.password ? `<div class="sub app-facts">first sign-in: <b>${esc(a.login)}</b> / <b>${esc(a.password)}</b></div>` : ''}
        ${a.note ? `<div class="app-tip">${esc(a.note)}</div>` : ''}` : ''}
      <div class="toolbar">${!have ? `<button class="primary" data-op="install" ${dis}>${icon('download')} Install</button>` :
        `${on && a.web ? `<a class="btn-link" href="${esc(url(a))}" target="_blank" rel="noopener"><button class="primary">Open</button></a>` : ''}
         ${on ? `<button data-op="stop" ${dis}>Stop</button>` : `<button data-op="start" ${dis}>Start</button>`}
         <button data-op="update" ${dis}>${icon('refresh')} Update</button><button class="danger" data-op="remove" title="Remove" aria-label="Remove ${esc(a.name)}" ${dis}>${icon('trash')}</button>`}</div>
    </div></section>`;
  };
  const draw = () => {
    const j = data.job, busy = data.waiting.length || (j && j.state === 'running');
    const name = id => (data.apps.find(a => a.id === id) || {name: id}).name;
    const stuck = data.waiting.find(w => Date.now() / 1000 - +w.id > 90) && !(j && j.state === 'running');
    $('#ap-job').innerHTML = stuck ? boxNote('warn', 'alert', 'nothing happens', 'The helper on the server isn\'t answering', 'Run <code>sudo stratum update</code> on the server, then come back here.') :
      j && (j.state === 'running' || Date.now() / 1000 - j.time < 300) ? boxNote(j.state === 'failed' ? 'crit' : j.state === 'running' ? 'info' : 'ok',
        j.state === 'failed' ? 'alert' : j.state === 'running' ? 'refresh' : 'apps', {running: 'working', done: 'finished', failed: 'failed'}[j.state],
        `${verb[j.op] || ''} ${esc(name(j.app))}${j.state === 'running' ? '…' : ''}`,
        j.log.map(esc).join('<br>') + (j.state === 'running' ? '<br><span class="sub">Big apps can take several minutes. You can leave this page.</span>' : '')) : '';
    const mine = data.apps.filter(a => a.state || jobOf(a.id)), rest = data.apps.filter(a => !mine.includes(a));
    const groups = [...new Set(rest.map(a => a.group))];
    const html = (mine.length ? `<h2 class="sec">Installed</h2><div class="app-grid">${mine.map(card).join('')}</div>` : '') +
      groups.map(g => `<h2 class="sec">${esc(g)}</h2><div class="app-grid">${rest.filter(a => a.group === g).map(card).join('')}</div>`).join('') +
      `<div class="sub" style="margin-top:18px">Apps can be opened by everyone on your network, so set a password in each of them. ${data.docker ? 'Docker ' + esc(data.docker) + '.' : 'Docker is installed together with your first app.'}</div>`;
    if (html !== shown) { $('#ap-list').innerHTML = html; shown = html; }
    if (wasBusy && !busy && j) toast(j.state === 'done' ? `${name(j.app)}: done` : `${name(j.app)}: failed`, j.state !== 'done');
    wasBusy = busy;
    clearTimeout(timer);
    if (alive) timer = setTimeout(load, busy ? 2000 : 15000);
  };
  const load = async () => { try { data = await api('api/admin/apps'); if (alive) draw(); } catch (e) { fail(e); } };
  const send = async body => { try { await api('api/admin/apps', {method: 'POST', body}); wasBusy = true; await load(); return true; } catch (e) { fail(e); return false; } };
  $('#ap-list').onclick = e => {
    const b = e.target.closest('[data-op]'); if (!b) return;
    const id = b.closest('[data-id]').dataset.id, a = data.apps.find(x => x.id === id), op = b.dataset.op;
    if (op === 'install') {
      const m = modal(`<h3>Install ${esc(a.name)}?</h3><form class="form" style="max-width:none"><div class="sub">Downloads about ${esc(a.size)} to the system disk.
        ${a.media ? ' It can read your media shares, but never change them.' : ''}${data.docker ? '' : ' Docker is installed first, because this is your first app.'}</div>
        ${a.agree ? `<label class="check"><input type="checkbox" name="agree" required> ${esc(a.agree)}</label>` : ''}
        <div class="toolbar" style="margin:0"><button class="primary" type="submit">Install</button><button type="button" data-close>Cancel</button></div></form>`);
      m.querySelector('form').onsubmit = async ev => { ev.preventDefault(); if (await send({op, app: id, agree: !!a.agree})) m.remove(); };
    } else if (op === 'remove') {
      const m = modal(`<h3>Remove ${esc(a.name)}?</h3><form class="form" style="max-width:none"><div class="sub">Your own films, music and files are never touched.</div>
        <label class="check"><input type="checkbox" name="data"> also delete everything saved inside ${esc(a.name)} (settings, accounts${id === 'minecraft' ? ', the world' : id === 'nextcloud' ? ', all files in Nextcloud' : ''})</label>
        <div class="toolbar" style="margin:0"><button class="danger" type="submit">Remove</button><button type="button" data-close>Cancel</button></div></form>`);
      m.querySelector('form').onsubmit = async ev => { ev.preventDefault(); if (await send({op, app: id, data: new FormData(ev.target).get('data') === 'on'})) m.remove(); };
    } else send({op, app: id});
  };
  cleanup = () => { alive = false; clearTimeout(timer); };
  await load();
  api('api/admin/apps', {method: 'POST', body: {op: 'status'}}).then(() => setTimeout(() => alive && load(), 4000)).catch(() => {});
}

// ---------------------------------------------------------------- security
async function viewSecurity() {
  if (!ME.user.admin) return viewDashboard();
  view().innerHTML = pageHead('control / security', 'Security', 'Who is signed in, who tried to get in, and which doors on the server are open.',
    `<button id="se-check">${icon('refresh')} Check again</button>`) + '<div id="se"><div class="empty">loading…</div></div>';
  let d = null, timer = null, alive = true;
  const label = {login: ['Signed in', 'good'], failed: ['Wrong password', 'warn'], 'failed-old': ['Wrong password', 'warn'], blocked: ['Blocked', 'bad'], unblocked: ['Unblocked', '']};
  const table = (head, rows) => `<div style="overflow-x:auto"><table class="tbl"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const blockBtn = ip => ip === d.my_ip || /^(127\.|::1$)/.test(ip) || d.blocks.some(b => b.ip === ip) ? '' : `<button data-block="${esc(ip)}">Block</button>`;
  const draw = () => {
    const warn = d.checks.filter(c => c.state === 'warn').length;
    const lanPorts = (d.ports || []).filter(p => !p.local), inner = (d.ports || []).length - lanPorts.length;
    const others = d.sessions.filter(s => !s.me).length, ssh = d.ssh || {failed: [], accepted: []};
    $('#se').innerHTML = (warn ? boxNote('warn', 'shield', 'worth a look', `${warn} thing${warn > 1 ? 's' : ''} to check`) : boxNote('ok', 'shield', 'all good', 'Nothing needs your attention')) +
     `<div class="se-grid">` +
     panel('Checks', d.checks.map(c => `<div class="se-check ${c.state}"><i></i><div><b>${esc(c.title)}</b><div class="sub">${c.text}</div></div></div>`).join(''), {right: d.checked ? 'checked ' + agoText(d.checked) : ''}) +
     panel('Blocked addresses', (d.blocks.length ? d.blocks.map(b => `<div class="se-row"><div><b class="mono">${esc(b.ip)}</b><div class="sub">${esc(b.reason)} · ${b.until ? 'until ' + when(b.until) : 'until you unblock it'}</div></div><button data-unblock="${esc(b.ip)}">Unblock</button></div>`).join('')
        : '<div class="sub">Nobody is blocked. Stratum blocks an address by itself after 10 wrong passwords in an hour.</div>') +
        `<form class="toolbar" id="se-block" style="margin:14px 0 0"><input type="text" name="ip" placeholder="192.168.1.20" autocomplete="off" spellcheck="false" required style="width:170px" aria-label="Address to block">
         <select name="hours" aria-label="For how long"><option value="24">1 day</option><option value="168">1 week</option><option value="0">always</option></select><button type="submit">Block</button></form>`) +
     `</div>` +
     panel('Signed in to Stratum', table(['User', 'Device', 'Address', 'Last seen', ''], d.sessions.map(s => `<tr><td><b>${esc(s.user)}</b></td><td>${esc(s.device || '–')}</td><td class="mono">${esc(s.ip || '–')}</td><td>${s.me ? 'this device' : agoText(s.seen)}</td>
        <td style="text-align:right">${s.me ? '' : `<button data-out="${esc(s.id)}">Sign out</button>`}</td></tr>`)), {flush: true, right: others ? `<button id="se-others">Sign out all others</button>` : ''}) +
     panel('Sign-ins to Stratum', d.events.length ? table(['When', 'What', 'User', 'Device', 'Address', ''], d.events.slice(0, 25).map(e => `<tr><td class="mono">${when(e.time)}</td><td><span class="pill ${label[e.kind][1]}">${label[e.kind][0]}</span></td>
        <td>${esc(e.kind.endsWith('blocked') ? 'by ' + e.user : e.user)}</td><td>${esc(e.device)}</td><td class="mono">${esc(e.ip)}</td><td style="text-align:right">${e.kind === 'failed' ? blockBtn(e.ip) : ''}</td></tr>`)) : '<div class="sub" style="padding:14px">Nothing yet. New sign-ins show up here.</div>', {flush: true}) +
     panel('Terminal sign-ins (SSH), last 7 days', !d.ssh ? '<div class="sub" style="padding:14px">Not checked yet. Click <b>Check again</b>.</div>' :
        !ssh.failed.length && !ssh.accepted.length ? '<div class="sub" style="padding:14px">Nobody signed in or tried to.</div>' :
        table(['When', 'What', 'User', 'Address', ''], ssh.failed.map(f => `<tr><td class="mono">${when(f.last)}</td><td><span class="pill warn">${f.count}× refused</span></td><td>${esc(f.users.join(', '))}</td><td class="mono">${esc(f.ip)}</td><td style="text-align:right">${blockBtn(f.ip)}</td></tr>`)
          .concat(ssh.accepted.map(f => `<tr><td class="mono">${when(f.time)}</td><td><span class="pill good">Signed in</span></td><td>${esc(f.user)}</td><td class="mono">${/^(127\.|::1$)/.test(f.ip) ? 'Stratum\'s terminal' : esc(f.ip)}</td><td></td></tr>`))), {flush: true}) +
     panel('Open doors on your network', !d.ports ? '<div class="sub" style="padding:14px">Not checked yet. Click <b>Check again</b>.</div>' :
        table(['Port', 'Used by', 'Program'], lanPorts.map(p => `<tr><td class="mono">${p.port} <span class="sub">${p.proto}</span></td><td>${p.name ? `<b>${esc(p.name)}</b>` : '<span class="pill">not known</span>'}</td><td class="mono">${esc(p.program || '–')}</td></tr>`)) +
        `<div class="sub" style="padding:12px 14px">Other devices at home can reach these. The internet normally can't, unless you opened them in your router.${inner ? ` ${inner} more can only be used by the server itself.` : ''}</div>`, {flush: true});
  };
  const load = async () => {
    clearTimeout(timer);
    try { d = await api('api/admin/security'); if (alive && document.activeElement?.closest('#se-block') == null) draw(); } catch (e) { fail(e); }
    if (alive) timer = setTimeout(load, 15000);
  };
  const act = async (body, msg) => { try { await api('api/admin/security', {method: 'POST', body}); toast(msg); if (document.activeElement) document.activeElement.blur(); await load(); } catch (e) { fail(e); } };
  $('#se').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.out) act({op: 'sign-out', id: b.dataset.out}, 'signed out');
    else if (b.id === 'se-others') { if (confirm('Sign out every other device? They need the password to get back in.')) act({op: 'sign-out-others'}, 'all other devices are signed out'); }
    else if (b.dataset.unblock) act({op: 'unblock', ip: b.dataset.unblock}, 'unblocked');
    else if (b.dataset.block && confirm(`Block ${b.dataset.block} for a week? That device can't reach the server at all.`)) act({op: 'block', ip: b.dataset.block, hours: 168}, 'blocked');
  };
  $('#se').onsubmit = e => {
    e.preventDefault(); const f = new FormData(e.target);
    act({op: 'block', ip: f.get('ip'), hours: +f.get('hours')}, 'blocked');
  };
  $('#se-check').onclick = async () => {
    try { await api('api/admin/action', {method: 'POST', body: {action: 'refresh'}}); toast('checking… this takes a few seconds'); setTimeout(() => alive && load(), 6000); } catch (e) { fail(e); }
  };
  cleanup = () => { alive = false; clearTimeout(timer); };
  await load();
}

// ------------------------------------------------------------ disk cleaner
async function viewCleaner() {
  if (!ME.user.admin) return viewDashboard();
  view().innerHTML = pageHead('storage / disk cleaner', 'Disk cleaner', 'See what fills your disks and make room. Nothing is deleted until you choose it.',
    `<button id="cl-sys">${icon('broom')} Clean up the system</button><button id="cl-scan" class="primary">${icon('search')} Scan</button>`) +
    '<div id="cl-disks" class="cl-disks"></div><div id="cl-state"></div><div id="cl-body"></div><div id="cl-bar" class="cl-bar" hidden></div>';
  let d = null, timer = null, alive = true, tab = 'duplicates', picked = new Map(), drawn = null, lastJob = null;
  const key = f => f.share + '\n' + f.path;
  const fileCell = f => `<b>${esc(f.path.split('/').pop())}</b><div class="sub">${esc([f.share, parentOf(f.path)].filter(Boolean).join(' / '))}</div>`;
  const row = (f, extra = '', keep = null) => `<label class="cl-file${f.locked ? ' locked' : ''}"><input type="checkbox" data-k="${esc(key(f))}" ${keep ? `data-keep="${esc(key(keep))}"` : ''} data-size="${f.size}" ${f.locked ? 'disabled' : ''} ${picked.has(key(f)) ? 'checked' : ''}>
     <span class="nm">${fileCell(f)}</span>${extra}<span class="mono">${bytes(f.size)}</span></label>`;
  const bar = () => {
    const n = picked.size, size = [...picked.values()].reduce((a, p) => a + p.size, 0);
    $('#cl-bar').hidden = !n;
    $('#cl-bar').innerHTML = `<b>${n} file${n > 1 ? 's' : ''} chosen</b><span>frees ${bytes(size)}</span><div class="grow"></div><button id="cl-none">Clear</button><button class="danger" id="cl-del">${icon('trash')} Delete…</button>`;
  };
  const body = () => {
    const r = d.result; if (!r) return '';
    const vw = r.versions.reduce((a, v) => a + v.waste, 0);
    const tabs = [['duplicates', 'Duplicates', r.duplicates_waste], ['versions', 'Films in two versions', vw], ['biggest', 'Biggest files', null], ['junk', 'Leftovers', r.junk_size], ['folders', 'What fills it', null]];
    const total = r.shares.reduce((a, s) => a + s.size, 0) || 1;
    const content = {
      duplicates: () => r.duplicates.length ? `<div class="toolbar"><button id="cl-auto">Choose all extra copies</button><span class="sub">One copy of each file always stays. Each copy is compared byte for byte before it's deleted.</span></div>` +
        r.duplicates.map(g => `<div class="cl-group"><div class="cl-gh"><b>${g.files.length} copies</b><span class="sub">${bytes(g.waste)} wasted</span></div>${g.files.map((f, i) => row(f, i ? '' : '<span class="pill good">keep</span>', i ? g.files[0] : g.files[1])).join('')}</div>`).join('') : '<div class="empty">No duplicate files. Nice.</div>',
      versions: () => r.versions.length ? '<div class="sub" style="margin-bottom:12px">The same film more than once, usually in different quality. Check before you delete: a special edition can look the same here.</div>' +
        r.versions.map(g => `<div class="cl-group"><div class="cl-gh"><b>${esc(g.title)}${g.year ? ` (${g.year})` : ''}${g.episode ? ' ' + esc(g.episode) : ''}</b></div>${g.files.map(f => row(f, f.quality ? `<span class="pill">${esc(f.quality)}</span>` : '')).join('')}</div>`).join('') : '<div class="empty">No film is there twice.</div>',
      biggest: () => r.biggest.length ? `<div class="cl-group">${r.biggest.map(f => row(f)).join('')}</div>` : '<div class="empty">No files over 50 MB.</div>',
      junk: () => r.junk.length ? `<div class="toolbar"><button id="cl-junk">Choose all</button><span class="sub">Unfinished downloads and hidden files left behind by Windows and Mac.</span></div><div class="cl-group">${r.junk.map(f => row(f)).join('')}</div>` : '<div class="empty">No leftovers found.</div>',
      folders: () => `<div class="se-grid">${panel('Shares', r.shares.map(s => `<div class="cl-use"><div><b>${esc(s.name)}</b><span class="sub">${s.files} files</span><span class="mono">${bytes(s.size)}</span></div><div class="meter"><i style="width:${s.size / total * 100}%"></i></div></div>`).join('') || '<div class="sub">empty</div>')}
        ${panel('Biggest folders', r.folders.map(f => `<a class="cl-use" href="${route(['files', f.share, ...f.path.split('/')])}"><div><b>${esc(f.path)}</b><span class="sub">${esc(f.share)}</span><span class="mono">${bytes(f.size)}</span></div><div class="meter"><i style="width:${f.size / (r.folders[0].size || 1) * 100}%"></i></div></a>`).join('') || '<div class="sub">no folders</div>')}</div>`,
    }[tab]();
    return `<div class="cl-tabs" role="tablist">${tabs.map(([k, n, s]) => `<button role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" data-tab="${k}">${n}${s ? ` <span class="sub">${bytes(s)}</span>` : ''}</button>`).join('')}</div>${content}`;
  };
  const draw = () => {
    const s = d.scan, j = d.job, busy = s.state === 'scanning' || (j && j.state === 'running');
    $('#cl-disks').innerHTML = d.disks.map(x => { const p = x.used / x.total * 100; return `<section class="panel"><div class="pb"><div class="sub">${x.shares.length ? 'share' + (x.shares.length > 1 ? 's' : '') + ': ' + esc(x.shares.join(', ')) : 'system disk'}</div>
      <div class="cl-free">${bytes(x.free)} <small>free of ${bytes(x.total)}</small></div><div class="meter"><i style="width:${p}%;background:${col(p)}"></i></div></div></section>`; }).join('');
    $('#cl-scan').disabled = busy;
    $('#cl-state').innerHTML = s.state === 'scanning' ? boxNote('info', 'search', 'scanning', esc(s.step) + '…', `${s.files} files so far. You can leave this page.`) :
      s.state === 'failed' ? boxNote('crit', 'alert', 'scan failed', esc(s.error)) :
      j && j.state === 'running' ? boxNote('info', 'broom', 'cleaning', `${j.done} of ${j.total} files`, esc(j.step)) :
      j && Date.now() / 1000 - j.time < 300 ? boxNote(j.errors.length ? 'warn' : 'ok', 'broom', 'finished', `Freed ${bytes(j.freed)}`, j.errors.map(esc).join('<br>')) :
      s.state === 'idle' ? `<div class="empty">Click <b>Scan</b> to look for duplicates, big files and leftovers.</div>` : '';
    const sig = d.result && JSON.stringify([tab, d.scan.time, j && j.time, d.result.duplicates_waste, d.result.biggest.length]);
    if (sig !== drawn) { drawn = sig; $('#cl-body').innerHTML = body(); }
    if (lastJob === 'running' && j && j.state === 'done') { picked.clear(); drawn = null; $('#cl-body').innerHTML = body(); toast(`freed ${bytes(j.freed)}`); }
    lastJob = j && j.state;
    bar();
    clearTimeout(timer);
    if (alive && busy) timer = setTimeout(load, 1000);
  };
  const load = async () => { try { d = await api('api/admin/cleaner'); if (alive) draw(); } catch (e) { fail(e); } };
  const pick = (box, on) => {
    box.checked = on;
    if (on) picked.set(box.dataset.k, {size: +box.dataset.size, keep: box.dataset.keep || null}); else picked.delete(box.dataset.k);
  };
  $('#cl-body').onchange = e => {
    if (!e.target.dataset.k) return;
    pick(e.target, e.target.checked);
    const g = e.target.closest('.cl-group');
    if (tab === 'duplicates' && g && $$('input', g).every(i => i.checked)) { pick(e.target, false); toast('one copy has to stay', true); }
    bar();
  };
  $('#cl-body').onclick = e => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; picked.clear(); drawn = null; draw(); }
    else if (e.target.closest('#cl-auto')) { $$('.cl-group', $('#cl-body')).forEach(g => $$('input', g).forEach((i, n) => { if (!i.disabled) pick(i, n > 0); })); bar(); }
    else if (e.target.closest('#cl-junk')) { $$('.cl-group input', $('#cl-body')).forEach(i => { if (!i.disabled) pick(i, true); }); bar(); }
  };
  $('#cl-bar').onclick = e => {
    if (e.target.closest('#cl-none')) { picked.clear(); drawn = null; draw(); }
    if (!e.target.closest('#cl-del')) return;
    const list = [...picked.entries()], split = k => { const i = k.indexOf('\n'); return {share: k.slice(0, i), path: k.slice(i + 1)}; };
    const m = modal(`<h3>Delete ${list.length} file${list.length > 1 ? 's' : ''}?</h3><div class="sub">This frees ${bytes(list.reduce((a, [, p]) => a + p.size, 0))}. There is no trash, so they can't be brought back.</div>
      <div class="cl-confirm">${list.slice(0, 100).map(([k]) => `<div>${esc(k.replace('\n', ' / '))}</div>`).join('')}${list.length > 100 ? `<div>… and ${list.length - 100} more</div>` : ''}</div>
      <div class="toolbar" style="margin:0"><button class="danger" id="cl-yes">Delete for good</button><button data-close>Cancel</button></div>`);
    m.querySelector('#cl-yes').onclick = async () => {
      // the copy that is checked against must be one that stays
      const groups = tab === 'duplicates' ? d.result.duplicates : [];
      const items = list.map(([k]) => { const g = groups.find(x => x.files.some(f => key(f) === k)), stay = g && g.files.find(f => !picked.has(key(f)));
        return {...split(k), keep: stay ? {share: stay.share, path: stay.path} : null}; });
      try { await api('api/admin/cleaner/delete', {method: 'POST', body: {items}}); m.remove(); lastJob = 'running'; await load(); } catch (e2) { fail(e2); }
    };
  };
  $('#cl-scan').onclick = async () => { try { picked.clear(); await api('api/admin/cleaner/scan', {method: 'POST', body: {}}); await load(); } catch (e) { fail(e); } };
  $('#cl-sys').onclick = async () => {
    if (!confirm('Clean up the system disk?\n\nThis removes downloaded update files, old system logs and leftovers from app updates. Your own files are not touched.')) return;
    try { await api('api/admin/action', {method: 'POST', body: {action: 'clean-system'}}); toast('cleaning… the result is under Administration → action log'); setTimeout(() => alive && load(), 8000); } catch (e) { fail(e); }
  };
  cleanup = () => { alive = false; clearTimeout(timer); };
  await load();
}
