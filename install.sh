#!/bin/sh
# Installs Stratum as a system service.  Run with:  sudo sh install.sh
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo sh install.sh"; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required. Install it with your package manager first."; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info < (3, 8))' || { echo "Python 3.8 or newer is required."; exit 1; }
command -v systemctl >/dev/null || { echo "systemd not found. Run 'python3 stratum.py' directly instead."; exit 1; }

SRC=$(cd "$(dirname "$0")" && pwd)
STORAGE=${STRATUM_STORAGE:-/srv/stratum}

# ---- banner: big on a wide terminal, compact on a phone
ver_of() { sed -n 's/^VERSION = "\(.*\)"/\1/p' "$1" 2>/dev/null; }
NEW_VER=$(ver_of "$SRC/app/__init__.py")
OLD_VER=$(ver_of /opt/stratum/app/__init__.py)
COLS=$( { stty size </dev/tty; } 2>/dev/null | cut -d' ' -f2)
[ -n "$COLS" ] || COLS=${COLUMNS:-80}
if [ -t 1 ]; then B=$(printf '\033[1;38;5;75m'); D=$(printf '\033[38;5;245m'); G=$(printf '\033[1;38;5;78m'); R=$(printf '\033[0m'); else B=""; D=""; G=""; R=""; fi
banner() {
  echo
  if [ "$COLS" -ge 72 ]; then
    printf '%s\n' "$B" \
'   ███████╗████████╗██████╗  █████╗ ████████╗██╗   ██╗███╗   ███╗' \
'   ██╔════╝╚══██╔══╝██╔══██╗██╔══██╗╚══██╔══╝██║   ██║████╗ ████║' \
'   ███████╗   ██║   ██████╔╝███████║   ██║   ██║   ██║██╔████╔██║' \
'   ╚════██║   ██║   ██╔══██╗██╔══██║   ██║   ██║   ██║██║╚██╔╝██║' \
'   ███████║   ██║   ██║  ██║██║  ██║   ██║   ╚██████╔╝██║ ╚═╝ ██║' \
'   ╚══════╝   ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝   ╚═╝    ╚═════╝ ╚═╝     ╚═╝' "$R"
    printf '%s\n' "${D}   ─────────────── home server · NAS · media streaming ───────────────${R}"
  else
    printf '%s\n' "$B" \
'  ▄▀▀ ▀█▀ █▀▄ ▄▀▄ ▀█▀ █ █ █▄ ▄█' \
'  ▀▀█  █  █▀▄ █▀█  █  █ █ █ ▀ █' \
'  ▀▀   ▀  ▀ ▀ ▀ ▀  ▀   ▀▀  ▀   ▀' "$R"
    printf '%s\n' "${D}  home server · NAS · media${R}"
  fi
  echo
}
banner
if [ -n "$OLD_VER" ] && [ "$OLD_VER" != "$NEW_VER" ]; then
  echo "   Updating Stratum: v$OLD_VER  →  ${B}v$NEW_VER${R}"
elif [ -n "$OLD_VER" ]; then
  echo "   Reinstalling Stratum ${B}v$NEW_VER${R} (already the newest version)"
else
  echo "   Installing Stratum ${B}v$NEW_VER${R}"
fi
echo

APT_UPDATED=""
pkg_install() {
  if command -v apt-get >/dev/null; then
    [ -n "$APT_UPDATED" ] || { apt-get update -q && APT_UPDATED=1; }
    DEBIAN_FRONTEND=noninteractive apt-get install -y -q "$@"
  elif command -v dnf >/dev/null; then dnf install -y "$@"
  elif command -v pacman >/dev/null; then pacman -S --noconfirm --needed "$@"
  elif command -v zypper >/dev/null; then zypper --non-interactive install "$@"
  elif command -v apk >/dev/null; then apk add "$@"
  else return 1; fi
}

echo "==> Creating service account 'stratum'"
if ! id stratum >/dev/null 2>&1; then
  NOLOGIN=$(command -v nologin || echo /bin/false)
  useradd --system --home-dir /var/lib/stratum --shell "$NOLOGIN" stratum
fi

echo "==> Installing program to /opt/stratum"
rm -rf /opt/stratum.new
mkdir -p /opt/stratum.new
cp -r "$SRC/stratum.py" "$SRC/app" "$SRC/systemd" /opt/stratum.new/
for f in setup-network-share.sh setup-remote-access.sh setup-dlna.sh setup-nvidia.sh uninstall.sh stratum.service README.md; do
  if [ -f "$SRC/$f" ]; then cp "$SRC/$f" /opt/stratum.new/; fi
