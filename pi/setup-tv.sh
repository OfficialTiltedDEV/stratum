#!/bin/sh
# Stratum TV: turns a Raspberry Pi (Raspberry Pi OS Lite, 64-bit) into a TV player for Stratum.
# The TV shows Stratum's overview when idle and plays films sent with "Play on TV".
#
# On the Pi:
#   curl -fsSL https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/pi/setup-tv.sh | sudo sh
# It asks for your server's address and a setup code (Stratum -> Administration -> TV players -> Add TV).
#   sudo sh setup-tv.sh remove      takes it away again
#   sudo stratum remote   checks the TV remote
#   sudo stratum update   gets the newest Stratum TV program
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo sh setup-tv.sh"; exit 1; }
newest() {  # address of the newest commit: GitHub may serve an old copy of "main" for 5 minutes
  R=https://raw.githubusercontent.com/OfficialTiltedDEV/stratum
  C=$(curl -fsSL --connect-timeout 10 --max-time 20 -H "Accept: application/vnd.github.sha" \
    https://api.github.com/repos/OfficialTiltedDEV/stratum/commits/main 2>/dev/null || true)
  case "$C" in *[!0-9a-f]*|"") echo "$R/main" ;; *) echo "$R/$C" ;; esac
}
RAW=${STRATUM_RAW:-$(newest)}
USER_TV=stratumtv
DIR=/opt/stratum-tv

# The mouse pointer: a see-through cursor theme, because the kiosk draws a pointer of its own.
hide_pointer() {
  # cage ignores XCURSOR_THEME and always loads the theme called "default"
  rm -rf "$DIR/icons"
  mkdir -p "$DIR/icons/default/cursors" /etc/systemd/system/stratum-tv.service.d
  python3 - "$DIR/icons/default" <<'PY'
import os, struct, sys
base = sys.argv[1]
size = 24
head = struct.pack("<4s3I", b"Xcur", 16, 0x10000, 1) + struct.pack("<3I", 0xfffd0002, size, 28)
img = struct.pack("<9I", 36, 0xfffd0002, size, 1, 1, 1, 0, 0, 0) + struct.pack("<I", 0)  # one transparent pixel
for n in ("default", "left_ptr", "pointer", "hand2", "text", "xterm", "watch", "wait", "progress", "grab", "none"):
    with open(os.path.join(base, "cursors", n), "wb") as f:
        f.write(head + img)
with open(os.path.join(base, "index.theme"), "w") as f:
    f.write("[Icon Theme]\nName=default\n")
PY
  chmod -R a+rX "$DIR/icons"
  printf '[Service]\nEnvironment=XCURSOR_PATH=%s/icons XCURSOR_THEME=default XCURSOR_SIZE=24\n' "$DIR" \
    > /etc/systemd/system/stratum-tv.service.d/pointer.conf
}

# "sudo stratum update" on the Pi too (left alone if this machine is a Stratum server)
BIN=/usr/local/bin/stratum
add_command() {
  if [ -e "$BIN" ] && ! grep -q "Stratum TV command" "$BIN"; then return 0; fi
  cat > "$BIN.new" <<'CMD'
#!/bin/sh
# Stratum TV command (this Raspberry Pi is a TV player)
newest() {  # address of the newest commit: GitHub may serve an old copy of "main" for 5 minutes
  R=https://raw.githubusercontent.com/OfficialTiltedDEV/stratum
  C=$(curl -fsSL --connect-timeout 10 --max-time 20 -H "Accept: application/vnd.github.sha" \
    https://api.github.com/repos/OfficialTiltedDEV/stratum/commits/main 2>/dev/null || true)
  case "$C" in *[!0-9a-f]*|"") echo "$R/main" ;; *) echo "$R/$C" ;; esac
}
case "$1" in
  update|remote|remove|logs) ;;
  *) echo "Stratum TV on this Raspberry Pi:"
     echo "  sudo stratum update   get the newest version"
     echo "  sudo stratum remote   test the TV remote"
     echo "  sudo stratum logs     show what it is doing (Ctrl+C to stop)"
     echo "  sudo stratum remove   uninstall Stratum TV"
     exit 0 ;;
