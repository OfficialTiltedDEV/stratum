#!/bin/sh
# Removes the Stratum program and service. Your files, settings and accounts are kept.
set -e
[ "$(id -u)" -eq 0 ] || { echo "Please run as root:  sudo sh uninstall.sh"; exit 1; }
systemctl disable --now stratum stratum-collect.timer stratum-actions.path stratum-watch.service stratum-fans.service stratum-lights.service 2>/dev/null || true
rm -f /etc/systemd/system/stratum.service /etc/systemd/system/stratum-collect.service \
      /etc/systemd/system/stratum-collect.timer /etc/systemd/system/stratum-actions.path \
      /etc/systemd/system/stratum-actions.service /etc/systemd/system/stratum-watch.service \
      /etc/systemd/system/stratum-fans.service /etc/systemd/system/stratum-lights.service /usr/local/bin/stratum
nft delete table inet stratum 2>/dev/null || true
rm -rf /opt/stratum
systemctl daemon-reload
echo "Stratum removed."
echo "Kept: your files in /srv/stratum, settings and accounts in /var/lib/stratum, and /etc/stratum.env."
if command -v docker >/dev/null 2>&1 && [ -n "$(docker ps -aq --filter label=stratum.app 2>/dev/null)" ]; then
  echo "Apps from the app store keep running. Remove them with:  docker rm -f \$(docker ps -aq --filter label=stratum.app)"
  echo "Their data is in /var/lib/stratum-apps."
fi
echo "Delete those by hand if you no longer need them."
