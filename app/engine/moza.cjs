"use strict";
// Thin koffi binding for MOZA's Flight SDK (MOZA_SDK.dll 1.0.0.6), force-feedback commands only. Port of moza.py.
//
// Units (from MOZA's command guide + a working AB6 bridge, torobucks/ACE8FFBMozaDirect, MIT):
// - magnitude / coefficients: 0..10000 (10000 = full force)
// - periodic period: milliseconds
// - duration: milliseconds, 65535 = hold (the app keeps refreshing it)
// - enableAxis for periodic/condition: bitmask, bit0 = X, bit1 = Y, bit2 = direction enable (7 = both + direction)
//
// SAFETY: every magnitude/coefficient sent goes through `cap()`, a hard ceiling set when the base is opened.
// Default ceiling 25%. Nothing in this module can exceed it.
//
// koffi is only loaded when an Sdk is made, so --fake and --dry never touch the DLL.

// MOZA_VALUE_TYPE
const [VT_INVALID, VT_NULL, VT_INT, VT_UINT, VT_DOUBLE, VT_BOOL, VT_STRING, VT_BINARY, VT_LIST] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const DC_AS = 2;            // MOZA_DEVICE_CATEGORY: aircraft simulation devices
const DT_AS_FLIGHTBASE = 1; // MOZA_DEVICE_TYPE_AS bit

// Commands / parameters (FlightBase_Force_Feedback_Command_Guide.md)
const [CMD_NEW_EFFECT, CMD_CONSTANT, CMD_PERIODIC, CMD_CONDITION, CMD_EFFECT_OP, CMD_CONTROL] = [603, 604, 606, 607, 609, 610];
const PARAM_FFB_ENABLE = 312;
const [CTRL_STOP_CALC, CTRL_START, CTRL_RESET, CTRL_STOP_ALL] = [0, 1, 2, 3];
const [OP_STOP, OP_START, OP_FREE] = [0, 1, 2];
const [FX_CONSTANT, FX_SQUARE, FX_SINE, FX_TRIANGLE, FX_SPRING, FX_DAMPER, FX_INERTIA, FX_FRICTION] = [1, 3, 4, 5, 8, 9, 10, 11];
const AXIS_XY = 0b111;
const HOLD = 65535;
// MEASURED 2026-12-02 (catalog_all.py, see FINDINGS.md): every effect acts on ONE axis, picked by its direction
// angle (degrees x 100). 0 = forward/back (pitch on a default setup), 9000 = left/right.
const [ANGLE_PITCH, ANGLE_ROLL] = [0, 9000];

class MozaError extends Error {}

const ERRS = {
  [-1]: "UNKNOWN", 0: "NO_ERROR", 1: "SERVICE_NOT_FOUND (is MOZA Cockpit / DeviceService running?)",
  2: "SERVICE_VERSION_MISMATCH", 3: "INVALID_ARGUMENT", 4: "NOT_INITIALIZED", 5: "ALREADY_INITIALIZED",
  6: "BUFFER_TOO_SMALL", 7: "DEVICE_NOT_FOUND", 8: "DEVICE_NOT_OPEN", 9: "INVALID_HANDLE", 10: "BUSY",
  11: "TIMEOUT", 12: "NOT_SUPPORTED", 13: "PARAMETER_READ_COMMAND_ERROR",
  14: "PARAMETER_WRITE_COMMAND_ERROR", 15: "INDEX_OUT_OF_BOUNDS", 16: "PENDING",
};

function check(err, what) {
  if (err !== 0) throw new MozaError(`${what} failed: ${ERRS[err] !== undefined ? ERRS[err] : err}`);
}

