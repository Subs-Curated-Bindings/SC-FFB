"""Stiffness/drag bench: does a stronger spring or a damper actually produce more motor torque on the AB6?
Sub sweeps the stick around the whole time; each phase prints peak and average torque.
usage: python feeltest.py       Always ends with stop-all.
"""
import ctypes as C
import time
import moza

# Each phase starts with N short buzzes (N = phase number) so Sub knows where he is.
PHASES = [("1 buzz   NOTHING (no spring, no drag)", 0, 0),
          ("2 buzzes SPRING 100%", 10000, 0),
          ("3 buzzes NOTHING", 0, 0),
          ("4 buzzes DRAG 100%", 0, 10000)]
SECONDS = 7


class JoyInfo(C.Structure):
    _fields_ = [(f, C.c_uint32) for f in ("dwSize", "dwFlags", "x", "y", "z", "r", "u", "v", "dwButtons",
                                          "dwButtonNumber", "dwPOV", "r1", "r2")]


winmm = C.WinDLL("winmm")


def stick(joy=1):
    """Axes of the joystick Star Citizen sees (Sub: Gremlin's vJoy), 0..65535, or None."""
    i = JoyInfo(dwSize=C.sizeof(JoyInfo), dwFlags=0xFF)
    return (i.x, i.y, i.z, i.r, i.u, i.v) if winmm.joyGetPosEx(joy, C.byref(i)) == 0 else None


def torque(fb):
    out = []
    for pid in (96, 95):  # pitch, roll
        v = moza.MozaValue()
        ok = fb.sdk.d.Moza_DeviceParameterGetValueSync(fb.h, pid, 150, moza.C.byref(v)) == 0 and v.type == moza.VT_DOUBLE
        out.append(abs(v.data.doubleValue) if ok else 0.0)
        fb.sdk.d.Moza_ValueDestroy(moza.C.byref(v))
    return out


sdk = moza.Sdk()
sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=1.0) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        spring, damper = fb.new_effect(moza.FX_SPRING, 1), fb.new_effect(moza.FX_DAMPER, 8)
        buzz = fb.new_effect(moza.FX_SINE, 3)
        for num, (label, k, d) in enumerate(PHASES, 1):
            fb.control(moza.CTRL_STOP_ALL); fb.control(moza.CTRL_START)
            time.sleep(0.6)
            for _ in range(num):
                fb.periodic(buzz, 6000, period_ms=40, duration=180); fb.effect_op(buzz, moza.OP_START)
                time.sleep(0.4)
            t0, last, peak, total, n = time.time(), 0.0, 0.0, 0.0, 0
            lo, hi = [65535] * 6, [0] * 6
            while time.time() - t0 < SECONDS:
                if time.time() - last >= 0.25:
                    fb.condition(spring, k, duration=600); fb.effect_op(spring, moza.OP_START)
                    fb.condition(damper, d, duration=600); fb.effect_op(damper, moza.OP_START)
                    last = time.time()
                p, r = torque(fb)
                peak, total, n = max(peak, p, r), total + p + r, n + 1
                a = stick()
                if a:
                    lo, hi = [min(x, y) for x, y in zip(lo, a)], [max(x, y) for x, y in zip(hi, a)]
            moved = " ".join(f"{name}{(h - l) * 100 // 65535}%" for name, l, h in zip("XYZRUV", lo, hi) if h > l)
            print(f"{label}: peak torque {peak:.2f}, average {total / max(n, 1):.3f}; stick travel {moved}", flush=True)
finally:
    sdk.shutdown()
