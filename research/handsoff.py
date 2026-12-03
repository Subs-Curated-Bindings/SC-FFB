"""Hands-OFF bench: does spring strength / drag change anything on the AB6? The base pushes its own stick sideways
with a constant force (known to work) and we read where the stick goes (Gremlin's vJoy X).
- spring test: same push against spring 20% vs 100% -> with a working spring, 100% should move it much less
- drag test: short push with drag 0% vs 100% -> with working drag, the stick should move slower / less
usage: python handsoff.py       Nobody touches the stick. Always ends with stop-all.
"""
import ctypes as C
import time
import moza


class JoyInfo(C.Structure):
    _fields_ = [(f, C.c_uint32) for f in ("dwSize", "dwFlags", "x", "y", "z", "r", "u", "v", "dwButtons",
                                          "dwButtonNumber", "dwPOV", "r1", "r2")]


winmm = C.WinDLL("winmm")


def x_pos():
    i = JoyInfo(dwSize=C.sizeof(JoyInfo), dwFlags=0xFF)
    return (i.x - 32768) / 327.68 if winmm.joyGetPosEx(1, C.byref(i)) == 0 else 0.0   # -100..100 %


# (label, spring coeff, damper coeff, push %, push ms)
TESTS = [("spring 20%,  push 35% for 2 s", 2000, 0, 3500, 2000),
         ("spring 100%, push 35% for 2 s", 10000, 0, 3500, 2000),
         ("spring 20%,  push 35% for 2 s (repeat)", 2000, 0, 3500, 2000),
         ("drag 0%,   spring 20%, push 35% for 0.3 s", 2000, 0, 3500, 300),
         ("drag 100%, spring 20%, push 35% for 0.3 s", 2000, 10000, 3500, 300),
         ("drag 0%,   spring 20%, push 35% for 0.3 s (repeat)", 2000, 0, 3500, 300)]

sdk = moza.Sdk()
sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=0.5) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        spring, damper, push = (fb.new_effect(moza.FX_SPRING, 1), fb.new_effect(moza.FX_DAMPER, 8),
                                fb.new_effect(moza.FX_CONSTANT, 6))
        for label, k, d, mag, ms in TESTS:
            # hold the conditions, settle at centre
            t0 = time.time()
            while time.time() - t0 < 1.5:
                fb.condition(spring, k, duration=600); fb.effect_op(spring, moza.OP_START)
                fb.condition(damper, d, duration=600); fb.effect_op(damper, moza.OP_START)
                time.sleep(0.25)
            start = x_pos()
            fb.constant(push, mag, duration=ms, axis="x"); fb.effect_op(push, moza.OP_START)
            t0, last, peak, samples = time.time(), 0.0, 0.0, []
            while time.time() - t0 < ms / 1000 + 0.3:
                if time.time() - last >= 0.25:
                    fb.condition(spring, k, duration=600); fb.effect_op(spring, moza.OP_START)
                    fb.condition(damper, d, duration=600); fb.effect_op(damper, moza.OP_START)
                    last = time.time()
                dx = x_pos() - start
                samples.append((time.time() - t0, dx))
                peak = max(peak, abs(dx))
                time.sleep(0.005)
            at100 = next((abs(v) for t, v in samples if t >= 0.1), 0.0)
            print(f"{label}: stick moved up to {peak:.1f}% (after 0.1 s: {at100:.1f}%)", flush=True)
            fb.control(moza.CTRL_STOP_ALL); fb.control(moza.CTRL_START)
finally:
    sdk.shutdown()
