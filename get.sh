#!/bin/sh
# Stratum one-line installer. On the server, run:
#   wget -qO- https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/get.sh | sudo sh
# Running it again updates Stratum; your accounts, shares and files are kept.
set -e
REPO=${STRATUM_REPO:-OfficialTiltedDEV/stratum}
BRANCH=${STRATUM_BRANCH:-main}
[ "$(id -u)" -eq 0 ] || { echo "Please run with sudo:  wget -qO- https://raw.githubusercontent.com/$REPO/$BRANCH/get.sh | sudo sh"; exit 1; }
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
URL="https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz"
echo "==> Downloading Stratum from github.com/$REPO"
if command -v wget >/dev/null 2>&1; then wget -qO "$TMP/stratum.tar.gz" "$URL"
elif command -v curl >/dev/null 2>&1; then curl -fsSL -o "$TMP/stratum.tar.gz" "$URL"
else echo "Need wget or curl:  sudo apt install wget"; exit 1; fi
tar xzf "$TMP/stratum.tar.gz" -C "$TMP"
cd "$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)"
sh install.sh
