"use strict";
// Stand-in for moza.FlightBase that writes every command to the log instead of the base (--fake).
// Lets a replay show exactly what would have been sent, so two bridge versions can be compared command by command.
// Port of tests/fakebase.py; the log lines are the same, so a Python log and a JS log diff cleanly.
const moza = require("./moza.cjs");

const NAMES = { [moza.OP_START]: "start", [moza.OP_STOP]: "stop" };

class FakeBase {
  constructor(log) {
    this.log = log;
    this.kinds = {};
  }

  ffb_enabled() { return 1; }

  control(op) { this.log(`FB control ${op}`); }

  new_effect(kind, index) {
    this.kinds[index] = kind;
    return index;
  }

  periodic(index, magnitude, { period_ms, duration = 600, angle = moza.ANGLE_PITCH }) {
    this.log(`FB periodic #${index} mag ${magnitude} period ${period_ms} dur ${duration} angle ${angle}`);
  }

  constant(index, magnitude, { duration = 600, axis = "y" } = {}) {
    this.log(`FB constant #${index} mag ${magnitude} dur ${duration} axis ${axis}`);
  }

  condition(index, coefficient, { duration = 600, angle = moza.ANGLE_PITCH } = {}) {
    this.log(`FB condition #${index} coeff ${coefficient} dur ${duration} angle ${angle}`);
  }

  effect_op(index, op) { this.log(`FB ${NAMES[op] !== undefined ? NAMES[op] : op} #${index}`); }

  close() { this.log("FB close"); }
}

module.exports = { FakeBase };