done
find /opt/stratum.new -name __pycache__ -prune -exec rm -rf {} +
rm -rf /opt/stratum && mv /opt/stratum.new /opt/stratum
chmod -R a+rX /opt/stratum

echo "==> Preparing storage in $STORAGE"
for d in Files Media Media/Movies Media/TV Media/Music Media/Photos; do
  [ -d "$STORAGE/$d" ] || { mkdir -p "$STORAGE/$d"; chown stratum:stratum "$STORAGE/$d"; }
done
chown stratum:stratum "$STORAGE"

install -d -o stratum -g stratum -m 0700 /var/lib/stratum
install -d -o stratum -g stratum -m 0700 /var/lib/stratum/actions
if [ ! -f /var/lib/stratum/config.json ]; then
  cat > /var/lib/stratum/config.json <<CFG
{
  "shares": [
    {"name": "Files", "path": "$STORAGE/Files", "readonly": false, "media": false, "allow": []},
    {"name": "Media", "path": "$STORAGE/Media", "readonly": false, "media": true, "allow": []}
  ],
  "services": []
}
CFG
  chown stratum:stratum /var/lib/stratum/config.json
  chmod 0600 /var/lib/stratum/config.json
fi

if [ ! -f /etc/stratum.env ]; then
  cat > /etc/stratum.env <<'ENV'
# Stratum settings. After editing:  sudo systemctl restart stratum
STRATUM_PORT=8088
#STRATUM_HOST=0.0.0.0
# How many videos can be converted at the same time (each uses a lot of CPU):
#STRATUM_MAX_TRANSCODES=3
ENV
fi

echo "==> Installing the 'stratum' command"
cat > /usr/local/bin/stratum <<'CMD'
#!/bin/sh
# Stratum server commands:
#   sudo stratum update            install the newest version (keeps accounts, shares, files)
#   sudo stratum remote-access     reach Stratum from anywhere with Tailscale
#   sudo stratum network-share     Windows/Mac network drive (Samba)
#   sudo stratum dlna              let smart TVs find your movies (DLNA)
#   sudo stratum nvidia            use an NVIDIA graphics card for video conversion
#   sudo stratum unblock [ADDRESS]  let a blocked address in again
#   sudo stratum adduser NAME [--admin] [--readonly] | passwd NAME | deluser NAME | users
if [ "$(id -u)" -ne 0 ]; then echo "Run with sudo:  sudo stratum $*"; exit 1; fi
case "$1" in
  update)
    if command -v wget >/dev/null 2>&1; then wget -qO /tmp/stratum-get.sh https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/get.sh
    else curl -fsSL -o /tmp/stratum-get.sh https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/get.sh; fi
    exec sh /tmp/stratum-get.sh ;;
  remote-access) exec sh /opt/stratum/setup-remote-access.sh ;;
  network-share) exec sh /opt/stratum/setup-network-share.sh ;;
  dlna) exec sh /opt/stratum/setup-dlna.sh ;;
  nvidia) exec sh /opt/stratum/setup-nvidia.sh ;;
esac
cd /
exec runuser -u stratum -- env STRATUM_DATA=/var/lib/stratum python3 /opt/stratum/stratum.py "$@"
CMD
chmod 0755 /usr/local/bin/stratum

if ! command -v ffmpeg >/dev/null; then
  echo
  echo "ffmpeg is not installed. It adds thumbnails and lets MKV/AVI/HEVC videos play in the browser."
  printf "Install ffmpeg now? [Y/n] "
  read -r ans </dev/tty || ans=n
  case "$ans" in
    n*|N*) echo "Skipped. You can install it later; then run: sudo systemctl restart stratum" ;;
    *) pkg_install ffmpeg || echo "Couldn't install ffmpeg automatically (on Fedora it's in RPM Fusion). Install it by hand later." ;;
  esac
fi

# Tools for the Disks page (partitioning and file systems).
command -v sfdisk >/dev/null 2>&1 || [ -x /usr/sbin/sfdisk ] || pkg_install fdisk || pkg_install util-linux || true
command -v mkfs.ext4 >/dev/null 2>&1 || [ -x /usr/sbin/mkfs.ext4 ] || pkg_install e2fsprogs || true

echo "==> Status light support (liquidctl, for coolers like the Corsair H80i GT)"
python3 -c "import liquidctl" 2>/dev/null || pkg_install liquidctl ||
  echo "Couldn't install liquidctl; the status light will be unavailable."

