"""Run ONE effect for a while so it can be felt properly, with a torque readout every second.
usage: python one.py <push|wobble|knock|ramp|spring|damper|inertia|friction> [seconds=20] [percent=50]
The percent is also the hard ceiling for the run. Always ends with stop-all.
"""
import sys
import time
import moza

EFFECT = sys.argv[1] if len(sys.argv) > 1 else "push"
SECONDS = float(sys.argv[2]) if len(sys.argv) > 2 else 20.0
PCT = float(sys.argv[3]) if len(sys.argv) > 3 else 50.0
MAG = int(PCT * 100)
TYPES = {"push": moza.FX_CONSTANT, "wobble": moza.FX_SINE, "knock": moza.FX_SQUARE, "ramp": 2,
         "spring": moza.FX_SPRING, "damper": moza.FX_DAMPER, "inertia": moza.FX_INERTIA, "friction": moza.FX_FRICTION}
if EFFECT not in TYPES:
    raise SystemExit(f"unknown effect {EFFECT}; choose from {', '.join(TYPES)}")


def torque(fb):
    out = []
    for pid in (96, 95):  # pitch, roll
        v = moza.MozaValue()
        ok = fb.sdk.d.Moza_DeviceParameterGetValueSync(fb.h, pid, 150, moza.C.byref(v)) == 0 and v.type == moza.VT_DOUBLE
        out.append(v.data.doubleValue if ok else None)
        fb.sdk.d.Moza_ValueDestroy(moza.C.byref(v))
    return out


sdk = moza.Sdk()
sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=PCT / 100) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        ix = fb.new_effect(TYPES[EFFECT], 1)
        print(f"{EFFECT} at {PCT:.0f}% for {SECONDS:.0f} s", flush=True)
        t0, last_print, cycle, sign, peak = time.time(), 0.0, -1, 1, [0.0, 0.0]
        if EFFECT == "wobble":
            fb.periodic(ix, MAG, period_ms=330); fb.effect_op(ix, moza.OP_START)
        elif EFFECT == "knock":
            fb.periodic(ix, MAG, period_ms=125); fb.effect_op(ix, moza.OP_START)
        elif EFFECT in ("spring", "damper", "inertia", "friction"):
            fb.condition(ix, MAG); fb.effect_op(ix, moza.OP_START)
        while time.time() - t0 < SECONDS:
            t = time.time() - t0
            if EFFECT == "push" and int(t) != cycle:          # 1 s on, 1 s off, alternating direction
                cycle = int(t)
                if cycle % 2 == 0:
                    fb.constant(ix, sign * MAG, duration=1000); fb.effect_op(ix, moza.OP_START)
                    print(f"{t:5.1f}s push {'+' if sign > 0 else '-'}", flush=True)
                    sign = -sign
                else:
                    fb.effect_op(ix, moza.OP_STOP)
            if EFFECT == "ramp" and int(t / 2.5) != cycle:     # builds 0 -> PCT over 2 s, repeats every 2.5 s
                cycle = int(t / 2.5)
                fb.ramp(ix, 0, MAG, duration=2000); fb.effect_op(ix, moza.OP_START)
            p, r = torque(fb)
            if p is not None: peak[0] = max(peak[0], abs(p))
            if r is not None: peak[1] = max(peak[1], abs(r))
            if t - last_print >= 1.0:
                last_print = t
                print(f"{t:5.1f}s torque pitch {p if p is None else round(p, 3)}  roll {r if r is None else round(r, 3)}", flush=True)
            time.sleep(0.03)
        fb.effect_op(ix, moza.OP_STOP)
        print(f"peak |torque| pitch {peak[0]:.3f} roll {peak[1]:.3f}", flush=True)
    print("closed (stop-all sent)", flush=True)
finally:
    sdk.shutdown()
