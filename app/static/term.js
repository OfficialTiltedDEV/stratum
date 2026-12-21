'use strict';
/* Shared browser terminal for Stratum (used by the main site and the tablet panel).
   StratumTerm.open(container, {user, onClose}) -> {close()} */
(function () {
  let loading = null;
  function load() {
    if (window.Terminal && window.FitAddon) return Promise.resolve();
    if (loading) return loading;
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'static/vendor/xterm.css';
    document.head.appendChild(css);
    const script = src => new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('could not load ' + src));
      document.head.appendChild(s);
    });
    loading = script('static/vendor/xterm.js').then(() => script('static/vendor/addon-fit.js'));
    return loading;
  }

  // Keys that are hard or impossible to type on a tablet's on-screen keyboard (or a compact one).
  const KEYS = [
    ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl', 'CTRL'], ['|', '|'], ['~', '~'], ['/', '/'], ['-', '-'],
    ['←', '\x1b[D'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['→', '\x1b[C'], ['^C', '\x03'],
  ];

  async function open(host, {user, onClose} = {}) {
    await load();
    host.innerHTML = `<div class="st-term"><div class="st-screen"></div>
      <div class="st-keys">${KEYS.map(([l, v]) => `<button type="button" data-k="${encodeURIComponent(v)}">${l}</button>`).join('')}
      <span class="st-status">connecting…</span></div></div>`;
    const screen = host.querySelector('.st-screen'), status = host.querySelector('.st-status');
    const term = new window.Terminal({
      cursorBlink: true, fontSize: 14, scrollback: 5000, allowProposedApi: false,
      fontFamily: 'ui-monospace, "JetBrains Mono", "SF Mono", "Cascadia Code", Menlo, Consolas, "DejaVu Sans Mono", monospace',
      theme: {background: '#0b0e13', foreground: '#e3e7ed', cursor: '#5b8cff', selectionBackground: '#5b8cff55',
        black: '#1f242d', blue: '#5b8cff', brightBlue: '#7aa2ff', green: '#3ecf8e', red: '#f0525f', yellow: '#f2a93b'},
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(screen);
    try { fit.fit(); } catch (e) {}

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/api/terminal?` + new URLSearchParams({user, cols: term.cols, rows: term.rows});
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const enc = new TextEncoder();
    let ctrl = false, closed = false;
    const send = s => { if (ws.readyState === 1) ws.send(enc.encode(s)); };
    const ctrlBtn = host.querySelector('[data-k="CTRL"]');
    const setCtrl = on => { ctrl = on; ctrlBtn.classList.toggle('on', on); };

    ws.onopen = () => { status.textContent = `${user}@server`; status.className = 'st-status ok'; term.focus(); };
    ws.onmessage = e => term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
    ws.onclose = e => {
      status.textContent = 'disconnected'; status.className = 'st-status bad';
      if (!closed) term.write('\r\n\x1b[38;5;244m[session ended' + (e.code === 1006 && !e.wasClean ? ': could not connect, or you are not signed in as an admin' : '') + ']\x1b[0m\r\n');
      if (onClose) onClose();
    };
    term.onData(d => {
      if (ctrl && d.length === 1) {
        const c = d.toUpperCase().charCodeAt(0);
        if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64);  // Ctrl+letter
        setCtrl(false);
      }
      send(d);
    });
    const sendSize = () => {
      try { fit.fit(); } catch (e) { return; }
      if (ws.readyState === 1) ws.send(JSON.stringify({type: 'resize', cols: term.cols, rows: term.rows}));
    };
    term.onResize(sendSize);
    const ro = new ResizeObserver(() => { try { fit.fit(); } catch (e) {} });
    ro.observe(screen);
    host.querySelector('.st-keys').addEventListener('click', e => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const v = decodeURIComponent(b.dataset.k);
      if (v === 'CTRL') setCtrl(!ctrl); else send(v);
      term.focus();
    });
    return {
      close() {
        closed = true; ro.disconnect();
        try { ws.close(); } catch (e) {}
        term.dispose(); host.innerHTML = '';
      },
      focus() { term.focus(); },
    };
  }

  window.StratumTerm = {open, load};
})();
