"""Countermeasures: flare (decoy) pops and the three stages of a chaff (noise) launch.

weapons.countermeasures gives the decoy and noise counts; a count dropping = one launched. A 25 ms buzz for 0.12 s
was not felt (Sub 2026-12-02), so these are knocks.
"""
import random

import moza
from common import clamp, log
from telemetry import S


class Countermeasures:
    def __init__(self, args, out):
        self.args, self.out = args, out
        self.last_cm = {}
        self.chaff_t, self.chaff_upd, self.chaff_on, self.cloud_t = None, 0.0, False, None

    def tick(self, now, live):
        args, out, fb, fx = self.args, self.out, self.out.fb, self.out.fx
        if live:
            for typ, left in S.cm.items():
                if typ in self.last_cm and left < self.last_cm[typ]:
                    log(f"{'flare (decoy)' if typ == 1 else 'chaff (noise)'} launched ({left} left)")
                    if typ == 1:     # flares: three quick pops, back and forth
                        for k, (dt, fade) in enumerate(((0, 1.0), (.09, .8), (.18, .6))):
                            out.queue.append((now + dt, args.flares * fade, 50, "y", -1 if k % 2 == 0 else 1))
                    else:            # chaff: eject thump now, flight blast +0.6 s, cloud bursting +2.0 s
                        # The blast is timed from quiet AC recordings (bang +0.7-0.8 s after the count drops). The
                        # cloud was NOT: the recordings put its sound at +2.8 s, which felt late; Sub picked +2.0
                        # by feel from a 1.2/1.6/2.0/2.4 s trial (2026-12-03). Likely the vibration needs a beat to
                        # build, plus the recorder's unmeasured start-up delay.
                        out.queue.append((now, args.flares * 0.6, 80, "y", -1))
                        self.chaff_t, self.chaff_on, self.cloud_t = now + 0.6, False, now + 2.0
        if self.chaff_t and now >= self.chaff_t and fb:
            ct = now - self.chaff_t
            if not self.chaff_on:         # blast: a knock + both axes rumbling
                self.chaff_on = True
                out.queue.append((now, args.flares * 1.2, 130, random.choice(("x", "y")), random.choice((-1, 1))))
                for name, ang in (("flare", moza.ANGLE_ROLL), ("chaff_y", moza.ANGLE_PITCH)):
                    fb.periodic(fx[name], int(clamp(args.flares) * 10000), period_ms=45, duration=1400, angle=ang)
                    fb.effect_op(fx[name], moza.OP_START)
                self.chaff_upd = now
            elif ct < 1.3 and now - self.chaff_upd >= 0.05:    # fade over 1.3 s without restarting the wave
                for name, ang in (("flare", moza.ANGLE_ROLL), ("chaff_y", moza.ANGLE_PITCH)):
                    fb.periodic(fx[name], int(clamp(args.flares * (1 - ct / 1.3) ** 1.5) * 10000), period_ms=45,
                                duration=1400, angle=ang)
                self.chaff_upd = now
            elif ct >= 1.3:
                self.chaff_t, self.chaff_on = None, False
        if self.cloud_t and now >= self.cloud_t:       # the cloud bursts: a soft wide whoomph on both axes
            self.cloud_t = None
            out.queue.append((now, args.flares * 0.9, 120, random.choice(("x", "y")), random.choice((-1, 1))))
            if fb:
                for name, ang in (("flare", moza.ANGLE_ROLL), ("chaff_y", moza.ANGLE_PITCH)):
                    fb.periodic(fx[name], int(clamp(args.flares * 0.8) * 10000), period_ms=70, duration=450,
                                angle=ang)
                    fb.effect_op(fx[name], moza.OP_START)
        self.last_cm = dict(S.cm) if live else {}
