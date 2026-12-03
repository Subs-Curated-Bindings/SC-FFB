"""Stand-in for moza.FlightBase that writes every command to the log instead of the base (bridge --fake).
Lets a replay show exactly what would have been sent, so two bridge versions can be compared command by command."""
import moza

NAMES = {moza.OP_START: "start", moza.OP_STOP: "stop"}


class FakeBase:
    def __init__(self, log):
        self.log, self.kinds = log, {}

    def ffb_enabled(self):
        return 1

    def control(self, op):
        self.log(f"FB control {op}")

    def new_effect(self, kind, index):
        self.kinds[index] = kind
        return index

    def periodic(self, index, magnitude, period_ms, duration=600, offset=0, phase=0, angle=moza.ANGLE_PITCH):
        self.log(f"FB periodic #{index} mag {magnitude} period {period_ms} dur {duration} angle {angle}")

    def constant(self, index, magnitude, duration=600, direction_x=0, direction_y=0, axis="y"):
        self.log(f"FB constant #{index} mag {magnitude} dur {duration} axis {axis}")

    def condition(self, index, coefficient, saturation=10000, dead_band=0, center=0, duration=600,
                  angle=moza.ANGLE_PITCH):
        self.log(f"FB condition #{index} coeff {coefficient} dur {duration} angle {angle}")

    def effect_op(self, index, op):
        self.log(f"FB {NAMES.get(op, op)} #{index}")

    def close(self):
        self.log("FB close")
