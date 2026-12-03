"""First hardware test. Gentle, capped, ~8 seconds, always ends with stop-all.

A (0.0-3.0 s): light rumble, 8%, 50 ms period, sent ONCE with a 1500 ms duration and not refreshed.
   Question it answers: does the base stop the effect on its own when the duration runs out?
   (If yes, the bridge can use short durations as a dead-man switch.)
B (4.0-7.0 s): light centering spring, 15%. Push the stick: it should pull back to centre.
End: stop all effects, close, shutdown. Global ceiling 25% regardless of the numbers above.
"""
import time
import moza

sdk = moza.Sdk()
print("SDK", sdk.initialize(), flush=True)
try:
    fb_info = moza.find_flight_base(sdk.devices())
    if not fb_info:
        raise SystemExit("no flight base")
    with moza.FlightBase(sdk, fb_info, max_fraction=0.25) as fb:
        if fb.ffb_enabled() == 0:
            raise SystemExit("force feedback is disabled in MOZA Cockpit")
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        sine = fb.new_effect(moza.FX_SINE, 1)
        spring = fb.new_effect(moza.FX_SPRING, 2)
        print("registered sine", sine, "spring", spring, flush=True)

        t0 = time.time()
        fb.periodic(sine, magnitude=800, period_ms=50, duration=1500)
        fb.effect_op(sine, moza.OP_START)
        print(f"{time.time()-t0:4.1f}s A: rumble started (1500 ms duration, not refreshed)", flush=True)
        time.sleep(3.0)
        fb.effect_op(sine, moza.OP_STOP)
        print(f"{time.time()-t0:4.1f}s A: explicit stop sent", flush=True)

        time.sleep(1.0)
        fb.condition(spring, coefficient=1500)
        fb.effect_op(spring, moza.OP_START)
        print(f"{time.time()-t0:4.1f}s B: spring 15% on", flush=True)
        time.sleep(3.0)
        fb.effect_op(spring, moza.OP_STOP)
        print(f"{time.time()-t0:4.1f}s B: spring off", flush=True)
    print("closed (stop-all sent)", flush=True)
finally:
    sdk.shutdown()
