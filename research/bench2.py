"""Second hardware test, with proof: samples the base's own motor torque readout during each phase.
Gentle and capped (global ceiling 25%), ~10 seconds, always ends with stop-all.

0-1 s   baseline (no effects from us)
1-4 s   rumble 20%, 40 ms period, held
4-5 s   off
5-8 s   pulse: rumble 20%, 1500 ms duration sent ONCE (does it stop by itself at ~6.5 s?)
8-10 s  spring 25%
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
    xs, ys, end = [], [], time.time() + seconds
    while time.time() < end:
        x, y = read(fb, TORQUE_X), read(fb, TORQUE_Y)
        if x is not None:
            xs.append(x)
        if y is not None:
            ys.append(y)
        time.sleep(0.05)
    def span(a):
        return f"min {min(a):+.3f} max {max(a):+.3f} swing {max(a)-min(a):.3f} (n={len(a)})" if a else "no readings"
    print(f"{time.time()-t0:5.1f}s {label:34s} X {span(xs)} | Y {span(ys)}", flush=True)


sdk = moza.Sdk()
print("SDK", sdk.initialize(), flush=True)
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=0.25) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        sine = fb.new_effect(moza.FX_SINE, 1)
        spring = fb.new_effect(moza.FX_SPRING, 2)
        t0 = time.time()
        sample(fb, "baseline (nothing from us)", 1.0, t0)

        fb.periodic(sine, magnitude=2000, period_ms=40)
        fb.effect_op(sine, moza.OP_START)
        sample(fb, "rumble 20% held", 3.0, t0)
        fb.effect_op(sine, moza.OP_STOP)
        sample(fb, "off", 1.0, t0)

        fb.periodic(sine, magnitude=2000, period_ms=40, duration=1500)
        fb.effect_op(sine, moza.OP_START)
        sample(fb, "pulse 1500 ms: first 1.5 s", 1.5, t0)
        sample(fb, "pulse: after its 1.5 s ended", 1.5, t0)
        fb.effect_op(sine, moza.OP_STOP)

        fb.condition(spring, coefficient=2500)
        fb.effect_op(spring, moza.OP_START)
        sample(fb, "spring 25%", 2.0, t0)
        fb.effect_op(spring, moza.OP_STOP)
    print("closed (stop-all sent)", flush=True)
finally:
    sdk.shutdown()
