'use strict';
/* Themes. One theme is chosen for the whole server and every device follows it (checked every
   minute, so a change shows up on the tablet and phones by itself). A device can instead keep its
   own theme ("only on this device"). The last known server theme is remembered, so pages draw in
   the right theme at once, without a flash. */
(function () {
  const LOCAL = 'stratum.theme.device', SERVER = 'stratum.theme.server';
  const LIST = [{"id": "graphite", "name": "Graphite", "about": "Stratum's standard look.", "swatch": ["#090b0e", "#111419", "#5b8cff"]}, {"id": "datacenter", "name": "Datacenter", "about": "The front of a server rack: perforated metal, blue LEDs.", "swatch": ["#0a0b0d", "#15171b", "#3aa0ff"]}, {"id": "tty", "name": "TTY", "about": "Pure root shell, like htop.", "swatch": ["#000", "#5fd7ff", "#87ffaf"]}, {"id": "noc", "name": "NOC Wall", "about": "Operations-centre video wall: big, bold tiles.", "swatch": ["#050b14", "#0b1626", "#19d27a"]}, {"id": "synthwave", "name": "Synthwave", "about": "Neon pink and cyan on a midnight grid.", "swatch": ["#120725", "#ff3df2", "#00f0ff"]}, {"id": "blueprint", "name": "Blueprint", "about": "An engineering drawing: white on drafting blue.", "swatch": ["#0d3a78", "#ffffff", "#ffe27a"]}, {"id": "frost", "name": "Frost", "about": "Frosted glass over an evening sky.", "swatch": ["#ff8fb1", "#7aa8ff", "#8f6bff"]}, {"id": "bevel", "name": "Bevel", "about": "A 90s desktop: grey bevels, pixel fonts.", "swatch": ["#008080", "#c0c0c0", "#000080"]}, {"id": "silver", "name": "Silver", "about": "Brushed aluminium, like a premium NAS front panel.", "swatch": ["#e9ecef", "#b9bfc6", "#1d5bbf"]}];
  const known = id => LIST.some(t => t.id === id);
  const ls = {get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
              set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }};
  try { localStorage.removeItem('stratum.theme'); } catch (e) {}  // per-device choice from 2.11: now follows the server
  let local = known(ls.get(LOCAL)) ? ls.get(LOCAL) : '';
  let server = known(ls.get(SERVER)) ? ls.get(SERVER) : 'graphite';
  const listeners = new Set();
  const apply = () => {
    const id = local || server;
    if (id !== 'graphite') document.documentElement.setAttribute('data-theme', id);
    else document.documentElement.removeAttribute('data-theme');
    listeners.forEach(f => { try { f(); } catch (e) {} });
  };
  apply();
  const refresh = async () => {
    try {
      const r = await fetch('api/theme', {credentials: 'same-origin', cache: 'no-store'});
      const t = (await r.json()).theme;
      if (known(t) && t !== server) { server = t; ls.set(SERVER, t); apply(); }
    } catch (e) {}
  };
  refresh();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.StratumThemes = {
    list: LIST,
    get: () => local || server,          // what this device shows
    server: () => server,                // what every device follows
    deviceOnly: () => !!local,
    onChange: f => listeners.add(f),
    async setAll(id) {                   // admins: change it for every device
      const r = await fetch('api/admin/theme', {method: 'POST', credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-Stratum': '1'}, body: JSON.stringify({theme: id})});
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'could not save the theme');
      server = id; ls.set(SERVER, id); local = ''; ls.set(LOCAL, ''); apply();
    },
    setDevice(id) { local = id && known(id) ? id : ''; ls.set(LOCAL, local); apply(); },  // '' = follow the server
  };
})();
