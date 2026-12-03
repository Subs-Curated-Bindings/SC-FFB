"""Hands-OFF catalog round 2 (Integrated mode): left/right versions + the spring probed by a push.
"""
import time
import moza
from catalog_lib import pos, watch, report

sdk = moza.Sdk(); sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=0.5) as fb:
        def fresh():
            fb.control(moza.CTRL_RESET); fb.control(moza.CTRL_START); time.sleep(1.2)

        def cond(ix, coef, axes):
            if axes is None:
                fb.condition(ix, coef, duration=600)
            else:
                (a, ang) = axes
                fb._send(moza.CMD_CONDITION, [(moza.VT_UINT, ix), (moza.VT_UINT, 0), (moza.VT_INT, 0),
                         (moza.VT_INT, coef), (moza.VT_INT, coef), (moza.VT_UINT, 10000), (moza.VT_UINT, 10000),
                         (moza.VT_UINT, 0), (moza.VT_UINT, 600)] + [(moza.VT_INT, v) for v in a] +
                         [(moza.VT_UINT, ang), (moza.VT_UINT, ang)])
            fb.effect_op(ix, moza.OP_START)

        def probe(label, t, axis, axes=None):
            fresh(); push = fb.new_effect(moza.FX_CONSTANT, 6)
            c = fb.new_effect(t, 8) if t else None
            if c:
                for _ in range(3):
                    cond(c, 10000, axes); time.sleep(0.2)
            fb.constant(push, 3500, duration=300, axis=axis); fb.effect_op(push, moza.OP_START)
            report(label, watch(1.0, (lambda: cond(c, 10000, axes)) if c else None)[0])

        probe("forward/back push, baseline", None, "y")
        probe("forward/back push vs SPRING 100%", moza.FX_SPRING, "y")
        probe("left/right push, baseline", None, "x")
        probe("left/right push vs damper (as sent now)", moza.FX_DAMPER, "x")
        probe("left/right push vs damper (3 axis INTs, 90 deg)", moza.FX_DAMPER, "x", ((1, 1, 1), 9000))
        probe("left/right push vs spring (3 axis INTs, 90 deg)", moza.FX_SPRING, "x", ((1, 1, 1), 9000))
        probe("forward/back push vs friction 100%", moza.FX_FRICTION, "y")

        # left/right vibration: periodic with the 3-INT axis switch + 90 deg, like the constant needed
        for label, axes, ang in [("sine left/right? bitmask 1 (X)", None, 0),
                                 ("sine left/right? 3 INTs X+Y, 90 deg", (1, 1, 1), 9000)]:
            fresh(); ix = fb.new_effect(moza.FX_SINE, 3)
            head = [(moza.VT_UINT, ix), (moza.VT_INT, 3500), (moza.VT_INT, 0), (moza.VT_UINT, 0), (moza.VT_UINT, 200),
                    (moza.VT_UINT, 1500)]
            tail = ([(moza.VT_UINT, 1)] if axes is None else [(moza.VT_INT, v) for v in axes]) + \
                   [(moza.VT_UINT, ang), (moza.VT_UINT, ang)]
            fb._send(moza.CMD_PERIODIC, head + tail); fb.effect_op(ix, moza.OP_START)
            report(label, *watch(1.5))
finally:
    sdk.shutdown()
