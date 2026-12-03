"use strict";
// Countermeasures: flare (decoy) pops and the three stages of a chaff (noise) launch. Port of countermeasures.py.
//
// weapons.countermeasures gives the decoy and noise counts; a count dropping = one launched. A 25 ms buzz for 0.12 s
// was not felt (Sub 2026-12-02), so these are knocks.
const moza = require("./moza.cjs");
const { clamp, log } = require("./common.cjs");
const { S } = require("./telemetry.cjs");
const { random } = require("./py.cjs");

class Countermeasures {
  constructor(args, out) {
    this.args = args; this.out = out;
    this.last_cm = new Map();
    this.chaff_t = null; this.chaff_upd = 0.0; this.chaff_on = false; this.cloud_t = null;
  }

  tick(now, live) {
    const args = this.args, out = this.out, fb = out.fb, fx = out.fx;
    if (live) {
      for (const [typ, left] of S.cm) {
        if (this.last_cm.has(typ) && left < this.last_cm.get(typ)) {
          log(`${typ === 1 ? "flare (decoy)" : "chaff (noise)"} launched (${left} left)`);
          if (typ === 1) { // flares: three quick pops, back and forth
            [[0, 1.0], [0.09, 0.8], [0.18, 0.6]].forEach(([dt, fade], k) => {
              out.queue.push([now + dt, args.flares * fade, 50, "y", k % 2 === 0 ? -1 : 1]);
            });
          } else { // chaff: eject thump now, flight blast +0.6 s, cloud bursting +2.0 s
            // The blast is timed from quiet AC recordings (bang +0.7-0.8 s after the count drops). The
            // cloud was NOT: the recordings put its sound at +2.8 s, which felt late; Sub picked +2.0
            // by feel from a 1.2/1.6/2.0/2.4 s trial (2026-12-03). Likely the vibration needs a beat to
            // build, plus the recorder's unmeasured start-up delay.
            out.queue.push([now, args.flares * 0.6, 80, "y", -1]);
            this.chaff_t = now + 0.6; this.chaff_on = false; this.cloud_t = now + 2.0;
          }
        }
      }
    }
    if (this.chaff_t && now >= this.chaff_t && fb) {
      const ct = now - this.chaff_t;
      if (!this.chaff_on) { // blast: a knock + both axes rumbling
        this.chaff_on = true;
        out.queue.push([now, args.flares * 1.2, 130, random.choice(["x", "y"]), random.choice([-1, 1])]);
        for (const [name, ang] of [["flare", moza.ANGLE_ROLL], ["chaff_y", moza.ANGLE_PITCH]]) {
          fb.periodic(fx[name], Math.trunc(clamp(args.flares) * 10000), { period_ms: 45, duration: 1400, angle: ang });
          fb.effect_op(fx[name], moza.OP_START);
        }
        this.chaff_upd = now;
      } else if (ct < 1.3 && now - this.chaff_upd >= 0.05) { // fade over 1.3 s without restarting the wave
        for (const [name, ang] of [["flare", moza.ANGLE_ROLL], ["chaff_y", moza.ANGLE_PITCH]]) {
          fb.periodic(fx[name], Math.trunc(clamp(args.flares * (1 - ct / 1.3) ** 1.5) * 10000),
            { period_ms: 45, duration: 1400, angle: ang });
        }
        this.chaff_upd = now;
      } else if (ct >= 1.3) {
        this.chaff_t = null; this.chaff_on = false;
      }
    }
    if (this.cloud_t && now >= this.cloud_t) { // the cloud bursts: a soft wide whoomph on both axes
      this.cloud_t = null;
      out.queue.push([now, args.flares * 0.9, 120, random.choice(["x", "y"]), random.choice([-1, 1])]);
      if (fb) {
        for (const [name, ang] of [["flare", moza.ANGLE_ROLL], ["chaff_y", moza.ANGLE_PITCH]]) {
          fb.periodic(fx[name], Math.trunc(clamp(args.flares * 0.8) * 10000), { period_ms: 70, duration: 450, angle: ang });
          fb.effect_op(fx[name], moza.OP_START);
        }
      }
    }
    this.last_cm = live ? new Map(S.cm) : new Map();
  }
}

module.exports = { Countermeasures };
