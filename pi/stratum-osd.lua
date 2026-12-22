-- Stratum TV: the menu shown over a film, in Stratum's own style and made for a TV remote.
--
--   menu closed:  ←/→ skip (faster when pressed repeatedly) · OK pause + menu · ↑/↓ menu · Back twice stops
--   menu open:    ←/→ choose a button · OK press it · Back/↑ close
--   lists:        ↑/↓ choose · OK select · ←/→ change a value · Back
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
local SANS, MONO = "Inter", "JetBrains Mono"
local col = {accent = "#5b8cff", panel = "#10141a", text = "#eef1f5", dim = "#9aa4b2", ink = "#ffffff"}
for k, v in pairs(info.colors or {}) do
    if type(v) == "string" and v:match("^#%x%x%x%x%x%x$") then col[k] = v end
end
-- over the film itself text is always light (light themes have dark text), and the accent bright enough
local film = {text = "#f3f5f8", dim = "#b4bcc8", accent = col.accent}
do
    local r, g, b = tonumber(col.accent:sub(2, 3), 16), tonumber(col.accent:sub(4, 5), 16), tonumber(col.accent:sub(6, 7), 16)
    if 0.3 * r + 0.59 * g + 0.11 * b < 80 then
        local m = function(c) return math.floor(c + (255 - c) * 0.4) end
        film.accent = string.format("#%02x%02x%02x", m(r), m(g), m(b))
    end
end
local function bgr(hex) return "&H" .. hex:sub(6, 7) .. hex:sub(4, 5) .. hex:sub(2, 3) .. "&" end
local function esc(s)
    return (tostring(s or ""):gsub("\\", "\\\226\129\160"):gsub("{", "\\{"):gsub("\n", " "))
end
local function cut(s, n)  -- shorten without splitting a UTF-8 letter
    s = tostring(s or "")
    local out, c = "", 0
    for ch in s:gmatch("[%z\1-\127\194-\244][\128-\191]*") do
        c = c + 1
        if c > n then return out .. "…" end
        out = out .. ch
    end
    return s
end

