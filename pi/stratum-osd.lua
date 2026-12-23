-- Stratum TV: the menu shown over a film, in Stratum's own look and made for a TV remote.
--
--   menu closed:  left and right skip (further when pressed again and again), OK pauses and opens the menu,
--                 up and down open it, Back twice stops the film
--   menu open:    left and right choose a button, OK presses it, Back closes
--   in a list:    up and down choose, OK picks, left and right change a value, Back closes
--
-- The agent (stratum-tv.py) sends the remote's keys as "script-message stratum-key <key>" and writes a JSON
-- file with the title, colours, subtitle files and next episode. Choices (subtitle and sound language, size)
-- are remembered for the next film. mpv's exit code tells the agent what to do next:
-- 0 = played to the end, 10 = stopped, 42 = play the next episode.

local assdraw = require "mp.assdraw"
local utils = require "mp.utils"
local options = require "mp.options"

local o = {info = "", prefs = ""}
options.read_options(o, "stratum")

local function read_json(path)
    if path == "" then return {} end
    local f = io.open(path, "r")
    if not f then return {} end
    local t = utils.parse_json(f:read("*a"))
    f:close()
    return type(t) == "table" and t or {}
end

local info = read_json(o.info)
local prefs = read_json(o.prefs)
local function save_prefs()
    if o.prefs == "" then return end
    local f = io.open(o.prefs, "w")
    if f then f:write((utils.format_json(prefs))); f:close() end
end

-- ------------------------------------------------------------------ look
local W, H = 1920, 1080
local LOOK = info.look or ""
local SQUARE = LOOK == "tty" or LOOK == "blueprint" or LOOK == "bevel"       -- these looks have no round corners
local MONO = LOOK == "tty" or LOOK == "blueprint"
local SANS, HEAD = MONO and "JetBrains Mono" or "Inter", nil
do  -- the cut for large titles comes with newer packages of Inter
    local f = io.open("/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf")
    HEAD = f and not MONO and "Inter Display" or SANS
    if f then f:close() end
end
local col = {accent = "#5b8cff", panel = "#10141a", text = "#eef1f5", dim = "#9aa4b2", ink = "#ffffff"}
for k, v in pairs(info.colors or {}) do
    if type(v) == "string" and v:match("^#%x%x%x%x%x%x$") then col[k] = v end
end
-- over the film itself text is always light (light looks have dark text), and the accent bright enough
local film = {text = "#f5f6f8", dim = "#c3c9d2", ink = "#0b0d11", accent = col.accent}
do
    local r, g, b = tonumber(col.accent:sub(2, 3), 16), tonumber(col.accent:sub(4, 5), 16), tonumber(col.accent:sub(6, 7), 16)
    if 0.3 * r + 0.59 * g + 0.11 * b < 80 then
        local m = function(c) return math.floor(c + (255 - c) * 0.4) end
        film.accent = string.format("#%02x%02x%02x", m(r), m(g), m(b))
    end
end
local mark = {fill = col.text, ink = col.panel}  -- the highlight in a list
if LOOK == "bevel" then mark = {fill = col.accent, ink = col.ink} end
local function bgr(hex) return "&H" .. hex:sub(6, 7) .. hex:sub(4, 5) .. hex:sub(2, 3) .. "&" end
local function esc(s)
    return (tostring(s or ""):gsub("\\", "\\\226\129\160"):gsub("{", "\\{"):gsub("\n", " "))
