"""Taking damage: jolts while under fire, impacts, being destroyed, missile warnings and missile strikes.

LIVE has no hull or shield levels (5.0 adds them). We have the HIT annunciator (MAJOR_FLASHING for the whole time you
take fire, bursts of 1-3 s, and on near misses), the MISL annunciator (MINOR_ON = lock, MAJOR_* = incoming) and pilot
health (0 when the ship is destroyed, with shld/thr going OFF at the same frame). Seen in a Pirate Swarm 2026-12-02.
Missile struck you = the MISL warning stops flashing on the same frame the HIT warning is on (23:12:15: misl
MAJOR_FLASHING -> NOMINAL with hit flashing, G 0 -> 2.1, thr went MINOR_ON). But a strike does not always flash HIT:
2026-12-03 10:05:30 (Sub, live) the warning ended with no HIT at all and the thrusters went damaged (thr MINOR_ON) on
the same second. So when the warning ends without HIT, wait up to 1 s for HIT or a new damage light (thr / pwr / cool
going MINOR) before calling it dodged.
"""
import random

import moza
from common import clamp, log
from telemetry import S, in_qt


class Damage:
    def __init__(self, args, out):
        self.args, self.out = args, out
        self.was_hit, self.next_jolt, self.last_missile, self.next_pulse, self.last_health = False, 0.0, 0, 0.0, 100.0
        self.next_impact, self.last_live, self.hit_t = 0.0, 0.0, 0.0
        self.missile = 0
        self.pending, self.dmg_base = None, {}     # missile warning ended, not decided yet

    def tick(self, now, live, fresh):
        args, out, fb, fx = self.args, self.out, self.out.fb, self.out.fx
        out.run_queue(now)              # queued knocks of a tumble / flare pops / chaff stages

        taking_fire = live and S.hit
        if taking_fire and not self.was_hit:
            out.jolt(args.hits * 1.3, 90)                       # first hit of a burst lands hardest
            self.next_jolt = now + random.uniform(0.08, 0.2)
            log("taking fire")
        elif taking_fire and now >= self.next_jolt:
            out.jolt(args.hits * random.uniform(0.4, 1.0), random.randint(40, 70))
            self.next_jolt = now + random.uniform(0.09, 0.26)
        self.was_hit = taking_fire

        # impact: hitting something spikes the G meter far past anything flight can make (1143 G on the C2
        # ground strike; flying tops out near the ship's G limit, ~15-19)
        if live and S.g_impact > max(30.0, 2 * S.g_max) and now >= self.next_impact and not in_qt(now):
            log(f"IMPACT: {S.g:.0f} G")
            out.jolt(args.crash * min(1.0, 0.6 + S.g / 300), 180)
            self.next_impact = now + 0.5
        if live:
            self.last_live = now

        # destroyed: pilot health drops to 0 while flying (the ship can already be gone from the feed)
        if fresh and now - self.last_live < 1.5 and self.last_health > 0 and S.health <= 0:
            log("DESTROYED: tumble")
            # a slow, heavy shake on both axes (60 ms period throws the stick; 30 ms only buzzed it) plus a
            # tumble: 6 knocks back and forth on alternating axes, the first one huge, fading over ~1.2 s
            if fb:
                for name, ang in (("crash", moza.ANGLE_PITCH), ("crash_x", moza.ANGLE_ROLL)):
                    fb.periodic(fx[name], int(clamp(args.crash * 0.8) * 10000), period_ms=60, duration=1200,
                                angle=ang)
                    fb.effect_op(fx[name], moza.OP_START)
            axis, sign = random.choice(("x", "y")), random.choice((-1, 1))
            for k, (dt, fade, ms) in enumerate(((0, 1.0, 250), (.25, .85, 160), (.42, .7, 140), (.6, .6, 120),
                                                (.82, .45, 110), (1.05, .3, 100))):
                out.queue.append((now + dt, args.crash * fade, ms, axis, sign))
                axis, sign = ("y" if axis == "x" else "x"), -sign if k % 2 else sign
        if fresh:
            self.last_health = S.health

        # an incoming missile ends: struck if HIT is on at that moment (or just was), otherwise dodged
        if S.hit:
            self.hit_t = now
        self.missile = S.missile if live else 0
        if self.last_missile == 2 and self.missile != 2 and live:
            if now - self.hit_t < 0.4:
                self._strike(now, "HIT light")
            else:
                self.pending, self.dmg_base = now, {k: getattr(S, k) for k in ("thr", "pwr", "cool")}
        if self.pending is not None:
            new_dmg = [k for k, was in self.dmg_base.items()
                       if getattr(S, k).startswith("MINOR") and not was.startswith("MINOR")]
            if not live:
                self.pending = None                          # destroyed / left: the tumble covers it
            elif S.hit or new_dmg:
                self._strike(now, "HIT light" if S.hit else f"{new_dmg[0]} damaged")
            elif now - self.pending > 1.0:
                log("missile dodged")
                self.pending = None

    def _strike(self, now, why):
        args, out, fb, fx = self.args, self.out, self.out.fb, self.out.fx
        self.pending = None
        log(f"MISSILE STRIKE ({why})")
        axis, sign = random.choice(("x", "y")), random.choice((-1, 1))
        for dt, fade, ms in ((0, 1.0, 220), (.22, .55, 140), (.4, .3, 110)):
            out.queue.append((now + dt, args.missile_hit * fade, ms, axis, sign))
            axis, sign = ("y" if axis == "x" else "x"), -sign
        if fb:
            for name, ang in (("crash", moza.ANGLE_PITCH), ("crash_x", moza.ANGLE_ROLL)):
                fb.periodic(fx[name], int(clamp(args.missile_hit * 0.6) * 10000), period_ms=60,
                            duration=700, angle=ang)
                fb.effect_op(fx[name], moza.OP_START)

    def warning(self, now):
        """Missile warning: slow pulses on lock, fast on incoming. Runs after countermeasures (original order)."""
        args, fb, fx, missile = self.args, self.out.fb, self.out.fx, self.missile
        if missile != self.last_missile:
            log({0: "missile warning clear", 1: "missile LOCK", 2: "missile INCOMING"}[missile])
            self.last_missile, self.next_pulse = missile, now
        if missile and now >= self.next_pulse:
            if fb:
                fb.periodic(fx["warn"], int(clamp(args.missile * (1.0 if missile == 2 else 0.6)) * 10000),
                            period_ms=50, duration=150 if missile == 2 else 120)
                fb.effect_op(fx["warn"], moza.OP_START)
            self.next_pulse = now + (0.35 if missile == 2 else 0.9)
