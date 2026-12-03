"""Shared by every part of the bridge: the log, clamp, and the force-feedback output."""
import random
import time

import moza

clamp = lambda v, lo=0.0, hi=1.0: max(lo, min(hi, v))
_log_file = None


def open_log(path):
    global _log_file
    _log_file = open(path, "a", encoding="utf-8")


def log(msg):
    line = f"{time.strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    if _log_file:
        _log_file.write(line + "\n")
        _log_file.flush()


class Out:
    """The base (or None in a dry run), its registered effects by name, and a queue of timed knocks."""

    def __init__(self, fb, fx):
        self.fb, self.fx = fb, fx
        self.queue = []          # (time, strength, ms, axis, sign): knocks of a tumble, flare pops, chaff stages
        self.on = {"boost": False, "buffet": False, "energy": False, "ballistic": False}

    def periodic(self, name, mag, period, angle=moza.ANGLE_PITCH, duration=600, start=True):
        """start=False only updates a running effect (keeps its wave going; does NOT extend its duration)."""
        if self.fb:
            self.fb.periodic(self.fx[name], int(mag * 10000), period_ms=period, duration=duration, angle=angle)
            if start:
                self.fb.effect_op(self.fx[name], moza.OP_START)

    def off(self, name, why=""):
        if self.on[name]:
            if self.fb:
                self.fb.effect_op(self.fx[name], moza.OP_STOP)
            self.on[name] = False
            log(f"{name} off{why}")

    def jolt(self, st, ms, axis=None, sign=None):
        """One knock; random axis and direction unless given."""
        axis = axis or random.choice(("x", "y"))
        sign = sign or random.choice((-1, 1))
        if self.fb:
            self.fb.constant(self.fx[f"hit_{axis}"], int(sign * clamp(st) * 10000), duration=ms, axis=axis)
            self.fb.effect_op(self.fx[f"hit_{axis}"], moza.OP_START)

    def run_queue(self, now):
        while self.queue and now >= self.queue[0][0]:
            _, st, ms, axis, sign = self.queue.pop(0)
            self.jolt(st, ms, axis, sign)
