# Stratum

**Home server control plane for Linux: live monitoring, NAS file sharing and media streaming in one
self-hosted web app.** Plain Python 3, no dependencies; ffmpeg optional.

![The Overview page](docs/screenshots/overview.jpg)

## Apps, Security and Cleaner

- **Apps**: install Jellyfin, Navidrome, Nextcloud, Home Assistant, AdGuard Home, a Minecraft server and more with
  one click. Each runs in its own Docker container (Docker is installed with the first app). Media shares are given to
  apps read-only. App data is in `/var/lib/stratum-apps`. The web app has no access to Docker: it can only ask the root
  helper for an app from the fixed list in `app/apps.py`.
- **Security**: who is signed in (and sign them out), sign-in history, SSH attempts, open ports, and simple checks.
  10 wrong passwords in an hour block an address (1 hour at home, 24 hours from outside). Blocks also go into the
  firewall (nftables, a table of its own). Locked out? `sudo stratum unblock`.
- **Cleaner**: duplicates (compared byte for byte before anything is deleted; one copy always stays), films in two
  versions, biggest files, leftovers, and what fills each share. *Clean up the system* clears apt's downloads and old logs.

## Quick install

On a Debian, Ubuntu, Fedora, Arch or openSUSE server (systemd), run:

    wget -qO- https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/get.sh | sudo sh

Then open `http://SERVER-IP:8088`.

## Updating

    sudo stratum update

This downloads and installs the newest version. Your accounts, shares, settings and files are kept.

If your server was installed before the `update` command existed, run this once instead:

    wget -O get.sh https://raw.githubusercontent.com/OfficialTiltedDEV/stratum/main/get.sh
    sudo sh get.sh

(The `-O get.sh` makes `wget` replace the old installer instead of saving `get.sh.1` next to it.)

## Server commands

| Command | What it does |
|---|---|
| `sudo stratum update` | Install the newest version |
| `sudo stratum remote-access` | Reach Stratum from anywhere with Tailscale |
| `sudo stratum network-share` | Windows/Mac network drive (Samba) |
| `sudo stratum dlna` | Let smart TVs find your movies, music and photos (DLNA) |
| `sudo stratum adduser NAME [--admin] [--readonly]` | Create a Stratum account |
| `sudo stratum passwd NAME` / `deluser NAME` / `users` | Manage accounts |

## Features

- **Overview**: live CPU (per core), memory, network graphs, disks and shares, software RAID
  health, temperatures, top processes, and the status of chosen system services.
- **Files (NAS)**: browse shares; upload files or whole folders (button or drag-and-drop, with
  progress); create folders; rename; delete; download files or folders as zip; search. Downloads
  can resume, and media can seek.
- **Videos**: a wall of posters, "Continue watching", a page for every film, picking up where you left off, and
  subtitles (`.srt`/`.vtt` next to the video, e.g. `Movie.en.srt`). MP4/WebM play directly;
  MKV, AVI, HEVC and similar are converted live by ffmpeg.
- **Music**: albums by folder with cover art (`cover.jpg`/`folder.jpg`), a player bar that keeps
  playing while you browse, a queue, shuffle and repeat, and media keys on phones.
- **Photos**: albums by folder, and a full-screen viewer (arrow keys and Esc, or swipe and pinch on a phone).
- **Accounts**: users with hashed passwords, admins, read-only users, and per-share access lists.
- **Tablet display** (`/panel`): an always-on full-screen stats screen for a tablet next to the
  server. Pair it once with a code; it can only show stats.
- **Status light**: the CPU cooler's LED shows how the server is doing: green breathing when all is
  well, solid yellow on a warning, fast flashing red when something is critical (dims or turns off during
  movie night). Works with Asetek-made coolers through liquidctl: Corsair Hydro H80i GT, H100i GTX,
  H110i GTX, H80i v2, H100i v2, H115i, EVGA CLC and others. Settings and a test on the Fans page.
