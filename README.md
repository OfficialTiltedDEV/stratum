# Stratum

**Home server control plane for Linux: live monitoring, NAS file sharing and media streaming in one
self-hosted web app.** Plain Python 3, no dependencies; ffmpeg optional.

![Stratum overview](docs/screenshots/1-overview.png)

## Quick install

On a Debian, Ubuntu, Fedora, Arch or openSUSE server (systemd), run:

    wget -qO- https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/get.sh | sudo sh

Then open `http://SERVER-IP:8088`. Run the same command again later to update: your accounts, shares
and files are kept.

## Features

- **Overview**: live CPU (per core), memory, network graphs, disks and shares, software RAID
  health, temperatures, top processes, and the status of chosen system services.
- **File manager (NAS)**: browse shares; upload files or whole folders (button or drag-and-drop, with
  progress); create folders; rename; delete; download files or folders as zip; search. Downloads
  can resume, and media can seek.
- **Videos**: library with thumbnails, "continue watching", picking up where you left off, and
  subtitles (`.srt`/`.vtt` next to the video, e.g. `Movie.en.srt`). MP4/WebM play directly;
  MKV, AVI, HEVC and similar are converted live by ffmpeg.
- **Music**: albums by folder with cover art (`cover.jpg`/`folder.jpg`), a player bar that keeps
  playing while you browse, a queue, shuffle and repeat, and media keys on phones.
- **Photos**: albums by folder, thumbnails, and a full-screen viewer (arrow keys to move, Esc to close).
- **Accounts**: users with hashed passwords, admins, read-only users, and per-share access lists.

Needs only **Python 3.8+**, which almost every distribution has. **ffmpeg** is optional but
recommended (thumbnails and live conversion). Works on Debian, Ubuntu, Fedora, Arch, openSUSE,
Raspberry Pi OS and others that use systemd.

## Install from a downloaded copy

    sudo sh install.sh

The installer:
1. creates a locked-down system account `stratum` that the server runs as,
2. installs the program to `/opt/stratum` and creates `/srv/stratum/Files` and `/srv/stratum/Media`
   (with Movies, TV, Music and Photos folders),
3. offers to install ffmpeg with your package manager,
4. starts the service at boot, and asks you to create the first admin account.

Then open `http://<server-ip>:8088`.

To use a different storage location (for example a big data disk), run:
`sudo STRATUM_STORAGE=/mnt/data sh install.sh`

### Managing accounts from the terminal

    sudo stratum adduser alice            # normal user
    sudo stratum adduser bob --admin      # administrator
    sudo stratum adduser kids --readonly  # can view and stream, can't change files
    sudo stratum passwd alice
    sudo stratum deluser alice
    sudo stratum users

Admins can do all of this in the web page too (Administration).

### Sharing your existing folders

In **Administration → Shares**, add a share with the folder's path, for example `/home/alice/Videos`,
and tick **media** if it should appear in Videos/Music/Photos. The `stratum` account must be able to
read that folder (and write to it, if you want uploads):

    sudo setfacl -R -m u:stratum:rwX /home/alice/Videos
    sudo setfacl -R -d -m u:stratum:rwX /home/alice/Videos   # also for new files

(If `setfacl` is missing, install the `acl` package.) For read-only access, use `rX` in place of
`rwX`. Your home folder itself also needs `sudo setfacl -m u:stratum:x /home/alice`.

### Settings

`/etc/stratum.env` holds the port, the listen address, and the number of simultaneous video
conversions. After a change: `sudo systemctl restart stratum`. Logs: `journalctl -u stratum -f`.

Accounts and settings are kept in `/var/lib/stratum`. To uninstall: `sudo sh /opt/stratum/uninstall.sh`
(your files and accounts are kept).

## Try it without installing

    python3 stratum.py adduser admin --admin
    python3 stratum.py

This keeps its data in `./data`, with shares in `./data/shares`.

## Media library tips

    Media/
      Movies/  The Film (2020).mp4   The Film (2020).en.srt
      Music/   Artist/Album/01 Song.flac   Artist/Album/cover.jpg
      Photos/  2024 Holiday/IMG_0001.jpg

New files show up within 15 minutes, or immediately after uploading through the web page or after
**Administration → Rescan media library**.

**Converting video uses a lot of CPU.** MP4 files with H.264 video play directly at almost no cost.
Other formats are converted live: if the video is already H.264, only the container changes (cheap);
otherwise it is fully re-encoded, which on a weak CPU may not keep up for 1080p or 4K. In that case
convert your library to MP4/H.264 once, or download the file and play it locally.

## Firewall

- ufw (Ubuntu/Debian): `sudo ufw allow 8088/tcp`
- firewalld (Fedora/openSUSE): `sudo firewall-cmd --add-port=8088/tcp --permanent && sudo firewall-cmd --reload`

## Uploading movies from other PCs

**From a browser (no setup):** on any PC on your network, open `http://SERVER-IP:8088`, sign in,
and either
- go to **Videos → Upload videos**, pick the folder (Movies, TV…), and choose files, or
- go to **File manager**, open a folder, and click **Upload** or drag files onto the list.

Files are sent in 32 MB pieces. If the Wi-Fi drops or the PC goes to sleep, the upload keeps
retrying and continues where it stopped. If you close the page, upload the same file to the same
folder again and it resumes from where it got to. Unfinished uploads are deleted after 3 days.
Keep the page open until the transfer panel says **done**.

**As a network drive (drag and drop in Explorer/Finder):**

    sudo sh /opt/stratum/setup-network-share.sh

This installs Samba, shares the same folders as Stratum, and asks for a username and password for
the network drive. Then, from another PC:

- **Windows:** type `\\SERVER-IP\Media` in File Explorer's address bar, or right-click
  **This PC → Map network drive** for a permanent drive letter.
- **macOS:** Finder → **Go → Connect to Server** → `smb://SERVER-IP/Media`
- **Linux:** in the file manager, open `smb://SERVER-IP/Media`

Copy movies into `Movies`, and they appear in Videos within 15 minutes, or at once after
**Administration → Rescan media library**. Run the script again to add more network-drive users,
or after you add or change shares in Stratum. Shares with an "allowed users" list in Stratum only
let those same names in over the network too.

## Security

- Passwords are stored as salted PBKDF2-SHA256 hashes. Sign-ins are rate-limited (5 failures per
  5 minutes per address). Sessions use HttpOnly, SameSite=Strict cookies.
- Every path is checked to stay inside its share, including through symlinks. Uploaded HTML/SVG
  files are served sandboxed so they can't run scripts in the app.
- The service runs as an unprivileged account with systemd hardening.
- **Use it on your home network only.** It speaks plain HTTP, so don't forward the port to the
  internet. For access from outside, use a VPN such as Tailscale or WireGuard, or put it behind a
  reverse proxy with HTTPS (Caddy is the easiest).

## API

Everything the web page does is a JSON API under `/api/` (for example `GET /api/stats`), using the
same sign-in cookie.

## Screenshots

| | |
|---|---|
| ![Videos](docs/screenshots/3-videos.png) | ![Player](docs/screenshots/4-player.png) |
| ![Music](docs/screenshots/5-music.png) | ![Files](docs/screenshots/11-files-hint.png) |
| ![Admin](docs/screenshots/8-admin.png) | ![Upload resume](docs/screenshots/10-upload-retry.png) |
