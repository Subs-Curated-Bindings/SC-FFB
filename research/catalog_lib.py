"""Shared helpers for the hands-off catalog scripts."""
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


