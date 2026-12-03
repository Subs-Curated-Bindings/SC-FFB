"""Hands-OFF round 3: hunt the left/right encoding for vibrations and springs/dampers (single-number axis field)."""
import time
import moza
from catalog_lib import watch, report

VARIANTS = [(2, 0), (3, 0), (4, 0), (5, 0), (6, 0), (7, 9000), (5, 9000), (3, 9000)]
sdk = moza.Sdk(); sdk.initialize()
try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=0.5) as fb:
        def fresh():
            fb.control(moza.CTRL_RESET); fb.control(moza.CTRL_START); time.sleep(1.0)
        for mask, ang in VARIANTS:
            fresh(); ix = fb.new_effect(moza.FX_SINE, 3)
            fb._send(moza.CMD_PERIODIC, [(moza.VT_UINT, ix), (moza.VT_INT, 3500), (moza.VT_INT, 0), (moza.VT_UINT, 0),
                     (moza.VT_UINT, 200), (moza.VT_UINT, 1200), (moza.VT_UINT, mask), (moza.VT_UINT, ang), (moza.VT_UINT, ang)])
            fb.effect_op(ix, moza.OP_START)
            report(f"sine, axis field {mask}, angle {ang // 100}", *watch(1.2))
        for mask, ang in VARIANTS:
            fresh(); push = fb.new_effect(moza.FX_CONSTANT, 6); c = fb.new_effect(moza.FX_DAMPER, 8)
            send = lambda: (fb._send(moza.CMD_CONDITION, [(moza.VT_UINT, c), (moza.VT_UINT, 0), (moza.VT_INT, 0),
                            (moza.VT_INT, 10000), (moza.VT_INT, 10000), (moza.VT_UINT, 10000), (moza.VT_UINT, 10000),
                            (moza.VT_UINT, 0), (moza.VT_UINT, 600), (moza.VT_UINT, mask), (moza.VT_UINT, ang),
                            (moza.VT_UINT, ang)]), fb.effect_op(c, moza.OP_START))
            for _ in range(3):
                send(); time.sleep(0.2)
            fb.constant(push, 3500, duration=300, axis="x"); fb.effect_op(push, moza.OP_START)
            report(f"L/R push vs damper, axis field {mask}, angle {ang // 100}", watch(1.0, send)[0])
finally:
    sdk.shutdown()
