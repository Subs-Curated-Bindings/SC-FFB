"""Full-strength verification, rumble ONLY (vibration, no sustained push or spring). Sub asked for 100%.
Staged: 3 s quiet lead-in, 1 s at 50%, 1 s off, 1 s at 100%, then stop-all. Each burst is sent with a 1000 ms
duration AND explicitly stopped. Ceiling raised to 100% for this script only. Samples motor torque throughout.
"""
import ctypes as C
import time
import moza

TORQUE_X, TORQUE_Y = 95, 96


def read(fb, pid):
    v = moza.MozaValue()
    err = fb.sdk.d.Moza_DeviceParameterGetValueSync(fb.h, pid, 200, C.byref(v))
    out = v.data.doubleValue if err == 0 and v.type == moza.VT_DOUBLE else None
    fb.sdk.d.Moza_ValueDestroy(C.byref(v))
    return out


def sample(fb, label, seconds, t0):
    ys, xs, end = [], [], time.time() + seconds
    while time.time() < end:
        x, y = read(fb, TORQUE_X), read(fb, TORQUE_Y)
        if x is not None: xs.append(x)
        if y is not None: ys.append(y)
        time.sleep(0.02)
    sw = lambda a: f"{max(a)-min(a):.3f} [{min(a):+.3f}..{max(a):+.3f}]" if a else "-"
    print(f"{time.time()-t0:5.1f}s {label:22s} pitch swing {sw(ys)}  roll swing {sw(xs)}  n={len(ys)}", flush=True)


sdk = moza.Sdk()
sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=1.0) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        sine = fb.new_effect(moza.FX_SINE, 1)
        t0 = time.time()
        sample(fb, "lead-in (quiet)", 3.0, t0)
        for pct in (50, 100):
            fb.periodic(sine, magnitude=pct * 100, period_ms=40, duration=1000)
            fb.effect_op(sine, moza.OP_START)
            sample(fb, f"rumble {pct}%", 1.0, t0)
            fb.effect_op(sine, moza.OP_STOP)
            sample(fb, "off", 1.0, t0)
    print("closed (stop-all sent)", flush=True)
finally:
    sdk.shutdown()