end
local function letters(s)  -- a list of the letters: a UTF-8 letter can be several bytes
    local t = {}
    for ch in tostring(s or ""):gmatch("[%z\1-\127\194-\244][\128-\191]*") do t[#t + 1] = ch end
    return t
end

local ov = mp.create_osd_overlay("ass-events")
ov.res_x, ov.res_y, ov.z = W, H, 10
local ev = {}
-- What is being drawn right now: how visible it is (0 to 1), how far from its place, and the window it shows through.
local seen, off_x, off_y, clip = 1, 0, 0, ""
local function tags(x, y, an, color, a)  -- a = how see-through: 0 solid, 255 invisible
    return string.format("{\\an%d\\pos(%.1f,%.1f)\\bord0\\shad0\\1c%s\\1a&H%02X&%s", an, x + off_x, y + off_y, bgr(color),
        math.floor(255 - (255 - (a or 0)) * seen + 0.5), clip)
end
local function box(x, y, w, h, r, color, a)
    if w < 1 or h < 1 then return end
    local d = assdraw.ass_new()
    d:draw_start()
    r = SQUARE and 0 or math.min(r, h / 2, w / 2)
    if r > 0 then d:round_rect_cw(0, 0, w, h, r) else d:rect_cw(0, 0, w, h) end
    d:draw_stop()
    ev[#ev + 1] = tags(x, y, 7, color, a) .. "}" .. d.text
end
-- Icons on a grid of 24 by 24, filled, drawn from their middle.
local ICON = {
    play = "m 7.6 5.4 b 7.6 4.3 8.8 3.7 9.7 4.3 l 19.8 10.7 b 20.7 11.3 20.7 12.7 19.8 13.3 l 9.7 19.7 b 8.8 20.3 7.6 19.7 7.6 18.6",
    pause = "m 7.6 4.4 l 8.9 4.4 b 9.6 4.4 10.2 5 10.2 5.7 l 10.2 18.3 b 10.2 19 9.6 19.6 8.9 19.6 l 7.6 19.6 b 6.9 19.6 6.3 19 6.3 18.3 l 6.3 5.7 b 6.3 5 6.9 4.4 7.6 4.4 "
        .. "m 15.1 4.4 l 16.4 4.4 b 17.1 4.4 17.7 5 17.7 5.7 l 17.7 18.3 b 17.7 19 17.1 19.6 16.4 19.6 l 15.1 19.6 b 14.4 19.6 13.8 19 13.8 18.3 l 13.8 5.7 b 13.8 5 14.4 4.4 15.1 4.4",
    subs = "m 5.6 4.6 l 18.4 4.6 b 20.2 4.6 21.6 6 21.6 7.8 l 21.6 16.2 b 21.6 18 20.2 19.4 18.4 19.4 l 5.6 19.4 b 3.8 19.4 2.4 18 2.4 16.2 l 2.4 7.8 b 2.4 6 3.8 4.6 5.6 4.6 "
        .. "m 5.8 13.4 l 5.8 15.4 l 10.2 15.4 l 10.2 13.4 m 12 13.4 l 12 15.4 l 18.2 15.4 l 18.2 13.4 m 5.8 9.6 l 5.8 11.6 l 13 11.6 l 13 9.6 m 14.8 9.6 l 14.8 11.6 l 18.2 11.6 l 18.2 9.6",
    sound = "m 2.6 9.8 b 2.6 9.1 3.1 8.6 3.8 8.6 l 6.6 8.6 l 10.7 5 b 11.5 4.3 12.6 4.8 12.6 5.9 l 12.6 18.1 b 12.6 19.2 11.5 19.7 10.7 19 l 6.6 15.4 l 3.8 15.4 b 3.1 15.4 2.6 14.9 2.6 14.2 "
        .. "m 15.9 8 b 18.2 10.2 18.2 13.8 15.9 16 l 14.6 14.7 b 16.1 13.2 16.1 10.8 14.6 9.3 m 18.6 5.3 b 22.6 9 22.6 15 18.6 18.7 l 17.3 17.4 b 20.5 14.4 20.5 9.6 17.3 6.6",
    more = "m 5.4 10 b 8.1 10 8.1 14 5.4 14 b 2.7 14 2.7 10 5.4 10 m 12 10 b 14.7 10 14.7 14 12 14 b 9.3 14 9.3 10 12 10 m 18.6 10 b 21.3 10 21.3 14 18.6 14 b 15.9 14 15.9 10 18.6 10",
    next = "m 4.4 6 b 4.4 4.9 5.6 4.3 6.5 4.9 l 14.6 10.7 b 15.4 11.3 15.4 12.7 14.6 13.3 l 6.5 19.1 b 5.6 19.7 4.4 19.1 4.4 18 m 17.2 5.7 b 17.2 4.2 19.6 4.2 19.6 5.7 l 19.6 18.3 b 19.6 19.8 17.2 19.8 17.2 18.3",
    stop = "m 7.8 5 l 16.2 5 b 17.8 5 19 6.2 19 7.8 l 19 16.2 b 19 17.8 17.8 19 16.2 19 l 7.8 19 b 6.2 19 5 17.8 5 16.2 l 5 7.8 b 5 6.2 6.2 5 7.8 5",
    check = "m 9.7 18.9 l 3.5 12.7 l 5.3 10.9 l 9.7 15.3 l 18.7 6.3 l 20.5 8.1",
    left = "m 14.7 4.3 l 16.4 6 l 10.4 12 l 16.4 18 l 14.7 19.7 l 7 12",
    right = "m 9.3 4.3 l 17 12 l 9.3 19.7 l 7.6 18 l 13.6 12 l 7.6 6"}
local function icon(name, cx, cy, size, color, a)
    local k = size / 24 * 8
    ev[#ev + 1] = tags(cx - size / 2, cy - size / 2, 7, color, a) .. "\\p4}"
        .. (ICON[name]:gsub("[%d%.]+", function(n) return tostring(math.floor(tonumber(n) * k + 0.5)) end)) .. "{\\p0}"
end
-- Text. size = the size of the letters as on a web page; libass counts the whole line, which is 1.21 times as high in Inter.
local function font(size, o)
    return string.format("\\q2\\fn%s\\fs%d\\b%d\\fsp%.1f", o.head and HEAD or SANS, math.floor(size * 1.21 + 0.5), o.weight or 500,
        size * (MONO and -0.02 or o.head and -0.022 or -0.012))
end
local NORMAL = {}
local function text(x, y, an, size, color, s, o)
    o = o or NORMAL
    ev[#ev + 1] = tags(x, y, an, color, o.a) .. font(size, o) .. "}" .. esc(s)
end
local ruler, widths = mp.create_osd_overlay("ass-events"), {}
ruler.res_x, ruler.res_y, ruler.hidden, ruler.compute_bounds = W, H, true, true
local function width(s, size, o)  -- how wide a text is, measured once
    o = o or NORMAL
    local f = font(size, o)
    local key = f .. s
    if not widths[key] then
        ruler.data = "{\\an7\\pos(0,0)\\bord0\\shad0" .. f .. "}" .. esc(s)
        local ok, b = pcall(function() return ruler:update() end)
        local w = ok and type(b) == "table" and b.x1 and b.x1 > (b.x0 or 0) and b.x1 - (b.x0 or 0)
        if not w then return #letters(s) * size * 0.56 end  -- before the picture is there: a guess, not kept
        widths[key] = w
    end
    return widths[key]
end
local function fit(s, size, o, max)  -- shorten to what fits
    s = tostring(s or "")
    if width(s, size, o) <= max then return s end
    local t = letters(s)
    local lo, hi = 1, #t
    while lo < hi do
        local mid = math.ceil((lo + hi) / 2)
        if width((table.concat(t, "", 1, mid):gsub("%s+$", "")) .. "…", size, o) <= max then lo = mid else hi = mid - 1 end
    end
    return (table.concat(t, "", 1, lo):gsub("[%s,:]+$", "")) .. "…"
end
-- Numbers that run: every digit has its own cell, so the line doesn't tremble.
local function digits(x, y, right, size, color, s, o)
    local t, w = letters(s), 0
    local cell = function(c) return size * (c:match("%d") and 0.64 or c == "−" and 0.66 or 0.3) end
    for _, c in ipairs(t) do w = w + cell(c) end
    if right then x = x - w end
    for _, c in ipairs(t) do
        text(x + cell(c) / 2, y, 8, size, color, c, o)
        x = x + cell(c)
    end
end

-- Values that glide to their new place instead of jumping. val("name", where it should be, seconds).
local glide, moving, ticker = {}, false, nil
local function val(k, to, sec)
    local g, now = glide[k], mp.get_time()
    if not g then
        glide[k] = {from = to, to = to, t = now, d = 0}
        return to
    end
    local at = function()
        local p = g.d > 0 and math.min((now - g.t) / g.d, 1) or 1
        return g.from + (g.to - g.from) * (1 - (1 - p) ^ 3), p < 1
    end
    if to ~= g.to then g.from, g.to, g.t, g.d = at(), to, now - 0.02, sec or 0.18 end  -- a press shows at once
    local v, going = at()
    if going then moving = true end
    return v
end
local function drawn(k, dx, dy, f)  -- draw f with visibility k, and away from its place while it comes and goes
    if k <= 0.01 then return end
    local a, b, c = seen, off_x, off_y
    seen, off_x, off_y = seen * k, off_x + dx * (1 - k), off_y + dy * (1 - k)
    f()
    seen, off_x, off_y = a, b, c
end

local function clock(s)
    s = math.max(0, math.floor(s or 0))
    if s >= 3600 then return string.format("%d:%02d:%02d", s / 3600, s % 3600 / 60, s % 60) end
    return string.format("%d:%02d", s / 60, s % 60)
end

-- ------------------------------------------------------------------ track names
local LANG = {no = "Norwegian", nor = "Norwegian", nb = "Norwegian", nob = "Norwegian", nn = "Norwegian (nynorsk)", nno = "Norwegian (nynorsk)",
    en = "English", eng = "English", sv = "Swedish", swe = "Swedish", da = "Danish", dan = "Danish", fi = "Finnish", fin = "Finnish",
    is = "Icelandic", isl = "Icelandic", ice = "Icelandic", de = "German", deu = "German", ger = "German", fr = "French", fra = "French", fre = "French",
    es = "Spanish", spa = "Spanish", it = "Italian", ita = "Italian", pt = "Portuguese", por = "Portuguese", nl = "Dutch", nld = "Dutch", dut = "Dutch",
    pl = "Polish", pol = "Polish", ru = "Russian", rus = "Russian", uk = "Ukrainian", ukr = "Ukrainian", ja = "Japanese", jpn = "Japanese",
    ko = "Korean", kor = "Korean", zh = "Chinese", zho = "Chinese", chi = "Chinese", ar = "Arabic", ara = "Arabic", tr = "Turkish", tur = "Turkish",
    cs = "Czech", ces = "Czech", cze = "Czech", hu = "Hungarian", hun = "Hungarian", el = "Greek", ell = "Greek", gre = "Greek", ro = "Romanian",
    ron = "Romanian", rum = "Romanian", he = "Hebrew", heb = "Hebrew", hi = "Hindi", hin = "Hindi", th = "Thai", tha = "Thai", vi = "Vietnamese",
    vie = "Vietnamese", et = "Estonian", est = "Estonian", lv = "Latvian", lav = "Latvian", lt = "Lithuanian", lit = "Lithuanian"}
local function lang_name(t)
    local l = (t.lang or ""):lower():gsub("[-_].*", "")
    return LANG[l] or (l ~= "" and l ~= "und" and l:upper()) or nil
end
local CODEC = {ac3 = "Dolby", eac3 = "Dolby+", truehd = "TrueHD", dts = "DTS", aac = "AAC", flac = "FLAC", opus = "Opus", mp3 = "MP3"}
local function track_label(t, n)
    local name, extra = lang_name(t), {}
    local title = t.title and t.title ~= "" and t.title or nil
    if t.type == "audio" then
        local ch = t["demux-channel-count"] or t["audio-channels"]
        if ch then extra[#extra + 1] = ch == 1 and "mono" or ch == 2 and "stereo" or ch == 6 and "5.1" or ch == 8 and "7.1" or ch .. " ch" end
        if CODEC[t.codec or ""] then extra[#extra + 1] = CODEC[t.codec] end
    end
    if t.forced then extra[#extra + 1] = "forced" end
    if t["hearing-impaired"] then extra[#extra + 1] = "with sounds" end
    if title and title ~= name then
        if name then table.insert(extra, 1, title) else name = title end
    end
    return name or ("Track " .. n), table.concat(extra, ", ")
end
local function tracks(kind)
    local out = {}
    for _, t in ipairs(mp.get_property_native("track-list") or {}) do
        if t.type == kind and not t.albumart then out[#out + 1] = t end
    end
    return out
end

-- ------------------------------------------------------------------ state
local open, panel, btn, row, top = false, nil, 1, 1, 1
local hide_timer, toast_text, toast_timer, level = nil, nil, nil, nil   -- level: the volume, shown as a bar
local bar_only = false       -- just the time line, after skipping
local back_at, skip_at, skip_n, skip_by = 0, 0, 0, 0
local last_panel, last_toast = nil, ""   -- what fades out
local next_card, next_cancel = false, false
local night = false
local render

local function arm(sec)
    if hide_timer then hide_timer:kill() end
    hide_timer = mp.add_timeout(sec, function()
        if open and not panel and mp.get_property_bool("pause") then return arm(5) end  -- paused: the menu stays
        open, bar_only, panel = false, false, nil
        render()
    end)
end
local function toast(s, sec, v)
    toast_text, level = s, v
    if toast_timer then toast_timer:kill() end
    toast_timer = mp.add_timeout(sec or 2.5, function() toast_text = nil; render() end)
    render()
end

-- ------------------------------------------------------------------ lists: subtitles, sound, more
local panels = {}
local function percent(v) return string.format("%d%%", math.floor(v * 100 + 0.5)) end
local function secs(v) return math.abs(v) < 0.05 and "0 s" or string.format("%+.1f s", v) end
local function step(prop, delta, lo, hi)
    local v = (mp.get_property_number(prop) or 0) + delta
    mp.set_property_number(prop, math.max(lo, math.min(hi, math.floor(v * 100 + (v < 0 and -0.5 or 0.5)) / 100)))
    return mp.get_property_number(prop)
end

function panels.subs()
    local rows = {}
    local sid = mp.get_property_native("sid")
    local list = tracks("sub")
    rows[#rows + 1] = {label = "Off", on = not sid or sid == 0, ok = function()
        mp.set_property("sid", "no"); prefs.sub = "off"; save_prefs() end}
    for i, t in ipairs(list) do
        local a, b = track_label(t, i)
        rows[#rows + 1] = {label = a, note = b, on = t.selected, ok = function()
            mp.set_property_number("sid", t.id); mp.set_property_bool("sub-visibility", true)
            prefs.sub = lang_name(t) or "any"; save_prefs() end}
    end
    if #list == 0 then rows = {{label = "This film has no subtitles", dead = true}} end
    if #list > 0 then
        rows[#rows + 1] = {label = "Text size", value = percent(mp.get_property_number("sub-scale") or 1), sep = true, change = function(d)
            prefs.sub_scale = step("sub-scale", d * 0.1, 0.5, 2.5); save_prefs() end}
        rows[#rows + 1] = {label = "Height on screen", value = tostring(100 - (mp.get_property_number("sub-pos") or 100)), change = function(d)
            prefs.sub_pos = step("sub-pos", -d * 2, 60, 100); save_prefs() end}
        rows[#rows + 1] = {label = "Timing", value = secs(mp.get_property_number("sub-delay") or 0), change = function(d)
            step("sub-delay", d * 0.1, -60, 60) end}
    end
    return "Subtitles", rows
end

function panels.sound()
    local rows = {}
    for i, t in ipairs(tracks("audio")) do
        local a, b = track_label(t, i)
        rows[#rows + 1] = {label = a, note = b, on = t.selected, ok = function()
            mp.set_property_number("aid", t.id); prefs.audio = lang_name(t); save_prefs() end}
    end
    if #rows == 0 then rows[1] = {label = "This film has no sound", dead = true} end
    rows[#rows + 1] = {label = "Volume", value = percent((mp.get_property_number("volume") or 100) / 100), sep = true, change = function(d)
        step("volume", d * 5, 0, 130) end}
    rows[#rows + 1] = {label = "Night mode", under = "Quieter bangs, clearer voices", value = night and "On" or "Off", ok = function()
        if night then mp.commandv("af", "remove", "@night")
        else mp.commandv("af", "add", "@night:lavfi=[acompressor=threshold=0.05:ratio=6:attack=15:release=300:makeup=4]") end
        night = not night end}
    rows[#rows + 1] = {label = "Timing", value = secs(mp.get_property_number("audio-delay") or 0), change = function(d)
        step("audio-delay", d * 0.05, -10, 10) end}
    return "Sound", rows
end

function panels.more()
    local rows, speed = {}, mp.get_property_number("speed") or 1
    rows[#rows + 1] = {label = "Speed", value = speed == 1 and "Normal" or string.format("%.3g×", speed), change = function(d)
        step("speed", d * 0.25, 0.5, 2) end}
    local fill = (mp.get_property_number("panscan") or 0) > 0
    rows[#rows + 1] = {label = "Picture", value = fill and "Fills the screen" or "Whole picture", ok = function()
        mp.set_property_number("panscan", fill and 0 or 1) end}
    rows[#rows + 1] = {label = "Start from the beginning", ok = function() mp.commandv("seek", 0, "absolute"); return "close" end}
    local ch = mp.get_property_native("chapter-list") or {}
    local cur = mp.get_property_number("chapter") or -1
    if #ch > 1 then
        for i, c in ipairs(ch) do
            rows[#rows + 1] = {label = c.title and c.title ~= "" and c.title or ("Chapter " .. i), note = clock(c.time), on = cur == i - 1,
                sep = i == 1, ok = function() mp.set_property_number("chapter", i - 1); return "close" end}
        end
    end
    return "More", rows
end

-- ------------------------------------------------------------------ buttons
local function buttons()
    local paused = mp.get_property_bool("pause")
    local b = {
        {name = paused and "Play" or "Pause", icon = paused and "play" or "pause", ok = function() mp.commandv("cycle", "pause") end},
        {name = "Subtitles", icon = "subs", panel = "subs"}, {name = "Sound", icon = "sound", panel = "sound"}, {name = "More", icon = "more", panel = "more"}}
    if info.next then b[#b + 1] = {name = "Next episode", icon = "next", ok = function() mp.commandv("quit", 42) end} end
    b[#b + 1] = {name = "Stop", icon = "stop", ok = function() mp.commandv("quit", 10) end}
    local x = 96
    for _, i in ipairs(b) do
        i.x, i.w = x, 30 + 38 + 16 + width("Next episode" == i.name and i.name or i.name == "Play" and "Pause" or i.name, 31, {weight = 600}) + 38
        x = x + i.w + 22
    end
    return b
end
local function open_panel(name)
    panel = name
    local _, rows = panels[name]()
    row, top = 1, 1
    for i, r in ipairs(rows) do if r.on then row = i end end
    glide.row, glide.top = nil, nil
    arm(20)
end

-- ------------------------------------------------------------------ drawing
local X0, X1 = 96, W - 96
local BOLD, HALF, HEADING = {weight = 700}, {weight = 600}, {weight = 700, head = true}

local function draw_timeline(y)
    local pos, dur = mp.get_property_number("time-pos") or 0, mp.get_property_number("duration") or 0
    local w = X1 - X0
    box(X0, y, w, 10, 5, "#ffffff", 196)
    if dur > 0 then
        local cache = mp.get_property_number("demuxer-cache-time") or 0
        if cache > pos then box(X0, y, w * math.min(cache / dur, 1), 10, 5, "#ffffff", 176) end
        local to, g = w * math.min(pos / dur, 1), glide.time
        if g and math.abs(to - g.to) < 4 then g.from, g.to = g.from + to - g.to, to end  -- the film running: no gliding, that would draw all the time
        local px = val("time", to, 0.3)  -- a skip glides
        if px > 10 then box(X0, y, px, 10, 5, film.accent) end
        for _, c in ipairs(mp.get_property_native("chapter-list") or {}) do
            if c.time > 5 and c.time < dur then box(X0 + w * c.time / dur - 1, y, 3, 10, 0, "#05070a", 60) end
        end
        box(X0 + px - 14, y - 9, 28, 28, 14, "#ffffff")
    end
    digits(X0, y + 27, false, 27, film.text, clock(pos), HALF)
    if dur > 0 then digits(X1, y + 27, true, 27, film.dim, "−" .. clock(dur - pos)) end
end

local function draw_buttons(y)
    local bs = buttons()
    btn = math.min(btn, #bs)
    for i, b in ipairs(bs) do box(b.x, y, b.w, 84, 42, "#ffffff", b.panel and b.panel == panel and 176 or 218) end
    local here = bs[btn]
    local fx, fw, fa = val("fx", here.x, 0.2), val("fw", here.w, 0.2), val("fa", panel and 0 or 1, 0.16)
    drawn(fa, 0, 0, function() box(fx - 4, y - 4, fw + 8, 92, 46, film.text) end)
    for _, b in ipairs(bs) do
        local mid = b.x + b.w / 2
        local c = fa > 0.5 and mid > fx and mid < fx + fw and film.ink or film.text  -- dark once the highlight is under it
        icon(b.icon, b.x + 30 + 19, y + 42, 38, c)
        text(b.x + 30 + 38 + 16, y + 42, 4, 31, c, b.name, HALF)
    end
end

local function draw_panel(name)
    local title, rows = panels[name]()
    row = math.max(1, math.min(row, #rows))
    local shown = math.min(#rows, 7)
    if row < top then top = row elseif row > top + shown - 1 then top = row - shown + 1 end
    top = math.max(1, math.min(top, #rows - shown + 1))
    local rh, w = 78, 740
    local h = 112 + shown * rh + 24
    local x, y = X1 - w, 806 - h
    box(x - 2, y - 2, w + 4, h + 4, 40, "#ffffff", 226)
    box(x, y, w, h, 38, col.panel, 6)
    text(x + 40, y + 34, 7, 38, col.text, title, HEADING)
    if #rows > shown then text(x + w - 40, y + 44, 9, 26, col.dim, row .. " of " .. #rows) end
    local y0, t = y + 104, val("top", top, 0.2)
    local ry = y0 + (val("row", row, 0.16) - t) * rh
    clip = string.format("\\clip(%d,%d,%d,%d)", x, y0 + off_y, x + w, y0 + shown * rh + 4 + off_y)
    if not (rows[row] or {}).dead then box(x + 18, ry + 3, w - 36, rh - 6, 24, mark.fill) end
    for i = math.max(1, math.floor(t)), math.min(#rows, math.ceil(t) + shown) do
        local r, my = rows[i], y0 + (i - t) * rh
        local f = i == row and not r.dead
        local on = math.abs(my - ry) < rh / 2 and not r.dead  -- the highlight is under it right now
        local mid, a, b = my + rh / 2, on and mark.ink or r.dead and col.dim or col.text, on and mark.ink or col.dim
        if r.sep and i > 1 and math.abs(my - ry) > 2 and math.abs(my - rh - ry) > 2 then box(x + 40, my - 1, w - 80, 2, 0, col.text, 222) end
        local lx = r.dead and x + 40 or x + 88
        if r.on then icon("check", x + 58, mid, 30, a) end
        local rx = x + w - 44
        if r.value then
            local vw = width(r.value, 29, HALF)
            if r.change and f then
                icon("right", rx - 8, mid, 26, a)
                text(rx - 34, mid, 6, 29, a, r.value, HALF)
                icon("left", rx - 34 - vw - 22, mid, 26, a)
                rx = rx - vw - 80
            else text(rx, mid, 6, 29, on and a or b, r.value, f and HALF or nil); rx = rx - vw - 24 end
        elseif r.note and r.note ~= "" then
            local n = fit(r.note, 26, nil, 300)
            text(rx, mid, 6, 26, b, n)
            rx = rx - width(n, 26) - 24
        end
        local o = f and HALF or nil
        if r.under then
            text(lx, mid - 13, 4, 29, a, fit(r.label, 29, o, rx - lx), o)
            text(lx, mid + 20, 4, 21, b, r.under)
        else text(lx, mid, 4, 31, a, fit(r.label, 31, o, rx - lx), o) end
    end
    clip = ""
end

local function draw_next(y)
    local w, h = 760, 252
    local x = X1 - w
    box(x - 2, y - 2, w + 4, h + 4, 40, "#ffffff", 226)
    box(x, y, w, h, 38, col.panel, 6)
    local left = math.max(0, mp.get_property_number("time-remaining") or 0)
    text(x + 40, y + 32, 7, 27, col.dim, string.format("Next episode in %d seconds", math.floor(left)))
    text(x + 40, y + 70, 7, 38, col.text, fit(info.next.title, 38, HEADING, w - 80), HEADING)
    local bw = 30 + 34 + 14 + width("Play now", 29, HALF) + 36
    box(x + 40, y + h - 108, bw, 74, 37, col.text)
    icon("play", x + 40 + 47, y + h - 71, 34, col.panel)
    text(x + 40 + 78, y + h - 71, 4, 29, col.panel, "Play now", HALF)
    text(x + 40 + bw + 28, y + h - 71, 4, 27, col.dim, "Press Back to stay here")
    box(x + 40, y + h - 16, w - 80, 5, 2, col.text, 210)
    box(x + 40, y + h - 16, (w - 80) * (1 - math.min(left / 30, 1)), 5, 2, col.accent)
end

local function shade(y, h, n, max, reach)  -- darkens softly from y on, so text is readable on any film; h < 0: upwards
    local at = function(i) return math.floor(y + h * i / n + 0.5) end
    for i = 0, n - 1 do
        local p = math.min((i + 1) / n * reach, 1)
        box(0, math.min(at(i), at(i + 1)), W, math.abs(at(i + 1) - at(i)), 0, "#000000", math.floor(255 - max * p * p * (3 - 2 * p)))
    end
end

local normal_margin = mp.get_property_number("sub-margin-y") or 22
local margin, side, nudge
for _, k in ipairs({"menu", "bar", "lift", "list", "card", "toast"}) do val(k, 0) end
render = function()
    ev, moving = {}, false
    -- lift the subtitles above the menu while it is open
    local want, s = open and 280 or bar_only and 190 or normal_margin, panel and "left" or "center"  -- and beside an open list, not behind it
    if want ~= margin or s ~= side then
        margin, side = want, s
        mp.set_property_number("sub-margin-y", want)
        mp.set_property("sub-align-x", s)
        mp.set_property_number("sub-margin-x", panel and 64 or 25)
        -- a line already on the screen only moves when its size changes too: a hair, and never the same
        -- hair twice in a row (two quick presses would cancel each other out)
        local size = math.floor((mp.get_property_number("sub-scale") or 1) * 100 + 0.5) / 100
        nudge = ((nudge or 0) + 1) % 8
        mp.set_property_number("sub-scale", size + nudge * 0.0002)
    end
    if panel then last_panel = panel end
    if toast_text then last_toast = toast_text end

    local bar, menu = val("bar", (open or bar_only) and 1 or 0, (open or bar_only) and 0.26 or 0.2), val("menu", open and 1 or 0, open and 0.28 or 0.16)
    local list = val("list", panel and 1 or 0, panel and 0.24 or 0.16)
    if bar < 0.02 then glide.lift, glide.time = nil, nil end   -- coming up from nothing: straight to its place
    if menu < 0.02 then glide.fx, glide.fw, glide.fa = nil, nil, nil end
    local T = 880 - 118 * val("lift", open and 1 or 0, 0.28)
    drawn(bar, 0, 0, function()
        shade(T - 330, H - T + 330, 80, 226, 1.35)
        drawn(menu, 0, 0, function() shade(240, -240, 40, 172, 1.2) end)
    end)
    drawn(bar, 0, 24, function()
        text(X0, T, 1, 60, film.text, fit(info.title or mp.get_property("media-title"), 60, HEADING, 1240), HEADING)
        if info.sub and info.sub ~= "" then text(X0, T + 10, 7, 28, film.dim, info.sub) end
        local dur, pos = mp.get_property_number("duration") or 0, mp.get_property_number("time-pos") or 0
        local right = ""
        if skip_by > 30 and mp.get_time() - skip_at < 2.6 then right = string.format("Skipping %d minutes at a time", skip_by / 60)
        elseif dur > 0 then right = "Ends at " .. os.date("%H:%M", os.time() + math.floor((dur - pos) / (mp.get_property_number("speed") or 1))) end
        drawn(1 - list, 0, 0, function() text(X1, T - 8, 3, 28, film.dim, right) end)
        draw_timeline(T + 74)
    end)
    drawn(menu, 0, 34, function() draw_buttons(930) end)
    drawn(menu, 0, -14, function() digits(X1, 48, true, 44, film.text, os.date("%H:%M"), HALF) end)
    drawn(list, 0, 34, function() if last_panel then draw_panel(last_panel) end end)
    if info.next then
        local k = val("card", next_card and not open and 1 or 0, 0.28)
        if k < 0.02 then glide.card_y = nil end
        local y = val("card_y", (open or bar_only) and 512 or 732, 0.26)  -- above the time line when that shows
        drawn(k, 60, 0, function() draw_next(y) end)
    end
    drawn(val("toast", toast_text and 1 or 0, toast_text and 0.24 or 0.2), 0, -40, function()
        local w = level and 520 or width(last_toast, 30, HALF) + 92
        local x = W / 2 - w / 2
        box(x - 2, 62, w + 4, 84, 42, "#ffffff", 222)
        box(x, 64, w, 80, 40, col.panel, 6)
        if not level then return text(W / 2, 104, 5, 30, col.text, last_toast, HALF) end
        icon("sound", x + 58, 104, 38, col.text)
        box(x + 96, 100, 290, 8, 4, col.text, 206)
        box(x + 96, 100, val("level", 290 * math.min(level, 1), 0.16), 8, 4, level > 1 and col.accent or col.text)
        text(x + w - 38, 104, 6, 30, col.text, last_toast, HALF)
    end)
    ov.data = table.concat(ev, "\n")
    if ov.data == "" then ov:remove() else ov:update() end
    if moving and not ticker then ticker = mp.add_periodic_timer(0.025, function() render() end)
    elseif ticker and not moving then ticker:kill(); ticker = nil end
end

-- ------------------------------------------------------------------ keys
local function skip(dir)
    local now = mp.get_time()
    skip_n = (now - skip_at < 0.9) and skip_n + 1 or 1
    skip_at = now
    skip_by = skip_n > 12 and 300 or skip_n > 5 and 120 or 30
    mp.commandv("seek", dir * skip_by, "relative")
    bar_only = true
    arm(3)
    render()
end
local on_key
on_key = function(k)
    if k == "stop" then return mp.commandv("quit", 10) end
    if k == "playpause" then
        mp.commandv("cycle", "pause")
        open, panel, btn = true, nil, 1
        arm(5)
        return render()
    end
    if k == "subs" or k == "sound" then open = true; btn = k == "subs" and 2 or 3; open_panel(k); return render() end
    if panel then
        local _, rows = panels[panel]()
        local r = rows[row] or {}
        if k == "up" then row = row > 1 and row - 1 or #rows
        elseif k == "down" then row = row < #rows and row + 1 or 1
        elseif k == "back" then panel = nil; arm(6); return render()
        elseif (k == "left" or k == "right") and r.change then r.change(k == "right" and 1 or -1)
        elseif k == "left" then panel = nil; arm(6); return render()
        elseif k == "enter" then
            if r.ok then if r.ok() == "close" then panel, open = nil, false; bar_only = true; arm(3); return render() end
            elseif r.change then r.change(1) end
        end
        arm(20)
        return render()
    end
    if open then
        local bs = buttons()
        if k == "left" then btn = math.max(1, btn - 1)
        elseif k == "right" then btn = math.min(#bs, btn + 1)
        elseif k == "up" and bs[btn].panel then open_panel(bs[btn].panel); return render()
        elseif k == "back" or k == "up" or k == "down" then open, bar_only = false, false; return render()
        elseif k == "enter" then
            local b = bs[btn]
            if b.panel then open_panel(b.panel); return render() end
            b.ok()
        end
        arm(6)
        return render()
    end
    if next_card then
        if k == "enter" then return mp.commandv("quit", 42) end
        if k == "back" then next_card, next_cancel = false, true; return render() end
    end
    if k == "left" then skip(-1)
    elseif k == "right" then skip(1)
    elseif k == "enter" then mp.commandv("cycle", "pause"); open, btn = true, 1; arm(5); render()
    elseif k == "up" or k == "down" or k == "menu" then open, btn = true, 2; arm(6); render()
    elseif k == "back" then
        if bar_only then bar_only = false; return render() end
        if mp.get_time() - back_at < 3 then return mp.commandv("quit", 10) end
        back_at = mp.get_time()
        toast("Press Back again to stop", 3)
    end
end
local handle_key = on_key
on_key = function(k)  -- an error in one press must not take the menu down
    local ok, err = pcall(handle_key, k)
    if not ok then mp.msg.error(err); panel, open = nil, false; pcall(render) end
end
mp.register_script_message("stratum-key", on_key)
mp.register_script_message("stratum-skip", function(s)  -- from the phone's remote
    mp.commandv("seek", tonumber(s) or 0, "relative"); bar_only = true; arm(3); render() end)
mp.register_script_message("stratum-volume", function(d)
    local v = step("volume", tonumber(d) or 0, 0, 130) / 100
    toast(percent(v), 2.5, v) end)
for key, k in pairs({LEFT = "left", RIGHT = "right", UP = "up", DOWN = "down", ENTER = "enter", KP_ENTER = "enter", SPACE = "playpause",
    ESC = "back", BS = "back", PLAYPAUSE = "playpause", STOP = "stop", s = "subs", a = "sound", m = "menu"}) do
    mp.add_forced_key_binding(key, "stratum-" .. key, function() on_key(k) end, {repeatable = true})
end

-- ------------------------------------------------------------------ start of a film
mp.register_event("file-loaded", function()
    for _, s in ipairs(info.subs or {}) do mp.commandv("sub-add", s.url, "auto", s.label and s.label ~= "" and s.label or "own file", s.lang or "") end
    if prefs.sub_scale then mp.set_property_number("sub-scale", prefs.sub_scale) end
    if prefs.sub_pos then mp.set_property_number("sub-pos", prefs.sub_pos) end
    if prefs.audio then
        for _, t in ipairs(tracks("audio")) do
            if lang_name(t) == prefs.audio then mp.set_property_number("aid", t.id); break end
        end
    end
    if prefs.sub == "off" then mp.set_property("sid", "no")
    elseif prefs.sub then
        local pick
        for _, t in ipairs(tracks("sub")) do
            if not t.forced and (lang_name(t) == prefs.sub or (prefs.sub == "any" and not pick)) then pick = pick or t.id end
        end
        if pick then mp.set_property_number("sid", pick) end
    end
    bar_only = true
    arm(5)
    render()
end)
mp.observe_property("pause", "bool", function() if open then render() end end)
mp.observe_property("track-list", "native", function() if panel then render() end end)
mp.add_periodic_timer(0.5, function()
    if info.next and not next_cancel then
        local left, dur = mp.get_property_number("time-remaining"), mp.get_property_number("duration") or 0
        local want = left ~= nil and dur > 300 and left <= 30
        if want ~= next_card then next_card = want; render() end
    end
    if next_cancel then  -- "stay here": don't start the next one when this ends
        local left = mp.get_property_number("time-remaining")
        if left and left < 0.7 then mp.commandv("quit", 10) end
    end
    if open or bar_only or next_card then render() end
end)
