#!/bin/sh
# Stratum TV: turns a Raspberry Pi (Raspberry Pi OS Lite, 64-bit) into a TV player for Stratum.
# The TV shows Stratum's overview when idle and plays films sent with "Play on TV".
#
# On the Pi:
#   curl -fsSL https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/pi/setup-tv.sh | sudo sh
# It asks for your server's address and a setup code (Stratum -> Administration -> TV players -> Add TV).
#   sudo sh setup-tv.sh remove      takes it away again
#   sudo sh /opt/stratum-tv-setup.sh update   gets the newest Stratum TV program
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo sh setup-tv.sh"; exit 1; }
RAW=${STRATUM_RAW:-https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main}
USER_TV=stratumtv
DIR=/opt/stratum-tv

if [ "$1" = "update" ]; then
  curl -fsSL "$RAW/pi/stratum-tv.py" -o "$DIR/stratum-tv.py" && chmod 755 "$DIR/stratum-tv.py"
  curl -fsSL "$RAW/pi/setup-tv.sh" -o /opt/stratum-tv-setup.sh || true
  systemctl restart stratum-tv.service
  echo "Stratum TV updated and restarted."
  exit 0
fi

if [ "$1" = "remove" ]; then
  systemctl disable --now stratum-tv.service 2>/dev/null || true
  rm -f /etc/systemd/system/stratum-tv.service /etc/stratum-tv.json
  rm -rf "$DIR"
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
command -v chromium >/dev/null 2>&1 && BROWSER=chromium || BROWSER=chromium-browser

id "$USER_TV" >/dev/null 2>&1 || useradd -m -s /usr/sbin/nologin "$USER_TV"
for g in video render audio input; do getent group "$g" >/dev/null && usermod -aG "$g" "$USER_TV"; done

mkdir -p "$DIR"
if [ -f "$(dirname "$0")/stratum-tv.py" ]; then cp "$(dirname "$0")/stratum-tv.py" "$DIR/"
else curl -fsSL "$RAW/pi/stratum-tv.py" -o "$DIR/stratum-tv.py"; fi
chmod 755 "$DIR/stratum-tv.py"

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
Restart=always
RestartSec=3

[Install]
WantedBy=graphical.target
EOF
systemctl daemon-reload
systemctl set-default graphical.target >/dev/null
systemctl disable getty@tty1.service >/dev/null 2>&1 || true
systemctl enable --now stratum-tv.service

echo
echo "Stratum TV is running: the TV should show your Stratum overview in a few seconds."
echo "Play a film: open it in Stratum on your phone and press 'Play on TV'."
curl -fsSL "$RAW/pi/setup-tv.sh" -o /opt/stratum-tv-setup.sh 2>/dev/null || cp "$0" /opt/stratum-tv-setup.sh 2>/dev/null || true
echo "Logs: sudo journalctl -u stratum-tv -f      Remove: sudo sh /opt/stratum-tv-setup.sh remove"
