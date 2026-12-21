#!/bin/sh
# Installs NVIDIA's driver so Stratum can convert video on an NVIDIA graphics card (NVENC/NVDEC):
# 4K and HEVC/10-bit films are then decoded and encoded on the card instead of the processor.
#
# Run on the server:   sudo stratum nvidia        (then restart the server)
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo stratum nvidia"; exit 1; }

if ! lspci 2>/dev/null | grep -qi 'nvidia'; then
  echo "No NVIDIA graphics card found (lspci). Nothing to do."; exit 1
fi
CARD=$(lspci | grep -i 'vga\|3d' | grep -i nvidia | head -1 | sed 's/.*: //')
echo "Found: $CARD"

# Secure Boot only loads signed drivers; NVIDIA's is built on this machine, so it would be refused.
SB=$(od -An -t u1 /sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c 2>/dev/null | awk '{print $NF}')
if [ "$SB" = "1" ]; then
  echo
  echo "Secure Boot is turned on. NVIDIA's driver wouldn't be allowed to load."
  echo "Turn Secure Boot off in the BIOS (Boot -> Secure Boot -> Disabled), then run this again."
  exit 1
fi

if [ -f /etc/os-release ] && grep -qi '^ID=ubuntu' /etc/os-release; then
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q ubuntu-drivers-common
  ubuntu-drivers install
elif [ -f /etc/debian_version ]; then
  echo "==> Turning on Debian's contrib and non-free sections (where NVIDIA's driver lives)"
  changed=""
  if [ -f /etc/apt/sources.list.d/debian.sources ]; then
    cp -n /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list.d/debian.sources.stratum-backup
    for c in contrib non-free non-free-firmware; do
      sed -i -E "/^Components:/{/ $c( |\$)/!s/\$/ $c/}" /etc/apt/sources.list.d/debian.sources
    done
    changed=1
  fi
  if [ -f /etc/apt/sources.list ] && grep -q '^deb .*debian' /etc/apt/sources.list; then
    cp -n /etc/apt/sources.list /etc/apt/sources.list.stratum-backup
    for c in contrib non-free non-free-firmware; do
      sed -i -E "/^deb(-src)? .*debian/{/ $c( |\$)/!s/\$/ $c/}" /etc/apt/sources.list
    done
    changed=1
  fi
  [ -n "$changed" ] && echo "   (a backup of the old list was saved next to it, ending in .stratum-backup)"
  apt-get update -q
  echo "==> Installing NVIDIA's driver (this takes a few minutes: it is built for your kernel)"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q "linux-headers-$(uname -r)" linux-headers-amd64 \
    nvidia-kernel-dkms nvidia-driver firmware-misc-nonfree libnvidia-encode1 libcuda1
else
  echo "This script knows Debian and Ubuntu. On other systems, install NVIDIA's driver with your"
  echo "distribution's tools, then restart the server: Stratum finds the card by itself."
  exit 1
fi

echo
echo "Done. The driver starts after a restart; Stratum then uses the card for video by itself"
echo "(Overview shows: hardware video ... NVIDIA graphics card)."
printf "Restart the server now? [Y/n] "
read -r answer || answer=n
case "$answer" in
  n*|N*) echo "Restart later with:  sudo reboot" ;;
  *) echo "Restarting..."; systemctl reboot ;;
esac
