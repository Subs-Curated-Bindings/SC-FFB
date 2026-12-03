"""Cannon-kick bench: which axis and which kick length can actually be felt. Measures peak motor torque per phase.
usage: python kicktest.py [percent=80]       Always ends with stop-all.
"""
import sys
import time
import moza

PCT = float(sys.argv[1]) if len(sys.argv) > 1 else 80.0
MAG = int(PCT * 100)

# (label, enableAxis X/Y/DirEnable, direction angle*100, kick ms, gap ms). Round 2: how to say "sideways".
PHASES = [("E  axes Y + direction 90 deg, 1 s pushes L/R", (0, 1, 1), 9000, 1000, 1500),
          ("F  axes X+Y + direction 90 deg, 1 s pushes L/R", (1, 1, 1), 9000, 1000, 1500),
          ("G  axis X, direction off, 1 s pushes L/R", (1, 0, 0), 0, 1000, 1500)]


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
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=PCT / 100) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        ix = fb.new_effect(moza.FX_CONSTANT, 6)
        for label, axes, angle, ms, gap in PHASES:
            print(f"--- {label} (5 s, {PCT:.0f}%)", flush=True)
            t0, nxt, sign, peak = time.time(), 0.0, 1, [0.0, 0.0]
            while time.time() - t0 < 5:
                now = time.time()
                if now >= nxt:
                    fb._send(moza.CMD_CONSTANT, [(moza.VT_UINT, ix), (moza.VT_INT, fb.cap(sign * MAG)),
                                                 (moza.VT_UINT, ms)] + [(moza.VT_INT, a) for a in axes] +
                             [(moza.VT_UINT, angle), (moza.VT_UINT, angle)])
                    fb.effect_op(ix, moza.OP_START)
                    sign, nxt = -sign, now + gap / 1000
                p, r = torque(fb)
                peak = [max(peak[0], p), max(peak[1], r)]
            print(f"    peak torque: pitch {peak[0]:.2f}, roll {peak[1]:.2f}", flush=True)
            fb.control(moza.CTRL_STOP_ALL)
            fb.control(moza.CTRL_START)
            time.sleep(1.5)
finally:
    sdk.shutdown()
