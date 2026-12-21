#!/bin/sh
# Reach Stratum from anywhere (another network, mobile data, on holiday) with Tailscale:
# a free private network between your own devices. Nothing is opened on your router, and
# Stratum stays invisible to the rest of the internet.
#
# Run on the server:   sudo stratum remote-access
#                 or:   sudo sh /opt/stratum/setup-remote-access.sh
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo stratum remote-access"; exit 1; }

PORT=$(grep -E '^STRATUM_PORT=' /etc/stratum.env 2>/dev/null | cut -d= -f2)
PORT=${PORT:-8088}
CONFIG=/var/lib/stratum/config.json

if ! command -v tailscale >/dev/null 2>&1; then
  echo "==> Installing Tailscale (official installer from tailscale.com)"
  if ! command -v curl >/dev/null 2>&1; then
    if command -v apt-get >/dev/null; then apt-get update -q && apt-get install -y curl
    elif command -v dnf >/dev/null; then dnf install -y curl
    elif command -v pacman >/dev/null; then pacman -S --noconfirm --needed curl
    elif command -v zypper >/dev/null; then zypper --non-interactive install curl
    fi
  fi
  curl -fsSL https://tailscale.com/install.sh | sh
fi
systemctl enable --now tailscaled >/dev/null 2>&1 || true

if ! tailscale ip -4 >/dev/null 2>&1; then
  echo
  echo "==> Sign this server in to Tailscale"
  echo "A link appears below. Open it on your phone or PC and sign in"
  echo "(with Google, Microsoft, Apple, GitHub or email). Free for personal use."
  echo
  tailscale up
fi

TSIP=$(tailscale ip -4 | head -1)
NAME=$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || true)
SHORT=$(hostname)

HTTPS=""
echo
printf "Also give Stratum a secure https:// address inside Tailscale? (recommended) [Y/n] "
read -r ans </dev/tty || ans=n
case "$ans" in
  n*|N*) ;;
  *)
    echo
    echo "If HTTPS isn't switched on for your Tailscale account yet, Tailscale prints a link below"
    echo "and waits. Open the link on your phone or PC, enable HTTPS, and this continues by itself."
    echo "(Or press Ctrl+C to skip; everything else is already set up.)"
    echo
    if timeout 600 tailscale serve --bg "$PORT"; then
      HTTPS="https://$NAME"
    else
      echo
      echo "Skipped the https address. To add it later:"
      echo "  1. Open https://login.tailscale.com/admin/dns"
      echo "  2. Turn on MagicDNS (if it is off) and, under HTTPS Certificates, click Enable HTTPS"
      echo "  3. Run:  sudo tailscale serve --bg $PORT"
    fi
    ;;
esac

# Show Tailscale's status on the Stratum dashboard.
if [ -f "$CONFIG" ]; then
  python3 - "$CONFIG" <<'PY' || true
import json, os, sys
path = sys.argv[1]
cfg = json.load(open(path))
if "tailscaled" not in cfg.setdefault("services", []):
    cfg["services"].append("tailscaled")
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(cfg, f, indent=2)
    st = os.stat(path)
    os.chown(tmp, st.st_uid, st.st_gid)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)
PY
fi

echo
echo "Done. To use Stratum away from home:"
echo "  1. Install the Tailscale app on your phone / laptop / tablet (App Store, Google Play,"
echo "     or tailscale.com/download) and sign in with the SAME account."
echo "  2. Keep Tailscale switched on, then open:"
[ -n "$HTTPS" ] && echo "       $HTTPS                (secure, recommended)"
echo "       http://$SHORT:$PORT"
echo "       http://$TSIP:$PORT"
echo
printf 'Network drive from anywhere (if you ran network-share):  \\\\%s\\Media\n' "$TSIP"
echo "Terminal over SSH from anywhere:  ssh YOURNAME@$TSIP"
