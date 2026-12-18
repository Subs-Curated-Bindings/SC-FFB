"use strict";
// Your own weapons: gun buzz at the real fire rate, cannon kicks, missile mode and missile launches. Port of guns.py.
//
// Gun feel comes from weapons.json (make_weapons.py, from the game data): real rounds per minute, damage per shot,
// energy or ballistic. Guns at or under 300 rpm (cannons, scatterguns, mass drivers) kick once per shot; with
// staggered fire on and 2+ of them, the kicks alternate left/right at the combined rate. Charged guns kick on
// trigger release. Which side of the ship a gun sits on is NOT in the feed, so the alternation is not mapped to
// real hardpoints.
const fs = require("fs");
const path = require("path");
const moza = require("./moza.cjs");
const { clamp, log } = require("./common.cjs");
const { S } = require("./telemetry.cjs");
const { fixed, pct, round, pyMax, pyMin } = require("./py.cjs");

const ENERGY = ["Laser", "Neutron", "Tachyon", "Plasma", "Distortion", "Ion", "EMP"];
const KICK_RPM = 300; // at or below: one kick per shot; above: a buzz at the real fire rate

/** weapons.json lives at the repo root (shared with the Python bridge); the installer puts it in resources/. */
function weaponsPath() {
  const candidates = [path.join(__dirname, "..", "..", "weapons.json")];
  if (process.resourcesPath) candidates.unshift(path.join(process.resourcesPath, "weapons.json"));
  return candidates.find((p) => fs.existsSync(p)) || candidates[candidates.length - 1];
}
const WEAPONS = JSON.parse(fs.readFileSync(weaponsPath(), "utf8"));

/** Game data for a gun by its telemetry name (class name + '_<entity id>'). Unknown guns get a guess. */
function gunInfo(name) {
  const key = name.replace(/_\d+$/, "").toLowerCase();
  if (Object.prototype.hasOwnProperty.call(WEAPONS, key)) return [key, WEAPONS[key]];
  const m = key.match(/_s(\d+)/);
  const size = m ? parseInt(m[1], 10) : 3;
  const rpm = key.includes("gatling") ? 1300 : key.includes("repeater") ? 800 : key.includes("scatter") ? 60
    : key.includes("massdriver") ? 40 : key.includes("cannon") ? 150 : 500;
  return [key, {
    name, size, rpm, fire: key.includes("massdriver") ? "charged" : "sequence",
    alpha: 30.0 * size, energy: ENERGY.some((k) => key.includes(k.toLowerCase())),
  }];
}

/** -> [buzz, kick]. buzz = {"energy"|"ballistic": [period_ms, strength]} for fast guns: energy = smooth sine,
 *  ballistic = sharp square, period = the real time between shots. kick = the strongest slow gun:
 *  {name, rpm, strength, n (how many of that gun are firing), charged, ballistic} or null. */
function gunFeel(names) {
  const buzz = {}, count = {};
  let kick = null;
  for (const n of names) {
    const [key, w] = gunInfo(n);
    count[key] = (count[key] || 0) + 1;
    const fam = w.energy ? "energy" : "ballistic";
    const alpha = pyMax(w.alpha, 1.0);
    if (w.fire === "beam" || w.rpm > KICK_RPM || w.rpm <= 0) {
      const period = w.fire === "beam" || w.rpm <= 0 ? 30 : pyMax(25, round(60000 / w.rpm));
      const st = clamp(0.6 + 0.08 * Math.log2(alpha / 10) + (fam === "ballistic" ? 0.15 : 0));
      if (st > (buzz[fam] || [0, 0])[1]) buzz[fam] = [period, st];
    } else {
      const st = clamp(0.7 + 0.1 * Math.log2(alpha / 100) + (fam === "ballistic" ? 0.1 : 0), 0.3);
      if (!kick || st > kick.strength) {
        kick = { key, name: w.name, rpm: w.rpm, strength: st, charged: w.fire === "charged", ballistic: fam === "ballistic" };
      }
    }
  }
  if (kick) {
    kick.n = count[kick.key];
    delete kick.key;
  }
  return [buzz, kick];
}

/** Python's sorted(d.items()) for the change check: a stable string of the same content. */
const sortedItems = (d) => JSON.stringify(Object.keys(d).sort().map((k) => [k, d[k]]));

