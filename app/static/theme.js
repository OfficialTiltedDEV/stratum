'use strict';
/* Applies this device's theme before the page draws (no flash), and lets the pages change it.
   The choice is per device (localStorage), so the tablet and your phone can look different. */
(function () {
  const KEY = 'stratum.theme';
  const LIST = [{"id": "graphite", "name": "Graphite", "about": "Stratum's standard look.", "swatch": ["#090b0e", "#111419", "#5b8cff"]}, {"id": "datacenter", "name": "Datacenter", "about": "The front of a server rack: perforated metal, blue LEDs.", "swatch": ["#0a0b0d", "#15171b", "#3aa0ff"]}, {"id": "tty", "name": "TTY", "about": "Pure root shell, like htop.", "swatch": ["#000", "#5fd7ff", "#87ffaf"]}, {"id": "noc", "name": "NOC Wall", "about": "Operations-centre video wall: big, bold tiles.", "swatch": ["#050b14", "#0b1626", "#19d27a"]}, {"id": "synthwave", "name": "Synthwave", "about": "Neon pink and cyan on a midnight grid.", "swatch": ["#120725", "#ff3df2", "#00f0ff"]}, {"id": "blueprint", "name": "Blueprint", "about": "An engineering drawing: white on drafting blue.", "swatch": ["#0d3a78", "#ffffff", "#ffe27a"]}, {"id": "frost", "name": "Frost", "about": "Frosted glass over an evening sky.", "swatch": ["#ff8fb1", "#7aa8ff", "#8f6bff"]}, {"id": "bevel", "name": "Bevel", "about": "A 90s desktop: grey bevels, pixel fonts.", "swatch": ["#008080", "#c0c0c0", "#000080"]}, {"id": "silver", "name": "Silver", "about": "Brushed aluminium, like a premium NAS front panel.", "swatch": ["#e9ecef", "#b9bfc6", "#1d5bbf"]}];
  const apply = id => {
    if (id && id !== 'graphite' && LIST.some(t => t.id === id)) document.documentElement.setAttribute('data-theme', id);
    else document.documentElement.removeAttribute('data-theme');
  };
  let current = 'graphite';
  try { current = localStorage.getItem(KEY) || 'graphite'; } catch (e) {}
  apply(current);
  window.StratumThemes = {
    list: LIST,
    get: () => (LIST.some(t => t.id === current) ? current : 'graphite'),
    set(id) { current = id; try { localStorage.setItem(KEY, id); } catch (e) {} apply(id); },
  };
})();