local ov = mp.create_osd_overlay("ass-events")
ov.res_x, ov.res_y, ov.z = W, H, 10
local ev = {}
-- a = how see-through: 0 solid .. 255 invisible
local function box(x, y, w, h, r, color, a)
    local d = assdraw.ass_new()
    d:new_event()
    d:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\1c%s\\1a&H%02X&}", bgr(color), a or 0))
    d:draw_start()
    if r > 0 then d:round_rect_cw(x, y, x + w, y + h, math.min(r, h / 2, w / 2)) else d:rect_cw(x, y, x + w, y + h) end
    d:draw_stop()
    ev[#ev + 1] = d.text
end
local function shape(color, points)
    local s = string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\1c%s\\p1}", bgr(color))
    for i, p in ipairs(points) do s = s .. string.format("%s %d %d ", i == 1 and "m" or "l", p[1], p[2]) end
    ev[#ev + 1] = s .. "{\\p0}"
end
local function text(x, y, an, size, color, s, opt)
    opt = opt or {}
    ev[#ev + 1] = string.format("{\\an%d\\pos(%d,%d)\\bord0\\shad0\\q2\\fn%s\\fs%d\\b%d\\fsp%s\\1c%s}%s",
        an, x, y, opt.mono and MONO or SANS, size, opt.bold and 1 or 0, opt.space or "0", bgr(color), esc(s))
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
    if t["hearing-impaired"] then extra[#extra + 1] = "SDH" end
    if title and title ~= name then
        if name then table.insert(extra, 1, cut(title, 22)) else name = cut(title, 30) end
    end
    return name or ("Track " .. n), table.concat(extra, " · ")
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
local hide_timer, toast_text, toast_timer = nil, nil, nil
local bar_only = false       -- just the time line, after skipping
local back_at, skip_at, skip_n = 0, 0, 0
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
local function toast(s, sec)
    toast_text = s
    if toast_timer then toast_timer:kill() end
    toast_timer = mp.add_timeout(sec or 2.5, function() toast_text = nil; render() end)
    render()
end

-- ------------------------------------------------------------------ lists: subtitles, sound, more
local panels = {}
local function percent(v) return string.format("%d %%", math.floor(v * 100 + 0.5)) end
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
    if #list == 0 then rows[#rows + 1] = {label = "This film has no subtitles", dead = true} end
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
    rows[#rows + 1] = {label = "Night mode", note = "quiet explosions, clear voices", value = night and "on" or "off", ok = function()
        if night then mp.commandv("af", "remove", "@night")
        else mp.commandv("af", "add", "@night:lavfi=[acompressor=threshold=0.05:ratio=6:attack=15:release=300:makeup=4]") end
        night = not night end}
    rows[#rows + 1] = {label = "Timing", value = secs(mp.get_property_number("audio-delay") or 0), change = function(d)
        step("audio-delay", d * 0.05, -10, 10) end}
    return "Sound", rows
end

function panels.more()
    local rows = {}
    rows[#rows + 1] = {label = "Speed", value = string.format("%.2g×", mp.get_property_number("speed") or 1), change = function(d)
        step("speed", d * 0.25, 0.5, 2) end}
    local fill = (mp.get_property_number("panscan") or 0) > 0
    rows[#rows + 1] = {label = "Picture", value = fill and "fill screen" or "whole picture", ok = function()
        mp.set_property_number("panscan", fill and 0 or 1) end}
    rows[#rows + 1] = {label = "Start from the beginning", ok = function() mp.commandv("seek", 0, "absolute"); return "close" end}
    local ch = mp.get_property_native("chapter-list") or {}
    local cur = mp.get_property_number("chapter") or -1
    if #ch > 1 then
        for i, c in ipairs(ch) do
            rows[#rows + 1] = {label = cut(c.title and c.title ~= "" and c.title or ("Chapter " .. i), 30), note = clock(c.time), on = cur == i - 1,
                sep = i == 1, ok = function() mp.set_property_number("chapter", i - 1); return "close" end}
        end
    end
    return "More", rows
end

-- ------------------------------------------------------------------ buttons
local function buttons()
    local b = {
        {name = mp.get_property_bool("pause") and "Play" or "Pause", icon = true, ok = function() mp.commandv("cycle", "pause") end},
        {name = "Subtitles", panel = "subs"}, {name = "Sound", panel = "sound"}, {name = "More", panel = "more"}}
    if info.next then b[#b + 1] = {name = "Next episode", ok = function() mp.commandv("quit", 42) end} end
    b[#b + 1] = {name = "Stop", ok = function() mp.commandv("quit", 10) end}
    return b
end
local function open_panel(name)
    panel = name
    local _, rows = panels[name]()
    row, top = 1, 1
    for i, r in ipairs(rows) do if r.on then row = i end end
    arm(20)
end

-- ------------------------------------------------------------------ drawing
local X0, X1 = 96, W - 96
local function draw_timeline(y)
    local pos, dur = mp.get_property_number("time-pos") or 0, mp.get_property_number("duration") or 0
    local w = X1 - X0
    box(X0, y, w, 10, 5, "#ffffff", 200)
    if dur > 0 then
        local cache = mp.get_property_number("demuxer-cache-time") or 0
        if cache > pos then box(X0, y, w * math.min(cache / dur, 1), 10, 5, "#ffffff", 165) end
        local px = w * math.min(pos / dur, 1)
        if px > 10 then box(X0, y, px, 10, 5, film.accent) end
        box(X0 + px - 13, y - 8, 26, 26, 13, "#ffffff")
        for _, c in ipairs(mp.get_property_native("chapter-list") or {}) do
            if c.time > 5 and c.time < dur then box(X0 + w * c.time / dur - 1, y, 3, 10, 0, "#05070a", 60) end
        end
    end
    text(X0, y + 26, 7, 30, film.text, clock(pos), {mono = true, bold = true})
    text(X1, y + 26, 9, 30, film.dim, dur > 0 and ("−" .. clock(dur - pos)) or "", {mono = true})
end

local function draw_panel()
    local title, rows = panels[panel]()
    row = math.max(1, math.min(row, #rows))
    local shown = math.min(#rows, 9)
    if row < top then top = row elseif row > top + shown - 1 then top = row - shown + 1 end
    top = math.max(1, math.min(top, #rows - shown + 1))
    local rh, w = 76, 760
    local h = 118 + shown * rh + 24
    local x, y = X1 - w, math.max(60, 800 - h)
    box(x - 2, y - 2, w + 4, h + 4, 26, "#ffffff", 225)
    box(x, y, w, h, 24, col.panel, 0)
    text(x + 40, y + 38, 7, 26, col.dim, title:upper(), {mono = true, bold = true, space = "6"})
    if #rows > shown then text(x + w - 40, y + 38, 9, 26, col.dim, row .. " / " .. #rows, {mono = true}) end
    for i = 0, shown - 1 do
        local r, ry, f = rows[top + i], y + 96 + i * rh, top + i == row
        if r.sep and i > 0 then box(x + 40, ry - 1, w - 80, 2, 0, "#ffffff", 215) end
        if f then box(x + 20, ry + 4, w - 40, rh - 8, 14, col.accent) end
        local c = f and col.ink or r.dead and col.dim or col.text
        local tx = x + 84
        if r.on then box(x + 46, ry + rh / 2 - 8, 16, 16, 8, f and col.ink or col.accent) end
        text(tx, ry + rh / 2, 4, 34, c, r.label, {bold = f or r.on})
        local right = r.value and (f and r.change and ("‹  " .. r.value .. "  ›") or r.value) or r.note
        if right then text(x + w - 44, ry + rh / 2, 6, r.value and 32 or 26, f and col.ink or r.value and col.text or col.dim, right, {mono = r.value ~= nil}) end
        if r.value and r.note and not f then text(tx + 230, ry + rh / 2 + 2, 4, 22, col.dim, r.note) end
    end
end

local function shade(y, h, max)  -- darkens towards the bottom so text is readable on any film
    local n = 22
    local f = math.floor
    for i = 0, n - 1 do box(0, f(y + h * i / n), W, f(y + h * (i + 1) / n) - f(y + h * i / n), 0, "#05070a", math.floor(255 - max * ((i + 1) / n) ^ 1.3)) end
end

local normal_margin = mp.get_property_number("sub-margin-y") or 22
local margin, side
render = function()
    ev = {}
    -- lift the subtitles above the menu while it is open
    local want = open and 300 or bar_only and 195 or normal_margin
    if want ~= margin then margin = want; mp.set_property_number("sub-margin-y", want) end
    local s = panel and "left" or "center"  -- and beside an open list, not behind it
    if s ~= side then side = s; mp.set_property("sub-align-x", s); mp.set_property_number("sub-margin-x", panel and 64 or 25) end
    if open or bar_only then
        shade(open and 600 or 760, open and 480 or 320, 235)
        local y = open and 770 or 880
        text(X0, y, 1, 58, film.text, cut(info.title or mp.get_property("media-title"), 52), {bold = true})
        local dur, pos = mp.get_property_number("duration") or 0, mp.get_property_number("time-pos") or 0
        local ends = dur > 0 and ("ends " .. os.date("%H:%M", os.time() + math.floor((dur - pos) / (mp.get_property_number("speed") or 1)))) or ""
        if info.sub and info.sub ~= "" then text(X0, y + 10, 7, 28, film.dim, info.sub, {mono = true}) end
        text(X1, y, 3, 28, film.dim, os.date("%H:%M") .. "   " .. ends, {mono = true})
        draw_timeline(open and 845 or 955)
    end
    if open then
        local bs, x, y = buttons(), X0, 930
        btn = math.min(btn, #bs)
        for i, b in ipairs(bs) do
            local w = b.name == "Next episode" and 300 or 230
            local f = i == btn and not panel
            if f then box(x, y, w, 80, 40, film.accent) elseif panel and b.panel == panel then box(x, y, w, 80, 40, "#ffffff", 190)
            else box(x, y, w, 80, 40, "#ffffff", 228) end
            local c = f and col.ink or film.text
            if b.icon then
                local cx, cy = x + 58, y + 40
                if b.name == "Play" then shape(c, {{cx - 11, cy - 16}, {cx + 17, cy}, {cx - 11, cy + 16}})
                else box(cx - 12, cy - 15, 9, 30, 2, c); box(cx + 4, cy - 15, 9, 30, 2, c) end
                text(x + w / 2 + 22, y + 40, 5, 34, c, b.name, {bold = true})
            else text(x + w / 2, y + 40, 5, 34, c, b.name, {bold = true}) end
            x = x + w + 18
        end
    end
    if panel then draw_panel() end
    if next_card and not open then
        local w, h = 700, 190
        local x, y = X1 - w, 560
        box(x - 2, y - 2, w + 4, h + 4, 26, "#ffffff", 225)
        box(x, y, w, h, 24, col.panel, 14)
        local left = math.max(0, math.floor((mp.get_property_number("time-remaining") or 0)))
        text(x + 40, y + 32, 7, 24, col.dim, "NEXT EPISODE IN " .. left .. " S", {mono = true, bold = true, space = "4"})
        text(x + 40, y + 72, 7, 38, col.text, cut(info.next.title, 30), {bold = true})
        text(x + 40, y + 132, 7, 26, col.dim, "OK  play now     Back  stay here")
        box(x + 40, y + h - 14, (w - 80) * (1 - math.min(left / 30, 1)) + 6, 4, 2, col.accent)
    end
    if toast_text then
        box(W / 2 - 330, 90, 660, 84, 42, col.panel, 20)
        text(W / 2, 132, 5, 34, col.text, toast_text, {bold = true})
    end
    ov.data = table.concat(ev, "\n")
    if ov.data == "" then ov:remove() else ov:update() end
end

-- ------------------------------------------------------------------ keys
local function skip(dir)
    local now = mp.get_time()
    skip_n = (now - skip_at < 0.9) and skip_n + 1 or 1
    skip_at = now
    mp.commandv("seek", dir * (skip_n > 12 and 300 or skip_n > 5 and 120 or 30), "relative")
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
        elseif k == "back" or k == "up" or k == "down" then open = false; return render()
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
    toast("Volume  " .. percent(step("volume", tonumber(d) or 0, 0, 130) / 100)) end)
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