/** Reads the fire buttons from the joystick Star Citizen sees (Sub: Joystick Gremlin's vJoy), via winmm. */
class Trigger {
  constructor(joy) {
    this.joy = joy;
    this.x = this.y = 0.0;
    this.joyGetPosEx = winmm().joyGetPosEx;
    this.ok = this.read() !== null;
    log(`trigger: joystick ${joy} ${this.ok ? "found" : "NOT FOUND (gun effects disabled)"}`);
  }

  read() {
    const info = { dwSize: 52, dwFlags: 0xff, x: 0, y: 0, z: 0, r: 0, u: 0, v: 0, dwButtons: 0, dwButtonNumber: 0, dwPOV: 0, r1: 0, r2: 0 };
    if (this.joyGetPosEx(this.joy, info) !== 0) return null;
    this.x = (info.x - 32768) / 32768; // stick deflection -1..1
    this.y = (info.y - 32768) / 32768;
    return info.dwButtons;
  }
}

let WINMM = null;
/** joyGetPosEx from winmm.dll (also used by the settings window's "press your trigger"). */
function winmm() {
  if (WINMM) return WINMM;
  const koffi = require("koffi");
  const lib = koffi.load("winmm.dll");
  const fields = {};
  for (const f of ["dwSize", "dwFlags", "x", "y", "z", "r", "u", "v", "dwButtons", "dwButtonNumber", "dwPOV", "r1", "r2"]) fields[f] = "uint32";
  koffi.struct("JOYINFOEX", fields);
  WINMM = { joyGetPosEx: lib.func("uint32 __stdcall joyGetPosEx(uint32 id, _Inout_ JOYINFOEX *info)") };
  return WINMM;
}

class Guns {
  constructor(args, out, trigger) {
    this.args = args; this.out = out; this.trigger = trigger;
    this.missile_mode = false; this.was_pressed = false; this.armed = false; this.next_launch = 0.0; this.launch_t = null; this.launch_upd = 0.0;
    this.last_fire_desc = null;
    this.next_kick = 0.0; this.kick_side = 1; this.held_kick = null;
  }

