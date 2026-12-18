"""Your own weapons: gun buzz at the real fire rate, cannon kicks, missile mode and missile launches.

Gun feel comes from weapons.json (make_weapons.py, from the game data): real rounds per minute, damage per shot,
energy or ballistic. Guns at or under 300 rpm (cannons, scatterguns, mass drivers) kick once per shot; with
staggered fire on and 2+ of them, the kicks alternate left/right at the combined rate. Charged guns kick on
trigger release. Which side of the ship a gun sits on is NOT in the feed, so the alternation is not mapped to
real hardpoints.
"""
import collections
import ctypes as C
import json
import math
import os
import re

import moza
from common import clamp, log
from telemetry import S

HERE = os.path.dirname(os.path.abspath(__file__))
ENERGY = ("Laser", "Neutron", "Tachyon", "Plasma", "Distortion", "Ion", "EMP")
WEAPONS = json.load(open(os.path.join(HERE, "weapons.json"), encoding="utf-8"))
KICK_RPM = 300      # at or below: one kick per shot; above: a buzz at the real fire rate


def gun_info(name):
    """Game data for a gun by its telemetry name (class name + '_<entity id>'). Unknown guns get a guess."""
    key = re.sub(r"_\d+$", "", name).lower()
    if key in WEAPONS:
        return key, WEAPONS[key]
    size = int(m.group(1)) if (m := re.search(r"_s(\d+)", key)) else 3
    rpm = (1300 if "gatling" in key else 800 if "repeater" in key else 60 if "scatter" in key
           else 40 if "massdriver" in key else 150 if "cannon" in key else 500)
    return key, {"name": name, "size": size, "rpm": rpm, "fire": "charged" if "massdriver" in key else "sequence",
                 "alpha": 30.0 * size, "energy": any(k.lower() in key for k in ENERGY)}


def gun_feel(names):
    """-> (buzz, kick). buzz = {"energy"|"ballistic": (period_ms, strength)} for fast guns: energy = smooth sine,
    ballistic = sharp square, period = the real time between shots. kick = the strongest slow gun:
    {"name", "rpm", "strength", "n" (how many of that gun are firing), "charged", "ballistic"} or None."""
    buzz, kick, count = {}, None, collections.Counter()
    for n in names:
        key, w = gun_info(n)
        count[key] += 1
        fam = "energy" if w["energy"] else "ballistic"
        alpha = max(w["alpha"], 1.0)
        if w["fire"] == "beam" or w["rpm"] > KICK_RPM or w["rpm"] <= 0:
            period = 30 if w["fire"] == "beam" or w["rpm"] <= 0 else max(25, round(60000 / w["rpm"]))
            st = clamp(0.6 + 0.08 * math.log2(alpha / 10) + (0.15 if fam == "ballistic" else 0))
            if st > buzz.get(fam, (0, 0))[1]:
                buzz[fam] = (period, st)
        else:
            st = clamp(0.7 + 0.1 * math.log2(alpha / 100) + (0.1 if fam == "ballistic" else 0), 0.3)
            if not kick or st > kick["strength"]:
                kick = {"key": key, "name": w["name"], "rpm": w["rpm"], "strength": st,
                        "charged": w["fire"] == "charged", "ballistic": fam == "ballistic"}
    if kick:
        kick["n"] = count[kick.pop("key")]
    return buzz, kick


class Trigger:
    """Reads the fire buttons from the joystick Star Citizen sees (Sub: Joystick Gremlin's vJoy), via winmm."""
    class _Info(C.Structure):
        _fields_ = [(f, C.c_uint32) for f in ("dwSize", "dwFlags", "x", "y", "z", "r", "u", "v", "dwButtons",
                                              "dwButtonNumber", "dwPOV", "r1", "r2")]

    def __init__(self, joy):
        self.joy, self.winmm = joy, C.WinDLL("winmm")
        self.x = self.y = 0.0
        self.ok = self.read() is not None
        log(f"trigger: joystick {joy} {'found' if self.ok else 'NOT FOUND (gun effects disabled)'}")

    def read(self):
        info = self._Info(dwSize=C.sizeof(self._Info), dwFlags=0xFF)
        if self.winmm.joyGetPosEx(self.joy, C.byref(info)) != 0:
            return None
        self.x, self.y = (info.x - 32768) / 32768, (info.y - 32768) / 32768   # stick deflection -1..1
        return info.dwButtons