// moza.h is #pragma pack(1). MozaValue is { int32 type; union { int64; uint64; double; uint8; {char*, uint32};
// {MozaValue*, uint32} } data } = 16 bytes. The union is laid out here as the two views the bridge uses: a number at
// offset 4, or a (pointer at 4, uint32 size at 12) list. Same bytes as moza.py's ctypes union.
let koffi = null, T = null;
function types() {
  if (T) return T;
  koffi = require("koffi");
  T = {
    MozaNumber: koffi.pack("MozaNumber", { type: "int32", value: "int64", pad: "uint32" }),
    MozaList: koffi.pack("MozaList", { type: "int32", items: "void *", size: "uint32" }),
    DeviceInfo: koffi.pack("MozaDeviceInfo", {
      id: "uint32", name: koffi.array("uint8", 64), portName: koffi.array("uint8", 256),
      vendorId: "uint16", productId: "uint16", category: "int32",
      type: "int32", state: "int32", hidDeviceCount: "uint8", reserved: "void *",
    }),
  };
  if (koffi.sizeof(T.MozaNumber) !== 16 || koffi.sizeof(T.MozaList) !== 16) {
    throw new Error(`MozaValue is ${koffi.sizeof(T.MozaNumber)} bytes, expected 16`);
  }
  if (koffi.sizeof(T.DeviceInfo) !== 349) throw new Error(`DeviceInfo is ${koffi.sizeof(T.DeviceInfo)} bytes, expected 349`);
  return T;
}

const DLL_NAME = "MOZA_SDK.dll";

class Sdk {
  constructor(dll) {
    const t = types();
    const lib = koffi.load(dll);
    this.d = {
      Moza_Initialize: lib.func("int Moza_Initialize()"),
      Moza_Shutdown: lib.func("void Moza_Shutdown()"),
      Moza_GetSdkVersionString: lib.func("const char *Moza_GetSdkVersionString()"),
      Moza_DeviceGetList: lib.func("int Moza_DeviceGetList(void *list, _Inout_ uint32 *count)"),
      Moza_DeviceOpen: lib.func("int Moza_DeviceOpen(uint32 id, _Out_ void **handle)"),
      Moza_DeviceClose: lib.func("int Moza_DeviceClose(void *handle)"),
      Moza_DeviceParameterGetValueSync: lib.func("int Moza_DeviceParameterGetValueSync(void *handle, int32 param, int32 timeoutMs, void *value)"),
      Moza_DeviceCommandSend: lib.func("int Moza_DeviceCommandSend(void *handle, int32 cmd, void *value)"),
      Moza_DeviceCommandSendSync: lib.func("int Moza_DeviceCommandSendSync(void *handle, int32 cmd, void *value, int32 timeoutMs, void *result)"),
      Moza_ValueDestroy: lib.func("void Moza_ValueDestroy(void *value)"),
    };
    this.t = t;
  }

  initialize() {
    check(this.d.Moza_Initialize(), "Moza_Initialize");
    return this.d.Moza_GetSdkVersionString();
  }

  shutdown() {
    this.d.Moza_Shutdown();
  }

  /** Blocking: the service may need a moment to enumerate after initialize (bridge.cjs only ever asks with 0). */
  devices(waitS = 5.0) {
    const n = [0];
    const deadline = Date.now() / 1000 + waitS;
    for (;;) {
      check(this.d.Moza_DeviceGetList(null, n), "Moza_DeviceGetList(count)");
      if (n[0] || Date.now() / 1000 > deadline) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); // time.sleep(0.15)
    }
    const count = Math.max(n[0], 1);
    const arr = koffi.alloc(this.t.DeviceInfo, count);
    try {
      check(this.d.Moza_DeviceGetList(arr, n), "Moza_DeviceGetList");
      // moza.py would raise IndexError if the second count came back bigger than the first; read only what fits
      const got = Math.min(n[0], count);
      return got ? koffi.decode(arr, koffi.array(this.t.DeviceInfo, got)) : [];
    } finally {
      koffi.free(arr);
    }
  }
}