echo "==> Disk health monitoring (smartmontools)"
command -v smartctl >/dev/null 2>&1 || [ -x /usr/sbin/smartctl ] || pkg_install smartmontools ||
  echo "Couldn't install smartmontools; disk health will show as unavailable."

echo "==> Firewall tool for blocking addresses (nftables; only Stratum's own block list is added)"
command -v nft >/dev/null 2>&1 || [ -x /usr/sbin/nft ] || pkg_install nftables ||
  echo "Couldn't install nftables; blocked addresses are then only refused by Stratum itself."

# Hardware video encoding: Intel Quick Sync through VA-API.
if grep -q GenuineIntel /proc/cpuinfo 2>/dev/null; then
  echo "==> Intel graphics drivers for hardware video encoding (Quick Sync)"
  if command -v apt-get >/dev/null; then
    pkg_install intel-media-va-driver i965-va-driver ||
      echo "Couldn't install the Intel video drivers; Stratum will encode on the CPU instead."
  elif command -v pacman >/dev/null; then pkg_install intel-media-driver libva-intel-driver || true
  elif command -v zypper >/dev/null; then pkg_install intel-media-driver libva-intel-driver || true
  else echo "Install your distribution's Intel VA-API driver (intel-media-driver) for hardware encoding."
  fi
fi
for g in render video; do
  getent group "$g" >/dev/null && usermod -aG "$g" stratum
done

# Automatic security updates.
if command -v apt-get >/dev/null; then
  echo "==> Automatic security updates (unattended-upgrades)"
  pkg_install unattended-upgrades || echo "Couldn't install unattended-upgrades."
  if command -v unattended-upgrade >/dev/null; then
    cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
    echo "Security updates will now install automatically every day."
  fi
else
  echo "Automatic updates: set them up with your distribution's tool (e.g. dnf-automatic on Fedora)."
fi

install -m 0644 /opt/stratum/stratum.service /etc/systemd/system/stratum.service
for u in stratum-collect.service stratum-collect.timer stratum-actions.path stratum-actions.service stratum-watch.service stratum-fans.service stratum-lights.service; do
  install -m 0644 "/opt/stratum/systemd/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl enable stratum >/dev/null 2>&1
systemctl enable --now stratum-collect.timer stratum-actions.path stratum-watch.service stratum-fans.service stratum-lights.service >/dev/null 2>&1
systemctl restart stratum-fans.service >/dev/null 2>&1 || true
systemctl restart stratum-lights.service >/dev/null 2>&1 || true
systemctl restart stratum-watch.service >/dev/null 2>&1 || true
systemctl restart stratum
# The Downloads tab (2.14.0) was removed again: if it was set up, take Transmission away too (files are kept)
if [ -f /etc/systemd/system/transmission-daemon.service.d/stratum.conf ]; then
  echo "Removing the Downloads feature (Transmission); downloaded files are kept"
  systemctl disable --now transmission-daemon >/dev/null 2>&1 || true
  rm -rf /etc/systemd/system/transmission-daemon.service.d/stratum.conf /var/lib/stratum/transmission \
         /var/lib/stratum/transmission-rpc.json /var/lib/stratum/downloads-state.json
  systemctl daemon-reload
  command -v apt-get >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get remove -y -q transmission-daemon >/dev/null 2>&1 || true
fi
# check the disks now, so a fix to disk health shows right away instead of within 30 minutes
systemctl start --no-block stratum-collect.service >/dev/null 2>&1 || true
systemctl start --no-block stratum-collect.service

if [ -z "$(stratum users 2>/dev/null)" ]; then
  echo
  echo "==> Create the first admin account"
  printf "Username: "
  read -r NAME </dev/tty
  stratum adduser "$NAME" --admin </dev/tty
fi

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
PORT=$(grep -E '^STRATUM_PORT=' /etc/stratum.env | cut -d= -f2)
echo
echo "${G}✓ Stratum v$NEW_VER is up and running${R}"
echo
echo "Stratum is running:  http://${IP:-this-server}:${PORT:-8088}"
echo "Storage:              $STORAGE  (Files and Media shares)"
echo "Manage accounts:      sudo stratum adduser NAME [--admin] | passwd NAME | deluser NAME | users"
printf '%s\n' 'Update later:         sudo stratum update'
printf '%s\n' 'Use it from anywhere: sudo stratum remote-access'
printf '%s\n' 'Network drive:        sudo stratum network-share   (then \\SERVER-IP\Media from Windows)'
printf '%s\n' 'Smart TVs:            sudo stratum dlna'