class Guns:
    def __init__(self, args, out, trigger):
        self.args, self.out, self.trigger = args, out, trigger
        self.missile_mode, self.was_pressed, self.next_launch, self.launch_t, self.launch_upd = False, False, 0.0, None, 0.0
        self.armed = False
        self.last_fire_desc = None
        self.next_kick, self.kick_side, self.held_kick = 0.0, 1, None

    def tick(self, now, live, last_refresh):
        args, out, fb, fx = self.args, self.out, self.out.fb, self.out.fx
        # guns: trigger held (read from the joystick the game sees) + powered guns in this seat
        buttons = self.trigger.read() if self.trigger.ok else None
        half = bool(buttons and buttons & (1 << (args.fire_group_button - 1)))
        full = bool(buttons and buttons & (1 << (args.fire_all_button - 1)))
        firing_names = ()
        # every gun not-ready at once = missile mode (the red button). An empty capacitor does NOT show here: the
        # guns stay ready_to_fire, and LIVE sends no capacitor or pip level (Sub 2026-12-02), so it can't be felt
        mm = bool(live and not S.nav and S.guns and not any(g[3] for g in S.guns))
        if mm != self.missile_mode:
            self.missile_mode = mm
            log("missile mode: trigger launches missiles" if mm else "gun mode")
            # subtle confirmation: two light ticks into missile mode, one back to guns (not on menu / seat exit)
            if mm or live:
                st = clamp(args.launch * 0.3)
                out.queue.append((now, st, 40, "y", 1))
                if mm:
                    out.queue.append((now + 0.12, st, 40, "y", 1))
                out.queue.sort(key=lambda q: q[0])
        pressed = half or full
        # Star Citizen launches on RELEASE (hold to lock, let go to fire); the feed has no launch event, so the
        # trigger stays the signal, and only a press that started in missile mode counts
        if pressed and not self.was_pressed:
            self.armed = self.missile_mode
        if self.missile_mode and self.armed and not pressed and self.was_pressed and now >= self.next_launch:
            # missile leaves the rail: a knock back, then the motor's rumble fading over half a second
            log("missile away")
            if fb:
                fb.constant(fx["kick_y"], int(-clamp(args.launch) * 10000), duration=90, axis="y")
                fb.effect_op(fx["kick_y"], moza.OP_START)
                fb.periodic(fx["launch"], int(clamp(args.launch * 0.6) * 10000), period_ms=35, duration=600)
                fb.effect_op(fx["launch"], moza.OP_START)
            self.launch_t, self.next_launch = now, now + 0.3
        self.was_pressed = pressed
        if self.launch_t is not None:
            lt = now - self.launch_t
            if lt < 0.6 and fb and now - self.launch_upd >= 0.05:     # fade update every 50 ms
                self.launch_upd = now
                fb.periodic(fx["launch"], int(clamp(args.launch * 0.6 * (1 - lt / 0.6)) * 10000), period_ms=35,
                            duration=600)       # start=False style update: fade without restarting the wave
            elif lt >= 0.6:
                self.launch_t = None
        if live and not S.nav and (half or full) and not self.missile_mode:   # no guns in nav mode
            powered = [g for g in S.guns if g[1]]
            group = [g for g in powered if g[2]] or powered
            # ready_to_fire false = that gun can't shoot (seen one gun at a time, likely damage): not felt
            firing_names = tuple(g[0] for g in (powered if full else group) if g[3])
        buzz, kick = gun_feel(firing_names) if firing_names else ({}, None)
        desc = (tuple(sorted(buzz.items())), kick and tuple(sorted(kick.items())), S.stagger)
        if desc != self.last_fire_desc:
            if buzz or kick:
                names = ", ".join(sorted(set(gun_info(g)[1]["name"] for g in firing_names)))
                parts = [f"{fam} buzz every {p} ms ({60000 / p:.0f} rpm) at {args.guns * st:.0%}"
                         for fam, (p, st) in sorted(buzz.items())]
                if kick:
                    how = ("on trigger release" if kick["charged"] else
                           f"alternating L/R every {60000 / kick['rpm'] / kick['n']:.0f} ms (staggered)"
                           if S.stagger and kick["n"] > 1 else f"every {60000 / kick['rpm']:.0f} ms")
                    parts.append(f"{kick['name']} x{kick['n']} kick {how} at "
                                 f"{clamp(args.cannons * kick['strength']):.0%}")
                log(f"firing ({'ALL' if full else 'group'}): {names} -> " + "; ".join(parts))
            self.last_fire_desc = desc
        for fam in ("energy", "ballistic"):
            if fam in buzz:
                if not out.on[fam] or now - last_refresh >= 0.24:
                    out.periodic(fam, args.guns * buzz[fam][1], buzz[fam][0])
                out.on[fam] = True
            else:
                out.off(fam)

        if kick and kick["charged"]:
            self.held_kick = kick
        elif kick:
            if now >= self.next_kick:
                self._fire_kick(kick)
                self.kick_side = -self.kick_side
                gap = 60.0 / kick["rpm"] / (kick["n"] if S.stagger and kick["n"] > 1 else 1)
                self.next_kick = max(self.next_kick + gap, now + gap * 0.5) if self.next_kick else now + gap
        else:
            self.next_kick = 0.0
            if self.held_kick and not (half or full):
                self._fire_kick(self.held_kick)   # charged gun: the shot leaves when the trigger is let go
            self.held_kick = None

    def _fire_kick(self, k):
        """Slow guns: one kick per shot. Staggered + 2 or more: alternate roll left/right at the combined rate;
        otherwise all fire together = one harder kick BACK (recoil; positive = forward on the AB6)."""
        fb, fx = self.out.fb, self.out.fx
        side = self.kick_side
        st = clamp(self.args.cannons * k["strength"] * (1.0 if S.stagger else min(1.3, math.sqrt(k["n"]))))
        ms = 60 if k["ballistic"] else 50   # 45 ms felt nothing ONLY because the axis was wrong; 100-120 ms at 81% shoved the aim (Sub, Titan, 2026-12-02)
        if fb:
            if S.stagger and k["n"] > 1:
                fb.constant(fx["kick_x"], int(side * st * 10000), duration=ms, axis="x")
                fb.effect_op(fx["kick_x"], moza.OP_START)
            else:
                fb.constant(fx["kick_y"], int(-st * 10000), duration=ms, axis="y")
                fb.effect_op(fx["kick_y"], moza.OP_START)
