"""Effect tour: a few seconds of each effect type so Sub can feel them. Ceiling 100%. Always ends with stop-all.
Prints each phase with a timestamp so feelings can be matched to effects.
"""
import time
import moza

FX_RAMP = 2
PHASES = []


def phase(name, seconds):
    def deco(fn):
        PHASES.append((name, seconds, fn))
        return fn
    return deco


sdk = moza.Sdk()
sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=1.0) as fb:
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        ix = {name: fb.new_effect(t, i) for i, (name, t) in enumerate([
            ("sine", moza.FX_SINE), ("square", moza.FX_SQUARE), ("constant", moza.FX_CONSTANT), ("ramp", FX_RAMP),
            ("spring", moza.FX_SPRING), ("damper", moza.FX_DAMPER), ("inertia", moza.FX_INERTIA),
            ("friction", moza.FX_FRICTION)], start=1)}

        def run(name, seconds, setup, effect):
            setup()
            fb.effect_op(ix[effect], moza.OP_START)
            print(f"{time.time()-t0:5.1f}s  {name}", flush=True)
            xs, ys, end = [], [], time.time() + seconds
            while time.time() < end:
                for pid, acc in ((95, xs), (96, ys)):
                    v = moza.MozaValue()
                    if fb.sdk.d.Moza_DeviceParameterGetValueSync(fb.h, pid, 150, moza.C.byref(v)) == 0 and v.type == moza.VT_DOUBLE:
                        acc.append(v.data.doubleValue)
                    fb.sdk.d.Moza_ValueDestroy(moza.C.byref(v))
                time.sleep(0.02)
            f = lambda a: f"mean {sum(a)/len(a):+.3f} swing {max(a)-min(a):.3f}" if a else "-"
            print(f"          torque pitch {f(ys)} | roll {f(xs)}", flush=True)
            fb.effect_op(ix[effect], moza.OP_STOP)
            time.sleep(0.8)  # a clear gap between effects

        print("lead-in: 5 s quiet", flush=True)
        t0 = time.time()
        time.sleep(5.0)
        run("1 slow wobble (sine, 3 per second, 100%)", 2.0,
            lambda: fb.periodic(ix["sine"], 10000, period_ms=330), "sine")
        run("2 knock (square wave, 8 per second, 100%) - gatling feel", 2.0,
            lambda: fb.periodic(ix["square"], 10000, period_ms=125), "square")
        run("3a steady push one way (100%)", 1.0, lambda: fb.constant(ix["constant"], 10000, duration=1000), "constant")
        run("3b steady push the other way (100%)", 1.0, lambda: fb.constant(ix["constant"], -10000, duration=1000), "constant")
        run("4 ramp: push builds from 0 to 100% over 2 s - boost spool", 2.0,
            lambda: fb.ramp(ix["ramp"], 0, 10000, duration=2000), "ramp")
        run("5 SPRING 100% - push the stick around, it pulls to centre", 2.5,
            lambda: fb.condition(ix["spring"], 10000), "spring")
        run("6 DAMPER 100% - move it fast vs slow: fast is harder", 2.5,
            lambda: fb.condition(ix["damper"], 10000), "damper")
        run("7 INERTIA 100% - flick it: it feels heavy, overshoots", 2.5,
            lambda: fb.condition(ix["inertia"], 10000), "inertia")
        run("8 FRICTION 100% - steady drag in every direction", 2.5,
            lambda: fb.condition(ix["friction"], 10000), "friction")
    print("closed (stop-all sent)", flush=True)
finally:
    sdk.shutdown()