- **Looks**: Graphite (standard), Datacenter, TTY, NOC Wall, Synthwave, Blueprint, Frost, Bevel and Silver.
  An admin picks one on the Account page and every device switches at once (computers,
  phones, the tablet, the TV, even the sign-in page). A device can keep its own instead (*Only on this
  device*, or the tablet's settings). Fonts are bundled, so everything works without internet.
- **Click sounds**: a press, another page, a window, a switch and an error each have their own short sound. Six styles
  or off, on the website, the tablet and the TV. See [Click sounds](#click-sounds).
- **Made for every screen**: computer, phone, tablet and TV, with a mouse, a finger, a remote or only the keyboard.
  If you turned on *less motion* on your device, Stratum holds still too.
- **Terminal**: a real terminal in the browser for admins, on the website and on the tablet.
  Paste with Ctrl+V (Ctrl+Shift+C copies), or with the **Paste** button on phones and tablets: it
  opens a box to paste into, then **Insert** or **Insert & run**.
- **Disk health & alerts**: SMART status, wear and temperature for every disk, and alerts (failing
  disk, disk almost full, CPU overheating, stopped service, degraded RAID, restart needed) on the
  Overview, the tablet, and as push notifications on your phone. Admins can dismiss an alert with its **×**: it stays
  hidden (and stops phone reminders) until it changes, gets worse or clears, and can be shown again.
- **Graphics card**: temperature, power, load, video engine use, memory and fan of NVIDIA cards
  (after `sudo stratum nvidia`), on the Overview and the tablet; its power is added to the electricity
  cost (estimated from the load on cards that don't measure it); alerts when it runs hot.
- **Hardware video encoding**: uses an NVIDIA graphics card (decoding and encoding on the card, so
  4K HEVC/10-bit films are easy) or Intel Quick Sync (VA-API) for live conversion, and falls back to
  the CPU automatically. For NVIDIA, install the driver once with `sudo stratum nvidia`.
- **Automatic security updates**: turned on by the installer on Debian/Ubuntu, with status and
  buttons to install updates or restart under Settings.
- **Electricity cost meter**: measured CPU power plus an allowance for the rest of the PC, priced with
  live hourly spot prices (Norway NO1–NO5, Sweden SE1–SE4) or a fixed price, with cost today, this
  month, a month estimate and the cheapest hours ahead.
- **Now playing & movie night**: see what's playing, on which device, on the Overview and tablet. Movie
  night postpones library scans and new thumbnails and holds non-critical phone alerts.
- **Status light & spoken alerts**: at night the tablet can become a soft green, yellow or red light, and
  read new alerts out loud.
- **New device alert**: a push notification when an unknown device joins your network.
- **Smart-TV streaming (DLNA)**: one command lets LG, Samsung and other TVs find and play your movies.
- **Disks page**: set up new drives, attach drives that already have files, and detach drives
  safely, all from the browser.
- **Movie posters & information**: title, year, poster, description and rating from TMDB (free key)
  or Wikipedia (no key), read from file names like `Batman.Begins.2005.1080p.mkv`.
- **Fans**: live fan speeds and temperatures, an alert if a fan stops, and optional fan control
  (fixed speed or temperature curve) with safety limits.
- **Now playing everywhere**: playback through VLC on the network drive or the TV's media player is
  noticed too, and the tablet can switch to a full-screen poster view while something plays (off by default).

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

Admins can do all of this in the web page too (**Settings → People**).

### Sharing your existing folders

In **Settings → Shared folders**, add a folder with its path, for example `/home/alice/Videos`,
and turn on **Films, music or photos** if it should appear in Videos, Music and Photos. The `stratum` account must be able to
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
pressing **Look now** under **Settings → Films and posters**.

**Phones and tablets:** the player checks what each browser can really play. iPhones and iPads get converted
videos as **HLS** (short pieces, the format Apple devices use); other browsers get one continuous stream.
If a method fails, the next one is tried automatically, and if nothing works you see the server's reason.

**Converting video uses a lot of CPU.** MP4 files with H.264 video play directly at almost no cost.
Other formats are converted live: if the video is already H.264, only the container changes (cheap);
otherwise it is fully re-encoded, which on a weak CPU may not keep up for 1080p or 4K. In that case
convert your library to MP4/H.264 once, or download the file and play it locally.

## Firewall

- ufw (Ubuntu/Debian): `sudo ufw allow 8088/tcp`
- firewalld (Fedora/openSUSE): `sudo firewall-cmd --add-port=8088/tcp --permanent && sudo firewall-cmd --reload`

## Uploading movies from other PCs

**From a browser (no setup):** on any PC on your network, open `http://SERVER-IP:8088`, sign in, and
- open **Files**, open a folder (Movies, TV…), and press **Upload** or drag files onto the page.

Files are sent in 32 MB pieces. If the Wi-Fi drops or the PC goes to sleep, the upload keeps
retrying and continues where it stopped. If you close the page, upload the same file to the same
folder again and it resumes from where it got to. Unfinished uploads are deleted after 3 days.
Keep the page open until the box in the corner says **Uploaded**.

**As a network drive (drag and drop in Explorer/Finder):**

    sudo sh /opt/stratum/setup-network-share.sh

This installs Samba, shares the same folders as Stratum, and asks for a username and password for
the network drive. Then, from another PC:

- **Windows:** type `\\SERVER-IP\Media` in File Explorer's address bar, or right-click
  **This PC → Map network drive** for a permanent drive letter.
- **macOS:** Finder → **Go → Connect to Server** → `smb://SERVER-IP/Media`
- **Linux:** in the file manager, open `smb://SERVER-IP/Media`

Copy movies into `Movies`, and they appear in Videos within 15 minutes, or at once after
pressing **Look now** under **Settings → Films and posters**. Run the script again to add more network-drive users,
or after you add or change shares in Stratum. Shares with an "allowed users" list in Stratum only
let those same names in over the network too.

## Disk health, alerts and phone notifications

Every 30 minutes a small helper (running as root, separate from Stratum) reads each disk's SMART data
and the update status. Problems show at the top of **Overview**, in the top bar and on the tablet.

To get them on your phone:
1. Install the free **ntfy** app (Google Play, App Store or F-Droid).
2. In Stratum, open **Settings → Notifications** and turn on *Send alerts to your phone*. Stratum makes
   a random topic name.
3. In the ntfy app, tap **+** and type that exact topic name. Then press **Send a test**.

You get one notification when a problem starts, a reminder each day it continues, and a "Resolved"
message when it clears. The topic name works like a password: anyone who knows it can read the
alerts, so keep the long random name. You can also use your own ntfy server.

Stratum can't tell you that the whole server is off (it would be off too); for that, use an
uptime service such as healthchecks.io or Uptime Kuma on another device.

## Hardware video encoding (Quick Sync)

On Intel PCs the installer adds the VA-API drivers (`intel-media-va-driver`, `i965-va-driver`) and lets
Stratum use the graphics chip. **Settings → Films and posters** shows whether hardware encoding is
active and, if not, why. Files the chip can't handle are converted on the CPU automatically.
Set `STRATUM_HWACCEL=0` in `/etc/stratum.env` to always use the CPU.

## Automatic security updates

On Debian/Ubuntu the installer turns on `unattended-upgrades`, which installs security updates every
day. **Settings → Updates and restart** shows waiting updates and whether a restart is needed, and has
buttons to check now, install and restart.
Stratum never restarts the server by itself.

## Adding drives (Disks page)

1. Shut down (`sudo poweroff`), fit the drive (SATA data + power cable), and start the server.
2. In Stratum open **Disks** (admins). It lists every drive:
   - **System disk**: Debian runs from it. Stratum never changes it.
   - **New or empty** → **Set up**: formats it as one ext4 partition, attaches it at every
     start-up, and shares it (turn on *Films, music and photos* to create Movies, TV, Music and
     Photos folders and show it in the media library).
   - **Has files** → **Use it and keep the files** (nothing is erased; ext4, NTFS, exFAT, FAT, XFS, Btrfs) or
     **Erase**.
   - **In use by Stratum** → **Take it out** before unplugging it.
3. Erasing asks for your Stratum password and for the disk's name (e.g. `sdb`) typed out. The root
   helper checks again just before it acts that it is still the same physical disk (serial number and
   size) and that it isn't the system disk or in use; if anything changed, nothing happens.

New disks are mounted under `/srv/stratum/disks/NAME` with `nofail`, so the server still starts if a drive
is missing. The Windows network drive and the TV media server are updated automatically. Every disk
operation is logged in `/var/lib/stratum/storage.log`.

**"No permission" when deleting or renaming?** Files that were already on an attached disk, or that were
copied in with `sudo`, belong to another user, and Stratum runs as its own restricted user. Open
**Disks**, press **…** and choose **Fix permissions**: everything in your shares is handed to Stratum. Only folders inside
`/srv/stratum` are changed (never system files), and links are not followed.

## Stratum TV (Raspberry Pi on the TV)

A Raspberry Pi (a Pi 5 with 2 GB is plenty) connected to a TV with HDMI becomes a Stratum player:

- **Films**: a large picture from the film you're on, with its title, rating and story, and rows of pictures and posters
  below (Continue watching, Recently added, Movies, and a row for each folder). A film's own page has **Resume**, **Start
  over** and when it ends if you start now. Use the **TV remote** (HDMI-CEC: arrows, OK, back) or a keyboard.
- **Tabs** (press ↑ at the top, then ←/→): **Films**, an **Overview** that fills the TV (processor with every
  thread, memory, network, graphics cards, power and today's prices, storage, disk health, services, fans, devices,
  alerts; press OK on a tile for more) and **Files**: look through every shared folder, play videos and music on the
  TV, and see photos full screen (←/→ for the next one). Nothing can be changed or deleted from the TV.
- **Film menu** in Stratum's style (and the shared theme's colours): press OK, ↑ or ↓ during a film.
  *Subtitles* (language, size, height, timing; `.srt` files next to the film too), *Sound* (language, volume,
  night mode, timing), *More* (speed, fill the screen, chapters), *Next episode* and *Stop*. Language and size
  are remembered. ←/→ skip 30 s (further when pressed quickly), Back twice stops. Series continue with the
  next episode by themselves; Back on the "Next episode" card prevents it.
- **Click sounds** for the arrows, OK and Back, through the TV's speakers. Choose them on the server: **Settings →
  TVs and tablets → Sounds…** They stop during films.
- **Intro**: a short animation at start-up and when the TV is switched on (HDMI-CEC); any button skips it.
- **Screen saver** after 4 minutes: a large clock and how the server is doing (no film posters). It moves now and then,
  so nothing burns into the TV.
- **Play on the TV from your phone**: open a film in Stratum on your phone and press **Play on** and the TV's name. The Pi plays the original file
  full-screen with mpv (MKV, HEVC, 4K, surround; nothing is converted) and continues where you left off.
  Your phone shows a remote (pause, ±30 s, volume, stop); the TV's own remote works too if the TV
  supports HDMI-CEC (play/pause, ←/→ = ±30 s, ↑/↓ = ±5 min, stop/back).
- Progress syncs back to Stratum, and it appears in **Now playing**. Afterwards the TV shows the overview again.

Set up: install **Raspberry Pi OS Lite (64-bit)** on the Pi (Raspberry Pi Imager; turn on SSH and Wi-Fi or use
a cable). In Stratum: **Settings → TVs and tablets → Add a TV**; it shows a one-line command with a setup
code. Run it on the Pi; the TV shows your films when it's done. Update the Pi later with
`sudo stratum update`. Remove it from the Pi with
`sudo stratum remove`, and from Stratum on the same settings page.

How it stays safe: the setup code works once, for 15 minutes (and guessing is blocked); the Pi gets its own
token that can only read the overview, receive "play" commands and report what it plays. Each film is
sent through a one-time address that only works for that file, for a few hours.

## Watching on your TV

**LG, Samsung, Sony, Philips and most other smart TVs:** run

    sudo stratum dlna

This installs MiniDLNA (ReadyMedia), the standard home-media server, and points it at your media
shares. The TV then finds **"Stratum (your-server)"** by itself:

- **LG (webOS):** press **Home** on the remote → open **Media Player** (or check the input/devices
  list) → **Stratum** → Movies.
- **Samsung:** **Source** → **Stratum**.
- **Others:** look for *Media Player*, *Media Server* or *DLNA*; or use **VLC** → *Local network*.

Movies play directly at full quality (MKV included) with no app or login on the TV. New files show up
by themselves. Run `sudo stratum dlna` again after adding or changing media shares.
DLNA has no password: anything on your home network can browse your media this way.

**Android TV / Google TV / Apple TV:** install **VLC** (or Kodi / Infuse) and open the network share
`192.168.x.x` → **Media** with your network-drive login (`sudo stratum network-share`).

**Any TV with a web browser:** open `http://SERVER-IP:8088` and use Stratum's own player.

## Movie posters and information

Stratum reads the title and year from each file name (`Batman.Begins.2005.REPACK.1080p.mkv` →
*Batman Begins (2005)*, `Breaking.Bad.S02E05.mkv` → *Breaking Bad*, `Inception (2010)/movie.mkv` → *Inception*)
and fetches the poster, description and rating in the background.

- **Without any setup** it uses Wikipedia (English).
- **Better:** create a free account at themoviedb.org → Settings → API, and paste the API key or read
  access token under **Settings → Films and posters**, with your language (e.g. `nb-NO`).

Wrong film? Open it, press **…** and choose **Fix title and poster** (admins) to correct the title, year or type.
Don't want a poster at all (home videos, a wrong picture)? Choose **Remove poster**: the video shows its own
picture again and isn't looked up any more, until you use **Fix title and poster**.

## Now playing on the tablet

The tablet can show a full-screen *Now playing* view (poster, title, which device, progress and when it
ends) whenever something plays, whether in Stratum, in VLC through the network drive, or in the TV's
media player (DLNA). It is off by default: turn it on in the tablet's settings (gear). Tap it to see the stats.

Playback outside Stratum is noticed by a small read-only helper (`stratum-watch.service`) that looks at
which media files the network drive and the TV media server have open. Name your devices under
**Settings → Devices at home** to see "LG TV" instead of an address. For the TV media server the
position is an estimate from when playback started.

## Fans

**Fans** shows every fan Linux can see, with live speed (RPM), history and temperatures. If a fan
that was spinning stops, you get a **critical alert** (Overview, tablet and phone).

**No fans listed?** Many motherboards (Gigabyte especially) hide the sensor chip until its driver is
loaded with a special option. Admins can press **Look for fans**: Stratum tries the usual drivers
(`nct6775`, `it87`) and keeps the one that works at every start-up. Some boards don't expose fans at all.

**Fan control** (admins), per fan: *Automatic* (the motherboard decides, the default), *Steady* (one speed)
or *By temperature*. Safety, enforced by the controller (`stratum-fans.service`):
never below 20%; every controlled fan at 100% if the CPU reaches 85 °C or a temperature can't be read;
when the controller stops, fans go back to the motherboard. The motherboard's original setting is
saved on disk, and handing back is checked; if the sensor driver refuses, the Fans page says so (a restart
of the server always gives fans back to the BIOS).

## History

**History** shows graphs of the last hour, day, week, month or year: temperatures, load, power, electricity
per hour/day/month, network, disk space, disk temperatures and fans. Point at a graph (or tap it) for the
exact values, or press **Show numbers** for a table. Disk space also says how much changed and, after about
a week, when the disk will be full at the current pace. A hole in a line means the server was off.

Stratum measures all the time and saves one row a minute in `/var/lib/stratum/history.db`: every minute for
3 days, every 15 minutes for 35 days, and every hour for about 2 years (some tens of megabytes).

## Electricity cost

**Settings → Electricity**: choose your price area (Norway NO1–NO5 from hvakosterstrommen.no,
Sweden SE1–SE4 from elprisetjustnu.se) or a fixed price, and add your grid fee and VAT if you want the
full price. **Power and cost** on the Overview then shows power now, price now, cost today and this month, an
estimate for the month, today's hourly prices, and the cheapest three hours ahead.

Only the CPU's own power can be measured (Intel/AMD energy counter). The rest of the PC (motherboard,
disks, fans, power-supply losses) is an allowance you can set: a plug-in power meter shows the true total.
Spot prices don't include grid rent or government support schemes.

## Now playing and movie night

Videos and music playing in Stratum appear on **Overview** and on the tablet (title, poster, who, which
device, progress). Press **Movie night** on the Overview or on the tablet: for the next
4 hours (or until you switch it off) the library isn't rescanned, no new thumbnails are made, and only
critical alerts are sent to your phone; the others arrive when movie night ends.

## Click sounds

What a press does decides how it sounds: a plain press, another page, a window that opens or closes, a switch
that goes on or off, something that is done, and something that went wrong. From the start they match the look:
relays with *Datacenter*, a keyboard with *TTY*, bells with *Frost* and so on. Choose another style (Soft, Keyboard,
Glass, Wood, Relay, Retro), the volume, or **Off**:

- **Website**: on the **Account** page, for this browser only.
- **Tablet**: tap the gear, then **Click sounds → Change…**
- **TV**: **Settings → TVs and tablets → Sounds…** next to the TV. The TV plays an example when you choose.

They stay away during films, music and movie night, and in the terminal. An iPhone plays none while it is on silent.

## Tablet status light and spoken alerts

On the tablet, tap the gear:
- **At night** (from 23 to 7): *Dimmed*, *Status light* (the whole screen glows green when all is well, yellow when
  something needs a look, red for a problem or when it can't reach the server) or *As by day*.
- **Status light → Show now**: tap the light to get the numbers back.
- **Say new alerts out loud**: at night only the serious ones.

## New device alert

Every 5 minutes Stratum checks which devices are on your home network. The first check is taken as
the devices you already have; after that, a new device gives an alert and a phone notification. In
**Settings → Devices at home** you can name devices or switch it off, and **It's mine** on the alert itself says
that a new device is yours.
Phones and tablets often use a *private (random) address* per Wi-Fi network, so they can show up as
new again after a reset or with newer phone software.

## Using Stratum away from home

    sudo stratum remote-access

This installs **Tailscale** (free for personal use) and signs the server in. Install the Tailscale app on
your phone, laptop or tablet and sign in with the same account: Stratum then works from any network
(mobile data, work, holiday) at the addresses the script prints, for example `http://SERVER-NAME:8088`,
and, if you allow it, a secure `https://SERVER-NAME.your-tailnet.ts.net` address.

Nothing is opened on your router, and nobody outside your own Tailscale devices can reach the server.
Don't forward port 8088 on your router instead: Stratum uses plain HTTP and has a terminal.

## Tablet display

On the tablet, open `http://SERVER-IP:8088/panel`. It shows a 6-digit code; press **Connect**
next to that code under **Settings → TVs and tablets**. The screen then shows live CPU, memory, network, storage,
temperatures, CPU power in watts, services and library counts, and stays paired after restarts.
A paired screen can only read stats: it can't open files, settings or the terminal.

**Full screen**: tap the button with the four corners, between *Movie night* and the gear. The tablet remembers it.
After a restart, browsers want one touch first: the first touch anywhere on the screen brings full screen back.
Tap the button again to leave. If the button isn't there, the tablet's browser can't do this: open its menu, choose
*Add to Home screen* and start Stratum from there.

Tap the gear for night dimming (23:00–07:00), click sounds and keeping the screen on. Browsers only
allow "keep screen on" over https (use the Tailscale https address), so otherwise set the tablet's
screen timeout to the longest value, or on Android turn on *Developer options → Stay awake*.

## Terminal

Admins get a **Terminal** page, and the tablet display has a terminal button. It opens an SSH login to
the server itself, so you sign in with your **Linux** username and password and `sudo` works as usual.
On the tablet it also asks for a Stratum admin sign-in each time and signs out when closed.
The key bar adds Esc, Tab, Ctrl, arrows and `|` for tablets and compact keyboards.

It needs the SSH server (`sudo apt install openssh-server`). Sessions close after 30 minutes without
typing; at most 4 run at once. To turn the terminal off, add `STRATUM_TERMINAL=0` to
`/etc/stratum.env` and run `sudo systemctl restart stratum`.

## Security

- Passwords are stored as salted PBKDF2-SHA256 hashes. Sign-ins are rate-limited (5 failures per
  5 minutes per address). Sessions use HttpOnly, SameSite=Strict cookies.
  You stay signed in for 30 days, also through updates and restarts; only a hash of each sign-in is stored, and a new
  password ends them all.
- Every path is checked to stay inside its share, including through symlinks. Uploaded HTML/SVG
  files are served sandboxed so they can't run scripts in the app.
- The service runs as an unprivileged account with systemd hardening.
- The terminal accepts only Stratum admins, only from Stratum's own pages (other websites are
  refused), and always asks for the Linux password over SSH. Sessions are logged
  (`journalctl -u stratum`).
- Display panels get a separate stats-only key, stored hashed, which you can revoke in Settings.
- Disk checks, updates and restarts run in a separate root helper (`stratum-collect.timer`,
  `stratum-actions.path`) that only does those fixed jobs; the web service itself never runs as root.
- **Use it on your home network, or through Tailscale.** It speaks plain HTTP, so don't forward the
  port to the internet (see *Using Stratum away from home*).

## API

Everything the web page does is a JSON API under `/api/` (for example `GET /api/stats`), using the
same sign-in cookie.

## Pictures

| | |
|---|---|
| ![Videos](docs/screenshots/videos.jpg) | ![A film's page](docs/screenshots/film.jpg) |
| ![The player](docs/screenshots/player.jpg) | ![An album](docs/screenshots/music.jpg) |
| ![Photos](docs/screenshots/photos.jpg) | ![Files](docs/screenshots/files.jpg) |
| ![History](docs/screenshots/history.jpg) | ![Fans](docs/screenshots/fans.jpg) |
| ![Disks](docs/screenshots/disks.jpg) | ![Apps](docs/screenshots/apps.jpg) |
| ![Security](docs/screenshots/security.jpg) | ![Settings](docs/screenshots/settings.jpg) |
| ![The tablet display](docs/screenshots/tablet.jpg) | ![Now playing on the tablet](docs/screenshots/tablet-playing.jpg) |
| ![Films on the TV](docs/screenshots/tv-films.jpg) | ![The Overview on the TV](docs/screenshots/tv-overview.jpg) |
| ![The menu during a film](docs/screenshots/tv-menu.jpg) | ![The nine looks](docs/screenshots/looks.jpg) |

![On a phone](docs/screenshots/phone.jpg)

The server, films, albums and people in the pictures are made up. The photos in them are by the photographers in
[docs/screenshots/CREDITS.md](docs/screenshots/CREDITS.md).