/** values: [[VT_INT|VT_UINT, number], ...] -> { top, free } with the list in koffi-owned memory. */
function list(values) {
  const t = types();
  const items = koffi.alloc(t.MozaNumber, values.length);
  koffi.encode(items, koffi.array(t.MozaNumber, values.length),
    values.map(([vt, v]) => ({ type: vt, value: Math.trunc(v), pad: 0 })));
  const top = koffi.alloc(t.MozaList, 1);
  koffi.encode(top, t.MozaList, { type: VT_LIST, items, size: values.length });
  return { top, free: () => { koffi.free(top); koffi.free(items); } };
}

/** Reads a MozaValue the SDK filled in: the int of an INT/UINT (or the first item of a LIST), else null. */
function readInt(ptr, also = []) {
  const t = types();
  const v = koffi.decode(ptr, t.MozaNumber);
  if (v.type === VT_INT || v.type === VT_UINT || also.includes(v.type)) return Number(v.value);
  if (v.type === VT_LIST) {
    const l = koffi.decode(ptr, t.MozaList);
    if (l.size && l.items) {
      const it = koffi.decode(l.items, t.MozaNumber);
      return it.type === VT_INT || it.type === VT_UINT ? Number(it.value) : null;
    }
  }
  return null;
}

/** One open AS flight base. close() ALWAYS stops all effects. */
class FlightBase {
  constructor(sdk, info, maxFraction = 0.25) {
    if (!(maxFraction > 0 && maxFraction <= 1)) throw new RangeError("max_fraction must be in (0, 1]");
    this.sdk = sdk;
    this.info = info;
    this.ceiling = Math.trunc(10000 * maxFraction);
    const h = [null];
    check(sdk.d.Moza_DeviceOpen(info.id, h), "Moza_DeviceOpen");
    this.h = h[0];
  }

  /** The ONLY path a force value takes to the base. */
  cap(v) {
    return Math.max(-this.ceiling, Math.min(this.ceiling, Math.trunc(v)));
  }

  _send(cmd, values, sync = false, timeoutMs = 200) {
    const l = values && values.length ? list(values) : null;
    const arg = l ? l.top : null;
    try {
      if (sync) {
        const res = koffi.alloc(types().MozaNumber, 1);
        koffi.encode(res, types().MozaNumber, { type: VT_INVALID, value: 0, pad: 0 });
        try {
          const err = this.sdk.d.Moza_DeviceCommandSendSync(this.h, cmd, arg, timeoutMs, res);
          check(err, `command ${cmd}`);
          const out = readInt(res);
          this.sdk.d.Moza_ValueDestroy(res);
          return out;
        } finally {
          koffi.free(res);
        }
      }
      check(this.sdk.d.Moza_DeviceCommandSend(this.h, cmd, arg), `command ${cmd}`);
      return null;
    } finally {
      if (l) l.free();
    }
  }

  ffb_enabled() {
    const v = koffi.alloc(types().MozaNumber, 1);
    koffi.encode(v, types().MozaNumber, { type: VT_INVALID, value: 0, pad: 0 });
    try {
      check(this.sdk.d.Moza_DeviceParameterGetValueSync(this.h, PARAM_FFB_ENABLE, 500, v), "read FFB enable");
      const val = readInt(v, [VT_BOOL]);
      this.sdk.d.Moza_ValueDestroy(v);
      return val;
    } finally {
      koffi.free(v);
    }
  }

  control(code, sync = true) {
    return this._send(CMD_CONTROL, [[VT_UINT, code]], sync);
  }

  new_effect(fxType, index) {
    const got = this._send(CMD_NEW_EFFECT, [[VT_UINT, fxType], [VT_UINT, index]], true);
    if (!got) throw new MozaError(`registering effect type ${fxType} at index ${index} returned ${got === null ? "None" : got}`);
    return got;
  }

  effect_op(index, op) {
    return this._send(CMD_EFFECT_OP, [[VT_UINT, index], [VT_UINT, op]]);
  }

