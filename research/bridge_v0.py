"""SC telemetry -> MOZA AB6, first live version: centring spring + boost kick.

usage: .venv/Scripts/python bridge_v0.py [--spring 0.4] [--boost 1.0] [--master 1.0] [--invert-boost] [--dry]
Stop with Ctrl+C (or kill the process): every exit path sends stop-all.

Safety:
- every force goes through FlightBase.cap() (ceiling = --master)
- the boost push is sent with a 400 ms duration and refreshed every 100 ms: if this process dies or the feed goes
  quiet (>0.5 s), the push ends on its own within ~0.4 s
- the spring only centres the stick; it never pushes it away from centre
"""
import argparse
import collections
import os
import signal
import threading
import time

import grpc
from google.protobuf import descriptor_pb2, descriptor_pool, message_factory

HERE = os.path.dirname(os.path.abspath(__file__))
METHOD = "/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream"

ap = argparse.ArgumentParser()
ap.add_argument("--spring", type=float, default=0.4, help="centring spring 0..1 (always on)")
ap.add_argument("--boost", type=float, default=1.0, help="boost kick strength 0..1")
ap.add_argument("--master", type=float, default=1.0, help="hard ceiling for every force 0..1")
ap.add_argument("--boost-rumble", type=float, default=0.6, help="rumble while boost is engaged 0..1")
ap.add_argument("--accel-min", type=float, default=4.0, help="m/s2 of speed change before boost pushes at all")
ap.add_argument("--boost-offset", type=float, default=0.7, help="how far the spring centre moves during boost 0..1")
ap.add_argument("--invert-boost", action="store_true", help="swap the boost push direction")
ap.add_argument("--port", type=int, default=2942)
ap.add_argument("--dry", action="store_true", help="read telemetry and print decisions, send nothing to the base")
args = ap.parse_args()

LOG = open(os.path.join(HERE, "bridge.log"), "a", encoding="utf-8")


def log(msg):
    line = f"{time.strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


# ---- telemetry -----------------------------------------------------------------------------------------------
fds = descriptor_pb2.FileDescriptorSet.FromString(open(os.path.join(HERE, "telemetry-descriptors.bin"), "rb").read())
pool = descriptor_pool.DescriptorPool()
for f in fds.file:
    pool.Add(f)
Resp = message_factory.GetMessageClass(pool.FindMessageTypeByName("sc.game.telemetry.v1.TelemetryStreamResponse"))


class State:
    t = 0.0               # arrival time of the last frame
    seated = False        # a ship block is present (a seat is switched on)
    ship = ""
    boost = False
    boost_output = 0.0
    speed = 0.0


S = State()
running = True


def reader():
    while running:
        try:
            ch = grpc.insecure_channel(f"127.0.0.1:{args.port}")
            call = ch.unary_stream(METHOD, request_serializer=lambda _: b"", response_deserializer=Resp.FromString)
            log("telemetry: connecting")
            for m in call(None):
                S.t = time.time()
                S.seated = m.HasField("vehicle")
                if S.seated:
                    v = m.vehicle.state
                    ins = v.flight.instruments
                    S.ship = v.class_name
                    S.boost = ins.boost.engaged
                    S.boost_output = ins.boost.output
                    S.speed = ins.speed
                else:
                    S.boost = False
                if not running:
                    break
            log("telemetry: stream ended")
        except grpc.RpcError as e:
            if e.code() != grpc.StatusCode.UNAVAILABLE:
                log(f"telemetry: {e.code().name}")
        time.sleep(1.0)


# ---- force feedback --------------------------------------------------------------------------------------------
def main():
    global running
    threading.Thread(target=reader, daemon=True).start()
    fb = sdk = None
    if not args.dry:
        import moza
        sdk = moza.Sdk()
        log(f"MOZA SDK {sdk.initialize()}")
        fb = moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=args.master)
        if fb.ffb_enabled() == 0:
            raise SystemExit("force feedback is disabled in MOZA Cockpit")
        fb.control(moza.CTRL_RESET)
        fb.control(moza.CTRL_START)
        spring = fb.new_effect(moza.FX_SPRING, 1)
        rumble = fb.new_effect(moza.FX_SINE, 3)
    log(f"bridge running: spring {args.spring:.0%}, boost {args.boost:.0%}, master {args.master:.0%}"
        f"{' (DRY RUN)' if args.dry else ''}")

    speeds = collections.deque(maxlen=15)   # ~0.3 s of speed samples at 50 Hz
    pushing, rumbling, last_send, last_ship = 0, False, 0.0, None

    def stop(*_):
        global running
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    try:
        while running:
            now = time.time()
            fresh = now - S.t < 0.5
            if S.seated and S.ship != last_ship:
                log(f"ship: {S.ship}")
                last_ship = S.ship
            speeds.append((now, S.speed))
            accel = 0.0
            if len(speeds) > 2 and speeds[-1][0] - speeds[0][0] > 0.1:
                accel = (speeds[-1][1] - speeds[0][1]) / (speeds[-1][0] - speeds[0][0])
            boosting = fresh and S.seated and S.boost
            moving = abs(accel) >= args.accel_min
            level = 0.7 + 0.3 * max(0.0, min(1.0, S.boost_output))
            if now - last_send >= 0.25:
                # MEASURED 2026-12-02: the base counts an effect's duration from its START and a parameter update
                # does not extend it, so every refresh re-STARTs the effect. The 600 ms lifetime is the dead-man
                # switch: stop refreshing (crash, kill) and every force, the spring included, is gone in 0.6 s.
                #
                # Boost "push" = the spring's CENTRE moves, not a separate constant force. Sub, 2026-12-02: a constant
                # push on top of a centring spring jumps every time the stick crosses the middle (the two fight on
                # one side and add on the other). Moving the centre gives one smooth pull with no jump.
                # Sign: positive = FORWARD on Sub's AB6, so speeding up (body thrown back) pulls the stick BACK.
                want_push = 0
                coeff = args.spring
                if boosting and moving:
                    want_push = -1 if accel >= 0 else 1
                    if args.invert_boost:
                        want_push = -want_push
                    coeff = max(args.spring, args.boost * level)
                center = int(want_push * args.boost_offset * level * 10000)
                center = max(-9000, min(9000, center))
                if fb:
                    fb.condition(spring, int(coeff * 10000), center=center, duration=600)
                    fb.effect_op(spring, moza.OP_START)
                    if boosting:
                        fb.periodic(rumble, int(args.boost_rumble * 10000 * level), period_ms=40, duration=600)
                        fb.effect_op(rumble, moza.OP_START)
                if want_push != pushing:
                    log(f"  spring centre {'BACK (speeding up)' if want_push < 0 else 'FORWARD (braking)' if want_push > 0 else 'home'}"
                        f" accel {accel:+.0f} m/s2, centre {center:+d}, stiffness {coeff:.0%}")
                    pushing = want_push
                last_send = now
            if boosting and not rumbling:
                log(f"BOOST on (rumble {args.boost_rumble * level:.0%})")
                rumbling = True
            if not boosting and rumbling:
                if fb:
                    fb.effect_op(rumble, moza.OP_STOP)
                log("boost off" + ("" if fresh else " (telemetry went quiet)"))
                rumbling = False
            time.sleep(0.02)
    finally:
        running = False
        if fb:
            fb.close()   # stop-all
            sdk.shutdown()
        log("bridge stopped (stop-all sent)")


if __name__ == "__main__":
    import moza  # noqa: F401  (also makes moza available inside main for constants)
    main()
