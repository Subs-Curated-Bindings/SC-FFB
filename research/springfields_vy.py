"""Hands-OFF: which field of the SDK spring sets its strength? The spring's centre is moved to +50% on X (left/right)
and we read where the stick goes and how fast, for different coefficient / saturation values. Always ends with stop-all.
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
    return (i.y - 32768) / 327.68 if winmm.joyGetPosEx(1, C.byref(i)) == 0 else 0.0   # -100..100 %


# enableAxis variants (the constant force only worked with 3 separate INTs). coef 100%, sat 100%, centre +50%.
TESTS = [("axes 3 INTs X+Y+dir, angle 0", (1, 1, 1), 0), ("axes 3 INTs X+Y, dir off", (1, 1, 0), 0),
         ("axes 3 INTs X+Y+dir, angle 90", (1, 1, 1), 9000), ("axes 3 INTs Y only + dir", (0, 1, 1), 0),
         ("axes 3 INTs X only, dir off", (1, 0, 0), 0)]
sdk = moza.Sdk(); sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=1.0) as fb:
        fb.control(moza.CTRL_RESET); fb.control(moza.CTRL_START)
        sp = fb.new_effect(moza.FX_SPRING, 1)
        push = fb.new_effect(moza.FX_CONSTANT, 6)
        # control: the constant push that is known to move the stick
        time.sleep(1.0); start = x_pos()
        fb.constant(push, 3500, duration=1000, axis="y"); fb.effect_op(push, moza.OP_START)
        t0, peak = time.time(), 0.0
        while time.time() - t0 < 1.2:
            peak = max(peak, abs(x_pos() - start)); time.sleep(0.005)
        print(f"CONTROL push 35% (Y): stick moved up to {peak:.1f}%", flush=True)
        fb.control(moza.CTRL_STOP_ALL); fb.control(moza.CTRL_START)
        for label, axes, angle in TESTS:
            time.sleep(1.5)
            start = x_pos()
            t0, last, samples = time.time(), 0.0, []
            while time.time() - t0 < 2.0:
                if time.time() - last >= 0.25:
                    fb._send(moza.CMD_CONDITION, [(moza.VT_UINT, sp), (moza.VT_UINT, 0), (moza.VT_INT, 5000),
                             (moza.VT_INT, 10000), (moza.VT_INT, 10000), (moza.VT_UINT, 10000), (moza.VT_UINT, 10000),
                             (moza.VT_UINT, 0), (moza.VT_UINT, 600)] + [(moza.VT_INT, a) for a in axes] +
                             [(moza.VT_UINT, angle), (moza.VT_UINT, angle)])
                    fb.effect_op(sp, moza.OP_START); last = time.time()
                samples.append((time.time() - t0, x_pos() - start)); time.sleep(0.005)
            at = lambda s: next((v for t, v in samples if t >= s), samples[-1][1])
            print(f"{label}: stick at 0.2 s {at(0.2):+.1f}%, 0.5 s {at(0.5):+.1f}%, 2 s {samples[-1][1]:+.1f}%", flush=True)
            fb.control(moza.CTRL_STOP_ALL); fb.control(moza.CTRL_START)
finally:
    sdk.shutdown()
