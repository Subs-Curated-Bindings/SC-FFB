"""Replay recorded telemetry to a bridge, at the original pace, as a stand-in for the game's gRPC feed.

usage: .venv/Scripts/python tests/replay.py <port> [frames.ndjson]
Serves ONE stream, then exits. Between recorded segments it sends nothing for 2 s, so the bridge sees "not
flying" and every segment starts cold. Run the bridge with --dry --port <port> --fire-joy 15 (no joystick, so the
stick reads centred and no gun fire) and --log <file>, then diff the logs of two bridge versions.
"""
import base64
import json
import os
import sys
import threading
import time
from concurrent import futures

import grpc

port = int(sys.argv[1])
path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                                         "replay-frames.ndjson")
frames = [json.loads(line) for line in open(path)]
done = threading.Event()


def stream(_request, _context):
    seg, t0, w0 = None, 0, 0.0
    for f in frames:
        if f["seg"] != seg:
            if seg is not None:
                time.sleep(2.0)
            seg, t0, w0 = f["seg"], f["t"], time.time()
        wait = w0 + (f["t"] - t0) / 1000 - time.time()
        if wait > 0:
            time.sleep(wait)
        yield base64.b64decode(f["b"])
    time.sleep(1.0)
    done.set()


handler = grpc.method_handlers_generic_handler("sc.game.telemetry.v1.GameTelemetryService", {
    "TelemetryStream": grpc.unary_stream_rpc_method_handler(stream, request_deserializer=None,
                                                           response_serializer=None)})
server = grpc.server(futures.ThreadPoolExecutor(max_workers=2))
server.add_generic_rpc_handlers((handler,))
server.add_insecure_port(f"127.0.0.1:{port}")
server.start()
done.wait()
server.stop(0)
