'use strict';
/* Shared browser terminal for Stratum (used by the main site and the tablet panel).
   StratumTerm.open(container, {user, theme, font, onState, onClose}) -> {close(), focus(), type(text)} */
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
    ['Paste', 'PASTE'], ['←', '\x1b[D'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['→', '\x1b[C'], ['^C', '\x03'],
  ];

  async function open(host, {user, onClose, onState = () => {}, theme, font} = {}) {
    await load();
    host.innerHTML = `<div class="st-term"><div class="st-screen"></div>
      <div class="st-keys">${KEYS.map(([l, v]) => `<button type="button" data-k="${encodeURIComponent(v)}">${l}</button>`).join('')}
      <span class="st-status">connecting…</span></div>
      <div class="st-paste" hidden><div class="st-paste-box">
        <div class="st-paste-h">Paste a command</div>
        <div class="st-paste-sub">Tap in the box, then long-press and choose <b>Paste</b> (or press Ctrl+V).</div>
        <textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" rows="4"></textarea>
        <div class="st-paste-btns"><button type="button" data-p="cancel">Cancel</button>
          <button type="button" data-p="insert">Insert</button><button type="button" data-p="run" class="primary">Insert &amp; run</button></div>
      </div></div></div>`;
    const screen = host.querySelector('.st-screen'), status = host.querySelector('.st-status');
    const fontFamily = font || 'ui-monospace, "JetBrains Mono", "SF Mono", "Cascadia Code", Menlo, Consolas, "DejaVu Sans Mono", monospace';
    // The letters are measured once, so the font has to be there first; otherwise the end of each line is cut off.
    if (document.fonts) await Promise.all(['', 'bold '].map(w => document.fonts.load(`${w}14px ${fontFamily}`))).catch(() => {});
    const term = new window.Terminal({
      cursorBlink: true, fontSize: 14, scrollback: 5000, allowProposedApi: false, fontFamily,
      theme: theme || {background: '#0b0e13', foreground: '#e3e7ed', cursor: '#5b8cff', selectionBackground: '#5b8cff55',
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

    ws.onopen = () => { status.textContent = `${user}@server`; status.className = 'st-status ok'; term.focus(); onState('open'); };
    ws.onmessage = e => term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
    ws.onclose = e => {
      status.textContent = 'disconnected'; status.className = 'st-status bad';
      if (!closed) term.write('\r\n\x1b[38;5;244m[session ended' + (e.code === 1006 && !e.wasClean ? ': could not connect, or you are not signed in as an admin' : '') + ']\x1b[0m\r\n');
      if (onClose) onClose();
      onState('closed');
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
    // ---- pasting: the phone/tablet button, Ctrl+V / Ctrl+Shift+V, and right-click where the browser allows it
    const box = host.querySelector('.st-paste'), area = box.querySelector('textarea');
    const insert = (text, run) => {
      if (!text) return;
      text = text.replace(/\r\n?/g, '\n');
      if (run) text = text.replace(/\n+$/, '');
      term.paste(text);              // bracketed paste: a multi-line paste is not run line by line by surprise
      if (run) send('\r');
      term.focus();
    };
    const openBox = () => { area.value = ''; box.hidden = false; setTimeout(() => area.focus(), 30); };
    const closeBox = () => { box.hidden = true; term.focus(); };
    const pasteClipboard = async () => {
      // Reading the clipboard directly only works on https (e.g. through Tailscale); otherwise ask for it in a box.
      if (navigator.clipboard && navigator.clipboard.readText && window.isSecureContext) {
        try { const t = await navigator.clipboard.readText(); if (t) { insert(t); return; } } catch (e) {}
      }
      openBox();
    };
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-p]');
      if (!b) { if (e.target === box) closeBox(); return; }
      const what = b.dataset.p, text = area.value;
      closeBox();
      if (what !== 'cancel') insert(text, what === 'run');
    });
    area.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); closeBox(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); const t = area.value; closeBox(); insert(t, true); }
    });
    term.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown') return true;
      const k = (e.key || '').toLowerCase();
      // Ctrl+V / Ctrl+Shift+V / Cmd+V: let the browser paste (xterm picks it up from its paste event)
      if (k === 'v' && (e.ctrlKey || e.metaKey) && !e.altKey) return false;
      // Ctrl+Shift+C copies the selection (plain Ctrl+C stays "stop the program")
      if (k === 'c' && e.ctrlKey && e.shiftKey && term.hasSelection()) {
        const t = term.getSelection();
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).catch(() => {});
        else { area.value = t; area.select(); try { document.execCommand('copy'); } catch (err) {} area.value = ''; term.focus(); }
        e.preventDefault(); return false;
      }
      return true;
    });
    screen.addEventListener('contextmenu', e => {
      if (navigator.clipboard && navigator.clipboard.readText && window.isSecureContext) { e.preventDefault(); pasteClipboard(); }
    });
    host.querySelector('.st-keys').addEventListener('click', e => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      const v = decodeURIComponent(b.dataset.k);
      if (v === 'PASTE') { pasteClipboard(); return; }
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
      type(text) { insert(text); },
    };
  }

  window.StratumTerm = {open, load};
})();
