"""Hands-OFF catalog: every effect type the MOZA SDK offers, measured by how the free stick actually moves
(Gremlin's vJoy X/Y). Pushes and vibrations are measured directly; spring is asked to pull the centre to +50%;
damper / inertia / friction are probed with a known 35% push (with vs without the effect).
usage: python catalog.py       Nobody touches the stick. Always ends with stop-all.
"""
import ctypes as C
import time
import moza


class JoyInfo(C.Structure):
    _fields_ = [(f, C.c_uint32) for f in ("dwSize", "dwFlags", "x", "y", "z", "r", "u", "v", "dwButtons",
                                          "dwButtonNumber", "dwPOV", "r1", "r2")]


winmm = C.WinDLL("winmm")


def pos():
    i = JoyInfo(dwSize=C.sizeof(JoyInfo), dwFlags=0xFF)
    return ((i.x - 32768) / 327.68, (i.y - 32768) / 327.68) if winmm.joyGetPosEx(1, C.byref(i)) == 0 else (0.0, 0.0)


def watch(seconds, tick=None):
    """Peak movement on (left/right, forward/back) from where the stick started, plus the number of direction
    changes on the busier axis (how much it shakes)."""
    x0, y0 = pos()
    t0, last, peak, prev, flips, sign = time.time(), 0.0, [0.0, 0.0], None, 0, 0
    while time.time() - t0 < seconds:
        if tick and time.time() - last >= 0.25:
            tick()
            last = time.time()
        x, y = pos()
        peak = [max(peak[0], abs(x - x0)), max(peak[1], abs(y - y0))]
        v = (x, y)
        if prev:
            d = (v[0] - prev[0]) + (v[1] - prev[1])
            s = (d > 0.3) - (d < -0.3)
            if s and s != sign:
                flips, sign = flips + (sign != 0), s
        prev = v
        time.sleep(0.004)
    return peak, flips


def report(label, peak, flips=None):
    extra = f", shakes {flips}x" if flips is not None else ""
    print(f"{label:46s} left/right {peak[0]:5.1f}%   forward/back {peak[1]:5.1f}%{extra}", flush=True)


sdk = moza.Sdk()
sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=0.5) as fb:
        def fresh():
            fb.control(moza.CTRL_RESET)
            fb.control(moza.CTRL_START)
            time.sleep(1.2)

        # --- pushes
        fresh(); ix = fb.new_effect(moza.FX_CONSTANT, 6)
        fb.constant(ix, 3500, duration=1000, axis="x"); fb.effect_op(ix, moza.OP_START)
        report("constant push, left/right", watch(1.2)[0])
        fresh(); ix = fb.new_effect(moza.FX_CONSTANT, 6)
        fb.constant(ix, 3500, duration=1000, axis="y"); fb.effect_op(ix, moza.OP_START)
        report("constant push, forward/back", watch(1.2)[0])
        fresh(); ix = fb.new_effect(2, 6)
        fb.ramp(ix, 0, 3500, duration=1000); fb.effect_op(ix, moza.OP_START)
        report("ramp 0 -> 35% over 1 s", watch(1.2)[0])

        # --- vibrations (slow 200 ms period so the movement is visible in the stick position)
        for name, t in [("sine", moza.FX_SINE), ("square", moza.FX_SQUARE), ("triangle", moza.FX_TRIANGLE),
                        ("sawtooth up", 6), ("sawtooth down", 7)]:
            fresh(); ix = fb.new_effect(t, 3)
            fb.periodic(ix, 3500, period_ms=200, duration=1500); fb.effect_op(ix, moza.OP_START)
            report(f"{name} 35%, 200 ms", *watch(1.5))
        fresh(); ix = fb.new_effect(moza.FX_SINE, 3)
        fb.periodic(ix, 3500, period_ms=200, duration=1500, offset=3000); fb.effect_op(ix, moza.OP_START)
        report("sine 35% with offset +30% (lopsided)", *watch(1.5))

        # --- spring: pull the centre to +50%
        fresh(); sp = fb.new_effect(moza.FX_SPRING, 1)
        report("spring 100%, centre moved to +50%",
               watch(2.0, lambda: (fb.condition(sp, 10000, center=5000, duration=600), fb.effect_op(sp, moza.OP_START)))[0])

        # --- damper / inertia / friction: same 0.3 s push with and without the effect
        for name, t in [(None, None), ("damper", moza.FX_DAMPER), ("inertia", moza.FX_INERTIA),
                        ("friction", moza.FX_FRICTION)]:
            fresh(); push = fb.new_effect(moza.FX_CONSTANT, 6)
            cond = fb.new_effect(t, 8) if t else None
            if cond:
                for _ in range(3):
                    fb.condition(cond, 10000, duration=600); fb.effect_op(cond, moza.OP_START); time.sleep(0.2)
            fb.constant(push, 3500, duration=300, axis="y"); fb.effect_op(push, moza.OP_START)
            tick = (lambda c=cond: (fb.condition(c, 10000, duration=600), fb.effect_op(c, moza.OP_START))) if cond else None
            report(f"0.3 s push 35% {'(no effect, baseline)' if not name else 'against ' + name + ' 100%'}",
                   watch(1.0, tick)[0])
finally:
    sdk.shutdown()
