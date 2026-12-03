"use strict";
// Shared by every part of the bridge: the log, clamp, and the force-feedback output. Port of common.py.
const fs = require("fs");
const moza = require("./moza.cjs");
const { random, pyMin, pyMax } = require("./py.cjs");

const clamp = (v, lo = 0.0, hi = 1.0) => pyMax(lo, pyMin(hi, v));
let logFd = null;
const listeners = [];

function openLog(file) {
  logFd = fs.openSync(file, "a");
}

const pad = (n) => String(n).padStart(2, "0");

function log(msg) {
  const d = new Date();
  const line = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${msg}`;
  process.stdout.write(line + "\n");
  if (logFd !== null) fs.writeSync(logFd, line + "\n");
  for (const fn of listeners) fn(line);
}

/** The Electron shell listens here for log lines (status in the tray). */
log.listen = (fn) => listeners.push(fn);

/** The base (or null in a dry run), its registered effects by name, and a queue of timed knocks. */
class Out {
  constructor(fb, fx) {
    this.fb = fb;
    this.fx = fx;
    this.queue = []; // [time, strength, ms, axis, sign]: knocks of a tumble, flare pops, chaff stages
    this.on = { boost: false, buffet: false, energy: false, ballistic: false };
  }

  /** start=false only updates a running effect (keeps its wave going; does NOT extend its duration). */
  periodic(name, mag, period, { angle = moza.ANGLE_PITCH, duration = 600, start = true } = {}) {
    if (this.fb) {
      this.fb.periodic(this.fx[name], Math.trunc(mag * 10000), { period_ms: period, duration, angle });
      if (start) this.fb.effect_op(this.fx[name], moza.OP_START);
    }
  }

  off(name, why = "") {
    if (this.on[name]) {
      if (this.fb) this.fb.effect_op(this.fx[name], moza.OP_STOP);
      this.on[name] = false;
      log(`${name} off${why}`);
    }
  }

  /** One knock; random axis and direction unless given. */
  jolt(st, ms, axis = null, sign = null) {
    axis = axis || random.choice(["x", "y"]);
    sign = sign || random.choice([-1, 1]);
    if (this.fb) {
      this.fb.constant(this.fx[`hit_${axis}`], Math.trunc(sign * clamp(st) * 10000), { duration: ms, axis });
      this.fb.effect_op(this.fx[`hit_${axis}`], moza.OP_START);
    }
  }

  runQueue(now) {
    while (this.queue.length && now >= this.queue[0][0]) {
      const [, st, ms, axis, sign] = this.queue.shift();
      this.jolt(st, ms, axis, sign);
    }
  }
}

/** collections.deque(maxlen=n) as far as the bridge uses it. */
class Deque extends Array {
  constructor(maxlen) {
    super();
    this.maxlen = maxlen;
  }
  static get [Symbol.species]() { return Array; }
  append(v) {
    this.push(v);
    if (this.length > this.maxlen) this.shift();
  }
  clear() { this.length = 0; }
}

module.exports = { clamp, log, openLog, Out, Deque };