  /** Vibration on ONE axis: angle ANGLE_PITCH (forward/back) or ANGLE_ROLL (left/right). offset leans it. */
  periodic(index, magnitude, { period_ms, duration = HOLD, offset = 0, phase = 0, angle = ANGLE_PITCH }) {
    return this._send(CMD_PERIODIC, [[VT_UINT, index], [VT_INT, this.cap(Math.abs(magnitude))],
      [VT_INT, this.cap(offset)], [VT_UINT, phase],
      [VT_UINT, Math.max(1, Math.trunc(period_ms))], [VT_UINT, duration], [VT_UINT, AXIS_XY],
      [VT_UINT, angle], [VT_UINT, angle]]);
  }

  /** Steady push. Positive/negative magnitude = opposite directions. enableAxis is a 3-field struct for
   *  this command only (X, Y, DirectionEnable), sent as three INTs, per MOZA's guide and the AB6 reference.
   *  axis "y" = pitch (forward/back), "x" = roll (left/right).
   *  MEASURED 2026-12-02 (kicktest.py, motor torque): X-only (1,0,1) at angle 0 gives NO force; the base wants
   *  X+Y enabled with the direction angle at 90 deg (9000). Y is (0,1,1) at angle 0, as MOZA's example shows. */
  constant(index, magnitude, { duration = HOLD, direction_x = 0, direction_y = 0, axis = "y" } = {}) {
    let axes;
    if (axis === "x") {
      axes = [1, 1, 1]; direction_x = 9000; direction_y = 9000;
    } else {
      axes = [0, 1, 1];
    }
    return this._send(CMD_CONSTANT, [[VT_UINT, index], [VT_INT, this.cap(magnitude)], [VT_UINT, duration],
      ...axes.map((a) => [VT_INT, a]), [VT_UINT, direction_x], [VT_UINT, direction_y]]);
  }

  /** Spring / damper / friction / inertia on ONE axis (see periodic). MEASURED: the base ignores `center`. */
  condition(index, coefficient, { saturation = 10000, dead_band = 0, center = 0, duration = HOLD, angle = ANGLE_PITCH } = {}) {
    const c = this.cap(Math.abs(coefficient));
    return this._send(CMD_CONDITION, [[VT_UINT, index], [VT_UINT, 0], [VT_INT, center], [VT_INT, c],
      [VT_INT, c], [VT_UINT, this.cap(saturation)], [VT_UINT, this.cap(saturation)],
      [VT_UINT, dead_band], [VT_UINT, duration], [VT_UINT, AXIS_XY],
      [VT_UINT, angle], [VT_UINT, angle]]);
  }

  close() {
    if (!this.h) return;
    try {
      this.control(CTRL_STOP_ALL, true);
    } catch (e) {
      if (!(e instanceof MozaError)) throw e;
      console.log("warning: stop-all on close failed:", e.message);
    } finally {
      this.sdk.d.Moza_DeviceClose(this.h);
      this.h = null;
    }
  }
}

function findFlightBase(devs) {
  for (const d of devs) {
    if (d.category === DC_AS && (d.type & DT_AS_FLIGHTBASE)) return d;
  }
  return null;
}

module.exports = {
  DLL_NAME, VT_INVALID, VT_NULL, VT_INT, VT_UINT, VT_DOUBLE, VT_BOOL, VT_STRING, VT_BINARY, VT_LIST,
  DC_AS, DT_AS_FLIGHTBASE, CMD_NEW_EFFECT, CMD_CONSTANT, CMD_PERIODIC, CMD_CONDITION, CMD_EFFECT_OP, CMD_CONTROL,
  PARAM_FFB_ENABLE, CTRL_STOP_CALC, CTRL_START, CTRL_RESET, CTRL_STOP_ALL, OP_STOP, OP_START, OP_FREE,
  FX_CONSTANT, FX_SQUARE, FX_SINE, FX_TRIANGLE, FX_SPRING, FX_DAMPER, FX_INERTIA, FX_FRICTION, AXIS_XY, HOLD,
  ANGLE_PITCH, ANGLE_ROLL, MozaError, Sdk, FlightBase, findFlightBase, list, types,
};