  tick(now, live, lastRefresh) {
    const args = this.args, out = this.out, fb = out.fb, fx = out.fx;
    // guns: trigger held (read from the joystick the game sees) + powered guns in this seat
    const buttons = this.trigger.ok ? this.trigger.read() : null;
    const half = !!(buttons && buttons & (1 << (args.fire_group_button - 1)));
    const full = !!(buttons && buttons & (1 << (args.fire_all_button - 1)));
    let firingNames = [];
    // every gun not-ready at once = missile mode (the red button). An empty capacitor does NOT show here: the
    // guns stay ready_to_fire, and LIVE sends no capacitor or pip level (Sub 2026-12-02), so it can't be felt
    const mm = !!(live && !S.nav && S.guns.length && !S.guns.some((g) => g[3]));
    if (mm !== this.missile_mode) {
      this.missile_mode = mm;
      log(mm ? "missile mode: trigger launches missiles" : "gun mode");
      // a subtle confirmation on the stick (Sub 2026-12-18: switching gave no feedback): two light ticks into
      // missile mode, one back to guns. Not when a menu or leaving the seat ends it.
      if (mm || live) {
        const st = clamp(args.launch * 0.3);
        out.queue.push([now, st, 40, "y", 1]);
        if (mm) out.queue.push([now + 0.12, st, 40, "y", 1]);
        out.queue.sort((a, b) => a[0] - b[0]);
      }
    }
    const pressed = half || full;
    // Star Citizen launches on RELEASE: hold the trigger to lock, let go to fire (Sub 2026-12-18: the launch felt on
    // the pull, the missile left on the release). The feed has no missile count or launch event (5.0 schema), so the
    // trigger stays the only signal; only a press that started in missile mode counts.
    if (pressed && !this.was_pressed) this.armed = this.missile_mode;
    if (this.missile_mode && this.armed && !pressed && this.was_pressed && now >= this.next_launch) {
      // missile leaves the rail: a knock back, then the motor's rumble fading over half a second
      log("missile away");
      if (fb) {
        fb.constant(fx.kick_y, Math.trunc(-clamp(args.launch) * 10000), { duration: 90, axis: "y" });
        fb.effect_op(fx.kick_y, moza.OP_START);
        fb.periodic(fx.launch, Math.trunc(clamp(args.launch * 0.6) * 10000), { period_ms: 35, duration: 600 });
        fb.effect_op(fx.launch, moza.OP_START);
      }
      this.launch_t = now; this.next_launch = now + 0.3;
    }
    this.was_pressed = pressed;
    if (this.launch_t !== null) {
      const lt = now - this.launch_t;
      if (lt < 0.6 && fb && now - this.launch_upd >= 0.05) { // fade update every 50 ms
        this.launch_upd = now;
        fb.periodic(fx.launch, Math.trunc(clamp(args.launch * 0.6 * (1 - lt / 0.6)) * 10000),
          { period_ms: 35, duration: 600 }); // start=False style update: fade without restarting the wave
      } else if (lt >= 0.6) {
        this.launch_t = null;
      }
    }
    if (live && !S.nav && (half || full) && !this.missile_mode) { // no guns in nav mode
      const powered = S.guns.filter((g) => g[1]);
      const inGroup = powered.filter((g) => g[2]);
      const group = inGroup.length ? inGroup : powered;
      // ready_to_fire false = that gun can't shoot (seen one gun at a time, likely damage): not felt
      firingNames = (full ? powered : group).filter((g) => g[3]).map((g) => g[0]);
    }
    const [buzz, kick] = firingNames.length ? gunFeel(firingNames) : [{}, null];
    const desc = `${sortedItems(buzz)}|${kick ? sortedItems(kick) : "None"}|${S.stagger}`;
    if (desc !== this.last_fire_desc) {
      if (Object.keys(buzz).length || kick) {
        const names = [...new Set(firingNames.map((g) => gunInfo(g)[1].name))].sort().join(", ");
        const parts = Object.keys(buzz).sort().map((fam) => {
          const [p, st] = buzz[fam];
          return `${fam} buzz every ${p} ms (${fixed(60000 / p, 0)} rpm) at ${pct(args.guns * st)}`;
        });
        if (kick) {
          const how = kick.charged ? "on trigger release"
            : S.stagger && kick.n > 1 ? `alternating L/R every ${fixed(60000 / kick.rpm / kick.n, 0)} ms (staggered)`
              : `every ${fixed(60000 / kick.rpm, 0)} ms`;
          parts.push(`${kick.name} x${kick.n} kick ${how} at ${pct(clamp(args.cannons * kick.strength))}`);
        }
        log(`firing (${full ? "ALL" : "group"}): ${names} -> ` + parts.join("; "));
      }
      this.last_fire_desc = desc;
    }
    for (const fam of ["energy", "ballistic"]) {
      if (buzz[fam]) {
        if (!out.on[fam] || now - lastRefresh >= 0.24) out.periodic(fam, args.guns * buzz[fam][1], buzz[fam][0]);
        out.on[fam] = true;
      } else {
        out.off(fam);
      }
    }

    if (kick && kick.charged) {
      this.held_kick = kick;
    } else if (kick) {
      if (now >= this.next_kick) {
        this._fireKick(kick);
        this.kick_side = -this.kick_side;
        const gap = 60.0 / kick.rpm / (S.stagger && kick.n > 1 ? kick.n : 1);
        this.next_kick = this.next_kick ? pyMax(this.next_kick + gap, now + gap * 0.5) : now + gap;
      }
    } else {
      this.next_kick = 0.0;
      if (this.held_kick && !(half || full)) this._fireKick(this.held_kick); // charged gun: the shot leaves when the trigger is let go
      this.held_kick = null;
    }
  }

  /** Slow guns: one kick per shot. Staggered + 2 or more: alternate roll left/right at the combined rate;
   *  otherwise all fire together = one harder kick BACK (recoil; positive = forward on the AB6). */
  _fireKick(k) {
    const fb = this.out.fb, fx = this.out.fx;
    const side = this.kick_side;
    const st = clamp(this.args.cannons * k.strength * (S.stagger ? 1.0 : pyMin(1.3, Math.sqrt(k.n))));
    const ms = k.ballistic ? 60 : 50; // 45 ms felt nothing ONLY because the axis was wrong; 100-120 ms at 81% shoved the aim (Sub, Titan, 2026-12-02)
    if (fb) {
      if (S.stagger && k.n > 1) {
        fb.constant(fx.kick_x, Math.trunc(side * st * 10000), { duration: ms, axis: "x" });
        fb.effect_op(fx.kick_x, moza.OP_START);
      } else {
        fb.constant(fx.kick_y, Math.trunc(-st * 10000), { duration: ms, axis: "y" });
        fb.effect_op(fx.kick_y, moza.OP_START);
      }
    }
  }
}

module.exports = { Guns, Trigger, gunInfo, gunFeel, winmm, WEAPONS };
