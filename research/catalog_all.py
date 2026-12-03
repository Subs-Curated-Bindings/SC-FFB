"""Hands-OFF full map: every MOZA effect on both axes with the right direction angle (0 = forward/back,
90 deg = left/right; found 2026-12-02). Prints one line per effect per axis. Run once per FFB mode.
usage: python catalog_all.py       Nobody touches the stick. Always ends with stop-all.
"""
import time
import moza
from catalog_lib import watch

AXES = [("forward/back", "y", 0, 1), ("left/right", "x", 9000, 0)]   # label, constant axis, angle, pos index
rows = []
sdk = moza.Sdk(); sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=0.5) as fb:
        def fresh():
            fb.control(moza.CTRL_RESET); fb.control(moza.CTRL_START); time.sleep(1.0)

        def periodic(ix, mag, period, dur, ang, offset=0):
            fb._send(moza.CMD_PERIODIC, [(moza.VT_UINT, ix), (moza.VT_INT, mag), (moza.VT_INT, offset), (moza.VT_UINT, 0),
                     (moza.VT_UINT, period), (moza.VT_UINT, dur), (moza.VT_UINT, 7), (moza.VT_UINT, ang), (moza.VT_UINT, ang)])
            fb.effect_op(ix, moza.OP_START)

        def condition(ix, coef, ang, center=0):
            fb._send(moza.CMD_CONDITION, [(moza.VT_UINT, ix), (moza.VT_UINT, 0), (moza.VT_INT, center), (moza.VT_INT, coef),
                     (moza.VT_INT, coef), (moza.VT_UINT, 10000), (moza.VT_UINT, 10000), (moza.VT_UINT, 0), (moza.VT_UINT, 600),
                     (moza.VT_UINT, 7), (moza.VT_UINT, ang), (moza.VT_UINT, ang)])
            fb.effect_op(ix, moza.OP_START)

        for label, ax, ang, k in AXES:
            res = {}
            fresh(); ix = fb.new_effect(moza.FX_CONSTANT, 6)
            fb.constant(ix, 3500, duration=1000, axis=ax); fb.effect_op(ix, moza.OP_START)
            res["push 35%"] = watch(1.2)[0][k]
            for name, t in [("sine", moza.FX_SINE), ("square", moza.FX_SQUARE), ("saw up", 6), ("saw down", 7)]:
                fresh(); ix = fb.new_effect(t, 3); periodic(ix, 3500, 200, 1200, ang)
                p, flips = watch(1.2); res[f"{name} buzz"] = f"{p[k]:.1f}% ({flips} shakes)"
            fresh(); ix = fb.new_effect(moza.FX_SINE, 3); periodic(ix, 3500, 200, 1200, ang, offset=3000)
            res["lopsided buzz"] = watch(1.2)[0][k]
            fresh(); sp = fb.new_effect(moza.FX_SPRING, 1)
            res["spring centre -> +50%"] = watch(2.0, lambda: condition(sp, 10000, ang, center=5000))[0][k]
            for name, t in [("baseline push", None), ("vs spring", moza.FX_SPRING), ("vs damper", moza.FX_DAMPER),
                            ("vs inertia", moza.FX_INERTIA), ("vs friction", moza.FX_FRICTION)]:
                fresh(); push = fb.new_effect(moza.FX_CONSTANT, 6); c = fb.new_effect(t, 8) if t else None
                if c:
                    for _ in range(3):
                        condition(c, 10000, ang); time.sleep(0.2)
                fb.constant(push, 3500, duration=300, axis=ax); fb.effect_op(push, moza.OP_START)
                res[f"0.3 s push {name}"] = watch(1.0, (lambda: condition(c, 10000, ang)) if c else None)[0][k]
            rows.append((label, res))
finally:
    sdk.shutdown()
names = list(rows[0][1])
print(f"{'effect':28s}" + "".join(f"{l:>22s}" for l, _ in rows))
for n in names:
    print(f"{n:28s}" + "".join(f"{(f'{r[n]:.1f}%' if isinstance(r[n], float) else r[n]):>22s}" for _, r in rows))
