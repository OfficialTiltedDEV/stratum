#!/bin/sh
# Downloads (BitTorrent) for Stratum: installs Transmission and runs it as the stratum user, so finished
# files belong to Stratum and appear in its shares. Its control port listens on this server only
# (127.0.0.1:9091) with a random password; you use it through Stratum's Downloads page.
#
#   sudo stratum downloads          set up (or repair)
#   sudo stratum downloads remove   take it away again (your downloaded files are kept)
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo stratum downloads"; exit 1; }
DATA=/var/lib/stratum
CONF=$DATA/transmission
DROPIN=/etc/systemd/system/transmission-daemon.service.d

if [ "$1" = "remove" ]; then
  echo "==> Removing Stratum's downloads"
  systemctl disable --now transmission-daemon >/dev/null 2>&1 || true
  rm -rf "$DROPIN/stratum.conf" "$CONF" "$DATA/transmission-rpc.json" "$DATA/downloads-state.json"
  systemctl daemon-reload
  if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get remove -y -q transmission-daemon >/dev/null || true; fi
  echo "Done. Files you downloaded are still in your shares. The Downloads page now says it isn't set up."
  exit 0
fi

id stratum >/dev/null 2>&1 || { echo "Stratum isn't installed yet. Run the Stratum installer first."; exit 1; }
if ! command -v transmission-daemon >/dev/null 2>&1; then
  echo "==> Installing Transmission"
  if command -v apt-get >/dev/null; then
    apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q transmission-daemon
  elif command -v dnf >/dev/null; then dnf install -y transmission-daemon
  elif command -v pacman >/dev/null; then pacman -S --noconfirm --needed transmission-cli
  else echo "Install transmission-daemon with your package manager, then run this again."; exit 1; fi
fi
systemctl stop transmission-daemon >/dev/null 2>&1 || true   # it rewrites its settings when it stops

echo "==> Running Transmission as the stratum user"
mkdir -p "$DROPIN" "$CONF"
cat > "$DROPIN/stratum.conf" <<EOF
[Service]
User=stratum
Group=stratum
UMask=0002
ExecStart=
ExecStart=/usr/bin/transmission-daemon -f --log-level=error --config-dir $CONF
EOF

# Settings: control port on this server only, random password, no UPnP, sensible defaults.
python3 - "$CONF/settings.json" "$DATA/transmission-rpc.json" <<'PY'
import json, os, secrets, sys
path, rpc = sys.argv[1], sys.argv[2]
try:
    s = json.load(open(path))
except (OSError, ValueError):
    s = {}
try:
    pw = json.load(open(rpc))["password"]
except (OSError, ValueError, KeyError):
    pw = secrets.token_urlsafe(24)
s.update({
    "rpc-enabled": True, "rpc-bind-address": "127.0.0.1", "rpc-port": 9091,
    "rpc-whitelist-enabled": True, "rpc-whitelist": "127.0.0.1,::1", "rpc-host-whitelist-enabled": True,
    "rpc-authentication-required": True, "rpc-username": "stratum", "rpc-password": pw,
    "download-dir": "/srv/stratum/Media", "incomplete-dir-enabled": False,
    "rename-partial-files": True, "umask": 2,
    "port-forwarding-enabled": False, "peer-port-random-on-start": False, "peer-port": 51413,
    "encryption": 1, "lpd-enabled": False,
    "ratio-limit-enabled": True, "ratio-limit": 2.0,
    "download-queue-enabled": True, "download-queue-size": 3,
})
json.dump(s, open(path, "w"), indent=2)
json.dump({"url": "http://127.0.0.1:9091/transmission/rpc", "user": "stratum", "password": pw}, open(rpc, "w"))
os.chmod(rpc, 0o600)
PY
chown -R stratum:stratum "$CONF" "$DATA/transmission-rpc.json"
chmod 700 "$CONF"

systemctl daemon-reload
systemctl enable --now transmission-daemon
sleep 2
if systemctl is-active --quiet transmission-daemon; then
  echo
  echo "Downloads are ready: open Stratum -> Downloads."
  echo "Remove again any time with:  sudo stratum downloads remove"
else
  echo "Transmission didn't start. Details:  sudo journalctl -u transmission-daemon -n 30"
  exit 1
fi
