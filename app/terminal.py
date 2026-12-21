"""Browser terminal: a WebSocket connected to an SSH session on this same machine.

Why SSH? The Stratum service runs as a locked-down account that can't run sudo. Opening
`ssh <user>@127.0.0.1` inside a pseudo-terminal gives the admin a normal login shell for
their own Linux account, with sudo, and the Linux password is asked for every time.
"""

import base64
import hashlib
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import threading
import time

try:
    import fcntl
    import termios
except ImportError:  # not on Linux
    fcntl = termios = None

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
USER_RE = re.compile(r"^[a-z_][a-z0-9_.-]{0,31}$")
MAX_SESSIONS = int(os.environ.get("STRATUM_TERMINAL_MAX", "4"))
IDLE_TIMEOUT = int(os.environ.get("STRATUM_TERMINAL_IDLE", str(30 * 60)))  # seconds without input
SSH_PORT = os.environ.get("STRATUM_SSH_PORT", "22")
SSH = shutil.which("ssh")

slots = threading.Semaphore(MAX_SESSIONS)


def enabled():
    return os.environ.get("STRATUM_TERMINAL", "1") != "0"


def accept_key(key):
    return base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()


class Closed(Exception):
    pass


class WebSocket:
    """Just enough of RFC 6455 for a terminal: binary and text frames, ping, close."""

    def __init__(self, rfile, sock):
        self.rfile = rfile
        self.sock = sock
        self.lock = threading.Lock()
        self.closed = False

    def _read(self, n):
        data = self.rfile.read(n)
        if not data or len(data) < n:
            raise Closed()
        return data

    def recv(self):
        """Return (opcode, payload) for the next complete message."""
        parts, first_op = [], None
        while True:
            b0, b1 = self._read(2)
            fin, op = b0 & 0x80, b0 & 0x0F
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            if n > 1 << 20:
                raise Closed()
            mask = self._read(4) if b1 & 0x80 else None
            data = self._read(n) if n else b""
            if mask:
                data = bytes(c ^ mask[i % 4] for i, c in enumerate(data))
            if op == 0x8:
                raise Closed()
            if op == 0x9:  # ping
                self.send(data, 0xA)
                continue
            if op == 0xA:
                continue
            if op != 0:
                first_op = op
            parts.append(data)
            if fin:
                return first_op, b"".join(parts)

    def send(self, data, op=0x2):
        if self.closed:
            raise Closed()
        n = len(data)
        if n < 126:
            head = struct.pack(">BB", 0x80 | op, n)
        elif n < 1 << 16:
            head = struct.pack(">BBH", 0x80 | op, 126, n)
        else:
            head = struct.pack(">BBQ", 0x80 | op, 127, n)
        with self.lock:
            try:
                self.sock.sendall(head + data)
            except OSError:
                self.closed = True
                raise Closed()

    def close(self):
        if not self.closed:
            try:
                self.send(b"", 0x8)
            except Closed:
                pass
        self.closed = True


def _set_size(fd, cols, rows):
    if fcntl:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def run(ws, user, cols, rows, data_dir):
    """Run one SSH terminal session until either side closes."""
    def say(text):
        ws.send(("\r\n\x1b[38;5;110m" + text + "\x1b[0m\r\n").encode())

    if not SSH:
        say("The ssh client is not installed on the server. Install it with: sudo apt install openssh-client")
        return
    if not slots.acquire(blocking=False):
        say(f"Too many terminals are open (limit {MAX_SESSIONS}). Close one and try again.")
        return
    pid = fd = t = None
    try:
        known = os.path.join(data_dir, "ssh_known_hosts")
        args = [SSH, "-tt", "-p", SSH_PORT,
                "-o", "StrictHostKeyChecking=accept-new", "-o", f"UserKnownHostsFile={known}",
                "-o", "ServerAliveInterval=30", "-o", "LogLevel=ERROR",
                "-o", "PreferredAuthentications=keyboard-interactive,password",
                f"{user}@127.0.0.1"]
        env = {"TERM": "xterm-256color", "LANG": os.environ.get("LANG", "C.UTF-8"),
               "HOME": data_dir, "PATH": "/usr/local/bin:/usr/bin:/bin"}
        pid, fd = pty.fork()
        if pid == 0:  # child: become ssh straight away
            try:
                os.execve(SSH, args, env)
            finally:
                os._exit(127)
        _set_size(fd, cols, rows)
        say(f"Connecting to {user}@this server over SSH. Enter your Linux password when asked.")

        last_input = [time.monotonic()]

        def pump_output():
            try:
                while True:
                    r, _, _ = select.select([fd], [], [], 5)
                    if r:
                        try:
                            data = os.read(fd, 65536)
                        except OSError:
                            break
                        if not data:
                            break
                        ws.send(data)
                    if time.monotonic() - last_input[0] > IDLE_TIMEOUT:
                        say("Closed after 30 minutes without input.")
                        break
            except Closed:
                pass
            finally:
                ws.close()
                try:
                    ws.sock.shutdown(2)  # unblock the reader below
                except OSError:
                    pass

        t = threading.Thread(target=pump_output, daemon=True)
        t.start()
        while not ws.closed:
            try:
                op, payload = ws.recv()
            except (Closed, OSError, ValueError):
                break
            last_input[0] = time.monotonic()
            if op == 0x1:  # text frame: control message
                try:
                    msg = json.loads(payload.decode())
                except ValueError:
                    continue
                if msg.get("type") == "resize":
                    c, r = int(msg.get("cols", 80)), int(msg.get("rows", 24))
                    if 10 <= c <= 500 and 3 <= r <= 300:
                        _set_size(fd, c, r)
                        os.kill(pid, signal.SIGWINCH)
            else:  # binary frame: keystrokes
                os.write(fd, payload)
        ws.close()  # browser left: answer its close at once, then end SSH below
    finally:
        if pid:
            try:
                os.kill(pid, signal.SIGHUP)
                for _ in range(20):  # up to 1 second to exit cleanly
                    if os.waitpid(pid, os.WNOHANG)[0]:
                        break
                    time.sleep(0.05)
                else:
                    os.kill(pid, signal.SIGKILL)
                    os.waitpid(pid, 0)
            except (ProcessLookupError, ChildProcessError):
                pass
        if t is not None:
            t.join(timeout=3)  # output thread ends once SSH is gone
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        slots.release()
