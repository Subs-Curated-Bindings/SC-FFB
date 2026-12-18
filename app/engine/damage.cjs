"use strict";
// Taking damage: jolts while under fire, impacts, being destroyed, missile warnings and missile strikes.
// Port of damage.py.
//
// LIVE has no hull or shield levels (5.0 adds them). We have the HIT annunciator (MAJOR_FLASHING for the whole time you
// take fire, bursts of 1-3 s, and on near misses), the MISL annunciator (MINOR_ON = lock, MAJOR_* = incoming) and pilot
// health (0 when the ship is destroyed, with shld/thr going OFF at the same frame). Seen in a Pirate Swarm 2026-12-02.
// Missile struck you = the MISL warning stops flashing on the same frame the HIT warning is on (23:12:15: misl
// MAJOR_FLASHING -> NOMINAL with hit flashing, G 0 -> 2.1, thr went MINOR_ON). But a strike does not always flash HIT:
// 2026-12-03 10:05:30 (Sub, live) the warning ended with no HIT at all and the thrusters went damaged (thr MINOR_ON) on
// the same second. So when the warning ends without HIT, wait up to 1 s for HIT or a new damage light (thr / pwr / cool
// going MINOR) before calling it dodged.
const moza = require("./moza.cjs");
const { clamp, log } = require("./common.cjs");
const { S, inQt } = require("./telemetry.cjs");
const { random, fixed, pyMax, pyMin } = require("./py.cjs");

class Damage {
  constructor(args, out) {
    this.args = args; this.out = out;
    this.was_hit = false; this.next_jolt = 0.0; this.last_missile = 0; this.next_pulse = 0.0; this.last_health = 100.0;
    this.next_impact = 0.0; this.last_live = 0.0; this.hit_t = 0.0;
    this.missile = 0;
    this.pending = null; this.dmg_base = {}; // missile warning ended, not decided yet
  }

  tick(now, live, fresh) {
    const args = this.args, out = this.out, fb = out.fb, fx = out.fx;
    out.runQueue(now); // queued knocks of a tumble / flare pops / chaff stages

    const takingFire = !!(live && S.hit);
    if (takingFire && !this.was_hit) {
      out.jolt(args.hits * 1.3, 90); // first hit of a burst lands hardest
      this.next_jolt = now + random.uniform(0.08, 0.2);
      log("taking fire");
    } else if (takingFire && now >= this.next_jolt) {
      out.jolt(args.hits * random.uniform(0.4, 1.0), random.randint(40, 70));
      this.next_jolt = now + random.uniform(0.09, 0.26);
    }
    this.was_hit = takingFire;

    // impact: hitting something spikes the G meter far past anything flight can make (1143 G on the C2
    // ground strike; flying tops out near the ship's G limit, ~15-19)
    if (live && S.g_impact > pyMax(30.0, 2 * S.g_max) && now >= this.next_impact && !inQt(now)) {
      log(`IMPACT: ${fixed(S.g, 0)} G`);
      out.jolt(args.crash * pyMin(1.0, 0.6 + S.g / 300), 180);
      this.next_impact = now + 0.5;
    }
    if (live) this.last_live = now;

    // destroyed: pilot health drops to 0 while flying (the ship can already be gone from the feed)
    if (fresh && now - this.last_live < 1.5 && this.last_health > 0 && S.health <= 0) {
      log("DESTROYED: tumble");
      // a slow, heavy shake on both axes (60 ms period throws the stick; 30 ms only buzzed it) plus a
      // tumble: 6 knocks back and forth on alternating axes, the first one huge, fading over ~1.2 s
      if (fb) {
        for (const [name, ang] of [["crash", moza.ANGLE_PITCH], ["crash_x", moza.ANGLE_ROLL]]) {
          fb.periodic(fx[name], Math.trunc(clamp(args.crash * 0.8) * 10000), { period_ms: 60, duration: 1200, angle: ang });
          fb.effect_op(fx[name], moza.OP_START);
        }
      }
      let axis = random.choice(["x", "y"]), sign = random.choice([-1, 1]);
      [[0, 1.0, 250], [0.25, 0.85, 160], [0.42, 0.7, 140], [0.6, 0.6, 120], [0.82, 0.45, 110], [1.05, 0.3, 100]]
        .forEach(([dt, fade, ms], k) => {
          out.queue.push([now + dt, args.crash * fade, ms, axis, sign]);
          axis = axis === "x" ? "y" : "x";
          sign = k % 2 ? -sign : sign;
        });
    }
    if (fresh) this.last_health = S.health;

    // an incoming missile ends: struck if HIT is on at that moment (or just was), otherwise dodged
    if (S.hit) this.hit_t = now;
    this.missile = live ? S.missile : 0;
    if (this.last_missile === 2 && this.missile !== 2 && live) {
      if (now - this.hit_t < 0.4) {
        this._strike(now, "HIT light");
      } else {
        this.pending = now;
        this.dmg_base = { thr: S.thr, pwr: S.pwr, cool: S.cool };
      }
    }
    if (this.pending !== null) {
      const newDmg = Object.entries(this.dmg_base)
        .filter(([k, was]) => S[k].startsWith("MINOR") && !was.startsWith("MINOR")).map(([k]) => k);
      if (!live) {
        this.pending = null; // destroyed / left: the tumble covers it
      } else if (S.hit || newDmg.length) {
        this._strike(now, S.hit ? "HIT light" : `${newDmg[0]} damaged`);
      } else if (now - this.pending > 1.0) {
        log("missile dodged");
        this.pending = null;
      }
    }
  }

  _strike(now, why) {
    const args = this.args, out = this.out, fb = out.fb, fx = out.fx;
    this.pending = null;
    log(`MISSILE STRIKE (${why})`);
    let axis = random.choice(["x", "y"]), sign = random.choice([-1, 1]);
    for (const [dt, fade, ms] of [[0, 1.0, 220], [0.22, 0.55, 140], [0.4, 0.3, 110]]) {
      out.queue.push([now + dt, args.missile_hit * fade, ms, axis, sign]);
      axis = axis === "x" ? "y" : "x";
      sign = -sign;
    }
    if (fb) {
      for (const [name, ang] of [["crash", moza.ANGLE_PITCH], ["crash_x", moza.ANGLE_ROLL]]) {
        fb.periodic(fx[name], Math.trunc(clamp(args.missile_hit * 0.6) * 10000), { period_ms: 60, duration: 700, angle: ang });
        fb.effect_op(fx[name], moza.OP_START);
      }
    }
  }

  /** Missile warning: slow pulses on lock, fast on incoming. Runs after countermeasures (original order). */
  warning(now) {
    const args = this.args, fb = this.out.fb, fx = this.out.fx, missile = this.missile;
    if (missile !== this.last_missile) {
      log({ 0: "missile warning clear", 1: "missile LOCK", 2: "missile INCOMING" }[missile]);
      this.last_missile = missile; this.next_pulse = now;
    }
    if (missile && now >= this.next_pulse) {
      if (fb) {
        fb.periodic(fx.warn, Math.trunc(clamp(args.missile * (missile === 2 ? 1.0 : 0.6)) * 10000),
          { period_ms: 50, duration: missile === 2 ? 150 : 120 });
        fb.effect_op(fx.warn, moza.OP_START);
      }
      this.next_pulse = now + (missile === 2 ? 0.35 : 0.9);
    }
  }
}

module.exports = { Damage };