esac
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo:  sudo stratum $1"; exit 1; }
[ "$1" = "logs" ] && exec journalctl -u stratum-tv -n 40 -f
T=$(mktemp) || exit 1
trap 'rm -f "$T"' EXIT
if [ "$1" = "update" ]; then  # always run the newest installer
  RAW=${STRATUM_RAW:-$(newest)}
  export STRATUM_RAW="$RAW"
  curl -fsSL --connect-timeout 10 --max-time 60 "$RAW/pi/setup-tv.sh" -o "$T" ||
    { echo "Couldn't download the update. Is the Pi online?"; exit 1; }
else
  cp /opt/stratum-tv-setup.sh "$T" || exit 1
fi
sh "$T" "$1"
CMD
  chmod 755 "$BIN.new" && mv "$BIN.new" "$BIN"
}

if [ "$1" = "update" ]; then
  echo "1/3 Downloading the newest Stratum TV"
  curl -fsSL --connect-timeout 10 --max-time 60 "$RAW/pi/stratum-tv.py" -o "$DIR/stratum-tv.py.new" ||
    { echo "Couldn't download it. Is the Pi online?"; exit 1; }
  curl -fsSL --connect-timeout 10 --max-time 60 "$RAW/pi/stratum-osd.lua" -o "$DIR/stratum-osd.lua.new" ||
    { echo "Couldn't download it. Is the Pi online?"; exit 1; }
  chmod 644 "$DIR/stratum-osd.lua.new" && mv "$DIR/stratum-osd.lua.new" "$DIR/stratum-osd.lua"
  if ! fc-list 2>/dev/null | grep -qi "JetBrains"; then
    echo "    ... and Stratum's fonts (once)"
    DEBIAN_FRONTEND=noninteractive timeout 180 apt-get install -y -q --no-install-recommends fonts-inter fonts-jetbrains-mono >/dev/null 2>&1 || true
  fi
  chmod 755 "$DIR/stratum-tv.py.new" && mv "$DIR/stratum-tv.py.new" "$DIR/stratum-tv.py"
  curl -fsSL --connect-timeout 10 --max-time 60 "$RAW/pi/setup-tv.sh" -o /opt/stratum-tv-setup.sh || true
  echo "2/3 Restarting (the TV goes black for a moment)"
  # don't wait 90 s for the browser to close
  mkdir -p /etc/systemd/system/stratum-tv.service.d
  printf '[Service]\nTimeoutStopSec=8\n' > /etc/systemd/system/stratum-tv.service.d/stop.conf
  hide_pointer
  add_command
  systemctl daemon-reload
  systemctl kill -s KILL stratum-tv.service 2>/dev/null || true
  systemctl restart --no-block stratum-tv.service
  sleep 6
  if systemctl is-active --quiet stratum-tv.service; then echo "3/3 Stratum TV $(sed -n 's/^VERSION = "\([^"]*\)".*/\1/p' "$DIR/stratum-tv.py") is running. Next time: sudo stratum update"
  else echo "3/3 Updated, but it hasn't started yet. Look at: sudo journalctl -u stratum-tv -n 50"; fi
  exit 0
fi

if [ "$1" = "remote" ]; then
  echo "--- HDMI ports"; grep -H . /sys/class/drm/card*-HDMI-A-*/status 2>/dev/null || true
  echo "--- CEC devices"; ls -l /dev/cec* 2>&1 || true
  echo "--- What Stratum TV said about the remote"
  journalctl -u stratum-tv -b --no-pager -o cat | grep "TV remote" | tail -8 || true
  echo "--- Press some buttons on the TV remote now (20 seconds)..."
  timeout 20 journalctl -u stratum-tv -f -n 0 -o cat | grep --line-buffered "TV remote" || true
  echo "--- Done"
  exit 0
fi

if [ "$1" = "remove" ]; then
  systemctl disable --now stratum-tv.service 2>/dev/null || true
  rm -rf /etc/systemd/system/stratum-tv.service.d
  rm -f /etc/systemd/system/stratum-tv.service /etc/stratum-tv.json
  rm -rf "$DIR"
  grep -q "Stratum TV command" "$BIN" 2>/dev/null && rm -f "$BIN"
  systemctl daemon-reload
  systemctl set-default multi-user.target >/dev/null 2>&1 || true
  echo "Stratum TV removed. (The $USER_TV user is kept; remove it with: sudo userdel -r $USER_TV)"
  exit 0
fi

ask() { printf '%s' "$1" >/dev/tty; read -r REPLY </dev/tty; echo "$REPLY"; }
SERVER=${1:-}
CODE=${2:-}
[ -n "$SERVER" ] || SERVER=$(ask "Stratum server address (e.g. http://192.168.10.120:8088): ")
case "$SERVER" in http://*|https://*) ;; *) SERVER="http://$SERVER" ;; esac
echo "$SERVER" | grep -q ':[0-9][0-9]*$' || SERVER="$SERVER:8088"
[ -n "$CODE" ] || CODE=$(ask "Setup code from Stratum (Administration -> TV players -> Add TV): ")

echo "==> Installing the player, the screen and TV-remote support (a few minutes)"
apt-get update -q
CHROMIUM=chromium
apt-cache show chromium >/dev/null 2>&1 || CHROMIUM=chromium-browser
DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
  cage "$CHROMIUM" mpv cec-utils python3 fonts-dejavu-core ca-certificates curl
DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends fonts-inter fonts-jetbrains-mono || true
command -v chromium >/dev/null 2>&1 && BROWSER=chromium || BROWSER=chromium-browser

id "$USER_TV" >/dev/null 2>&1 || useradd -m -s /usr/sbin/nologin "$USER_TV"
for g in video render audio input; do getent group "$g" >/dev/null && usermod -aG "$g" "$USER_TV"; done

mkdir -p "$DIR"
if [ -f "$(dirname "$0")/stratum-tv.py" ]; then cp "$(dirname "$0")/stratum-tv.py" "$DIR/"
else curl -fsSL "$RAW/pi/stratum-tv.py" -o "$DIR/stratum-tv.py"; fi
chmod 755 "$DIR/stratum-tv.py"
curl -fsSL "$RAW/pi/stratum-osd.lua" -o "$DIR/stratum-osd.lua"

echo "==> Pairing with Stratum"
STRATUM_TV_CONFIG=/etc/stratum-tv.json python3 "$DIR/stratum-tv.py" --register "$SERVER" "$CODE"
chown "$USER_TV:$USER_TV" /etc/stratum-tv.json
TOKEN=$(python3 -c 'import json;print(json.load(open("/etc/stratum-tv.json"))["token"])')

# What runs on the TV: the overview in a kiosk browser, with the agent (which opens mpv on top).
cat > "$DIR/session.sh" <<EOF
#!/bin/sh
$BROWSER --kiosk --ozone-platform=wayland --noerrdialogs --disable-infobars --no-first-run \\
  --disable-session-crashed-bubble --password-store=basic --check-for-update-interval=31536000 \\
  --user-data-dir=/home/$USER_TV/.stratum-tv-browser "$SERVER/tv#tv=$TOKEN" &
exec python3 $DIR/stratum-tv.py
EOF
chown root:"$USER_TV" "$DIR/session.sh"; chmod 750 "$DIR/session.sh"   # holds the TV's token

cat > /etc/systemd/system/stratum-tv.service <<EOF
[Unit]
Description=Stratum TV (overview + player on the TV)
After=systemd-user-sessions.service network-online.target
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
User=$USER_TV
PAMName=login
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
Environment=XDG_SESSION_TYPE=wayland
Environment=STRATUM_TV_CONFIG=/etc/stratum-tv.json
ExecStart=/usr/bin/cage -d -s -- $DIR/session.sh
TimeoutStopSec=8
Restart=always
RestartSec=3

[Install]
WantedBy=graphical.target
EOF
hide_pointer
add_command
systemctl daemon-reload
systemctl set-default graphical.target >/dev/null
systemctl disable getty@tty1.service >/dev/null 2>&1 || true
systemctl enable --now stratum-tv.service

echo
echo "Stratum TV is running: the TV should show your Stratum overview in a few seconds."
echo "Play a film: open it in Stratum on your phone and press 'Play on TV'."
curl -fsSL "$RAW/pi/setup-tv.sh" -o /opt/stratum-tv-setup.sh 2>/dev/null || cp "$0" /opt/stratum-tv-setup.sh 2>/dev/null || true
echo "Logs: sudo journalctl -u stratum-tv -f      Update: sudo stratum update      Remove: sudo stratum remove"
