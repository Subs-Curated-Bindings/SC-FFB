"""Hands-OFF: does moving the SDK spring's centre move the stick? Both axes, right angles, plus a push control."""
import time
import moza
from catalog_lib import watch

sdk = moza.Sdk(); sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=1.0) as fb:
        for label, ax, ang, k in [("forward/back", "y", 0, 1), ("left/right", "x", 9000, 0)]:
            fb.control(moza.CTRL_RESET); fb.control(moza.CTRL_START); time.sleep(1.0)
            ix = fb.new_effect(moza.FX_CONSTANT, 6)
            fb.constant(ix, 3500, duration=1000, axis=ax); fb.effect_op(ix, moza.OP_START)
            print(f"{label:13s} push 35% (control):        moved {watch(1.2)[0][k]:5.1f}%", flush=True)
            for coef, centre in [(10000, 5000), (10000, -5000), (3000, 5000)]:
                fb.control(moza.CTRL_RESET); fb.control(moza.CTRL_START); time.sleep(1.0)
                sp = fb.new_effect(moza.FX_SPRING, 1)
                def tick():
                    fb._send(moza.CMD_CONDITION, [(moza.VT_UINT, sp), (moza.VT_UINT, 0), (moza.VT_INT, centre),
                             (moza.VT_INT, coef), (moza.VT_INT, coef), (moza.VT_UINT, 10000), (moza.VT_UINT, 10000),
                             (moza.VT_UINT, 0), (moza.VT_UINT, 600), (moza.VT_UINT, 7), (moza.VT_UINT, ang), (moza.VT_UINT, ang)])
                    fb.effect_op(sp, moza.OP_START)
                print(f"{label:13s} spring {coef // 100}%, centre {centre / 100:+.0f}%: moved {watch(2.0, tick)[0][k]:5.1f}%", flush=True)
finally:
    sdk.shutdown()
