"use strict";
// Python behaviour the port has to copy exactly, so the JS engine's log lines and random choices match bridge.py's.
//
// - Random: Python's Mersenne Twister (random.seed / random / uniform / randint / choice), bit for bit. With
//   --fake both bridges seed 1, so a replay makes the same random choices (jolt axis, direction, timing) in both.
// - Numbers in log lines: Python's format specs round half to EVEN on the exact binary value (f"{0.125:.2f}" is
//   "0.12"); JS toFixed rounds half up ("0.13"). round() is also half to even. Ported literally here.
// - min/max: Python's max(lo, min(hi, v)) returns hi for NaN, where Math.min would return NaN.

const N = 624, M = 397;

class Random {
  constructor(seed) {
    this.mt = new Uint32Array(N);
    this.mti = N + 1;
    if (seed === undefined) {
      seed = Number(require("crypto").randomBytes(4).readUInt32LE(0));
    }
    this.seed(seed);
  }

  _initGenrand(s) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < N; i++) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
    }
    this.mti = N;
  }

  /** random.seed(int): Python splits abs(seed) into 32-bit words and runs init_by_array. */
  seed(n) {
    let big = BigInt(Math.abs(Math.trunc(n)));
    const key = [];
    do { key.push(Number(big & 0xffffffffn)); big >>= 32n; } while (big > 0n);
    const mt = this.mt;
    this._initGenrand(19650218);
    let i = 1, j = 0;
    for (let k = Math.max(N, key.length); k; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0;
      i++; j++;
      if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
      if (j >= key.length) j = 0;
    }
    for (let k = N - 1; k; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
      i++;
      if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
    }
    mt[0] = 0x80000000;
  }

  _uint32() {
    const mt = this.mt;
    if (this.mti >= N) {
      let kk = 0, y;
      for (; kk < N - M; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff);
        mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      for (; kk < N - 1; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff);
        mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      y = (mt[N - 1] & 0x80000000) | (mt[0] & 0x7fffffff);
      mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      this.mti = 0;
    }
    let y = mt[this.mti++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  random() {
    const a = this._uint32() >>> 5, b = this._uint32() >>> 6;
    return (a * 67108864 + b) * (1.0 / 9007199254740992);
  }

  _randbelow(n) {
    if (!n) return 0;
    const k = n.toString(2).length;          // n.bit_length(); every n here is small
    let r = this._uint32() >>> (32 - k);
    while (r >= n) r = this._uint32() >>> (32 - k);
    return r;
  }

  uniform(a, b) { return a + (b - a) * this.random(); }
  randint(a, b) { return a + this._randbelow(b - a + 1); }
  choice(seq) { return seq[this._randbelow(seq.length)]; }
}

// The one generator every effect draws from (Python's module-level `random`). bridge.cjs reseeds it with 1 for --fake.
const random = new Random();

const pyMin = (...v) => v.reduce((a, b) => (b < a ? b : a));
const pyMax = (...v) => v.reduce((a, b) => (b > a ? b : a));

/** Python round(x) for a float: nearest integer, ties to even. */
function round(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (d === 0.5) return (f % 2 === 0 ? f : f + 1) + 0;
  return Math.round(x) + 0;
}

/** Python f"{x:.Nf}" (and "+.Nf" with plus): half to even on the exact binary value, "-0" kept for negatives. */
function fixed(x, digits, plus = false) {
  if (Number.isNaN(x)) return (plus ? "+" : "") + "nan";
  if (!Number.isFinite(x)) return (x < 0 ? "-" : plus ? "+" : "") + "inf";
  const neg = x < 0 || Object.is(x, -0);
  // toFixed(100) is exact for every value that can be a tie; the rounding below is then done on decimal digits
  const exact = Math.abs(x).toFixed(100);
  const [ip, fp] = exact.split(".");
  let digitsStr = ip + fp.slice(0, digits);
  const next = fp.charCodeAt(digits) - 48;
  const rest = fp.slice(digits + 1);
  const restZero = !/[1-9]/.test(rest);
  const last = digitsStr.charCodeAt(digitsStr.length - 1) - 48;
  const up = next > 5 || (next === 5 && (!restZero || last % 2 === 1));
  if (up) {
    const arr = digitsStr.split("").map(Number);
    let i = arr.length - 1;
    while (i >= 0) {
      if (arr[i] === 9) { arr[i] = 0; i--; } else { arr[i]++; break; }
    }
    if (i < 0) arr.unshift(1);
    digitsStr = arr.join("");
  }
  const intLen = digitsStr.length - digits;
  let s = digitsStr.slice(0, intLen).replace(/^0+(?=\d)/, "") || "0";
  if (digits > 0) s += "." + digitsStr.slice(intLen);
  return (neg ? "-" : plus ? "+" : "") + s;
}

/** Python f"{x:.N%}": x * 100 in floating point, then fixed. */
const pct = (x, digits = 0, plus = false) => fixed(x * 100, digits, plus) + "%";

module.exports = { Random, random, round, fixed, pct, pyMin, pyMax };
