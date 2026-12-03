"""Thin ctypes binding for MOZA's Flight SDK (MOZA_SDK.dll 1.0.0.6), force-feedback commands only.

Units (from MOZA's command guide + a working AB6 bridge, torobucks/ACE8FFBMozaDirect, MIT):
- magnitude / coefficients: 0..10000 (10000 = full force)
- periodic period: milliseconds
- duration: milliseconds, 65535 = hold (the app keeps refreshing it)
- enableAxis for periodic/condition: bitmask, bit0 = X, bit1 = Y, bit2 = direction enable (7 = both + direction)

SAFETY: every magnitude/coefficient sent goes through `cap()`, a hard ceiling set when the base is opened.
Default ceiling 25%. Nothing in this module can exceed it.
"""
import ctypes as C
import os
import time

DLL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vendor", "moza", "MOZA_SDK.dll")

# MOZA_VALUE_TYPE
VT_INVALID, VT_NULL, VT_INT, VT_UINT, VT_DOUBLE, VT_BOOL, VT_STRING, VT_BINARY, VT_LIST = range(9)
DC_AS = 2              # MOZA_DEVICE_CATEGORY: aircraft simulation devices
DT_AS_FLIGHTBASE = 1   # MOZA_DEVICE_TYPE_AS bit

# Commands / parameters (FlightBase_Force_Feedback_Command_Guide.md)
CMD_NEW_EFFECT, CMD_CONSTANT, CMD_PERIODIC, CMD_CONDITION, CMD_EFFECT_OP, CMD_CONTROL = 603, 604, 606, 607, 609, 610
PARAM_FFB_ENABLE = 312
CTRL_STOP_CALC, CTRL_START, CTRL_RESET, CTRL_STOP_ALL = 0, 1, 2, 3
OP_STOP, OP_START, OP_FREE = 0, 1, 2
FX_CONSTANT, FX_SQUARE, FX_SINE, FX_TRIANGLE, FX_SPRING, FX_DAMPER, FX_INERTIA, FX_FRICTION = 1, 3, 4, 5, 8, 9, 10, 11
AXIS_XY = 0b111
HOLD = 65535
# MEASURED 2026-12-02 (catalog_all.py, see FINDINGS.md): every effect acts on ONE axis, picked by its direction
# angle (degrees x 100). 0 = forward/back (pitch on a default setup), 9000 = left/right.
ANGLE_PITCH, ANGLE_ROLL = 0, 9000


class MozaValue(C.Structure):
    _pack_ = 1


class _List(C.Structure):
    _pack_ = 1
    _fields_ = [("items", C.POINTER(MozaValue)), ("size", C.c_uint32)]


class _Str(C.Structure):
    _pack_ = 1
    _fields_ = [("data", C.c_char_p), ("size", C.c_uint32)]


class _Data(C.Union):
    _pack_ = 1
    _fields_ = [("intValue", C.c_int64), ("uintValue", C.c_uint64), ("doubleValue", C.c_double),
                ("boolValue", C.c_uint8), ("stringValue", _Str), ("listValue", _List)]


MozaValue._fields_ = [("type", C.c_int32), ("data", _Data)]
assert C.sizeof(MozaValue) == 16, C.sizeof(MozaValue)  # moza.h is #pragma pack(1)


class DeviceInfo(C.Structure):
    _pack_ = 1
    _fields_ = [("id", C.c_uint32), ("name", C.c_char * 64), ("portName", C.c_char * 256),
                ("vendorId", C.c_uint16), ("productId", C.c_uint16), ("category", C.c_int32),
                ("type", C.c_int32), ("state", C.c_int32), ("hidDeviceCount", C.c_uint8),
                ("reserved", C.c_void_p)]


assert C.sizeof(DeviceInfo) == 349, C.sizeof(DeviceInfo)


class MozaError(RuntimeError):
    pass


ERRS = {-1: "UNKNOWN", 0: "NO_ERROR", 1: "SERVICE_NOT_FOUND (is MOZA Cockpit / DeviceService running?)",
        2: "SERVICE_VERSION_MISMATCH", 3: "INVALID_ARGUMENT", 4: "NOT_INITIALIZED", 5: "ALREADY_INITIALIZED",
        6: "BUFFER_TOO_SMALL", 7: "DEVICE_NOT_FOUND", 8: "DEVICE_NOT_OPEN", 9: "INVALID_HANDLE", 10: "BUSY",
        11: "TIMEOUT", 12: "NOT_SUPPORTED", 13: "PARAMETER_READ_COMMAND_ERROR",
        14: "PARAMETER_WRITE_COMMAND_ERROR", 15: "INDEX_OUT_OF_BOUNDS", 16: "PENDING"}


def _check(err, what):
    if err != 0:
        raise MozaError(f"{what} failed: {ERRS.get(err, err)}")


class Sdk:
    def __init__(self, path=DLL):
        self.d = C.CDLL(path)
        d = self.d
        d.Moza_Initialize.restype = C.c_int
        d.Moza_Shutdown.restype = None
        d.Moza_GetSdkVersionString.restype = C.c_char_p
        d.Moza_DeviceGetList.argtypes = [C.c_void_p, C.POINTER(C.c_uint32)]
        d.Moza_DeviceOpen.argtypes = [C.c_uint32, C.POINTER(C.c_void_p)]
        d.Moza_DeviceClose.argtypes = [C.c_void_p]
        d.Moza_DeviceParameterGetValueSync.argtypes = [C.c_void_p, C.c_int32, C.c_int32, C.POINTER(MozaValue)]
        d.Moza_DeviceCommandSend.argtypes = [C.c_void_p, C.c_int32, C.POINTER(MozaValue)]
        d.Moza_DeviceCommandSendSync.argtypes = [C.c_void_p, C.c_int32, C.POINTER(MozaValue), C.c_int32,
                                                 C.POINTER(MozaValue)]
        d.Moza_ValueDestroy.argtypes = [C.POINTER(MozaValue)]
        d.Moza_ValueDestroy.restype = None

    def initialize(self):
        _check(self.d.Moza_Initialize(), "Moza_Initialize")
        return self.d.Moza_GetSdkVersionString().decode()

    def shutdown(self):
        self.d.Moza_Shutdown()

    def devices(self, wait_s=5.0):
        n = C.c_uint32(0)
        deadline = time.time() + wait_s
        while True:  # the service may need a moment to enumerate after initialize
            _check(self.d.Moza_DeviceGetList(None, C.byref(n)), "Moza_DeviceGetList(count)")
            if n.value or time.time() > deadline:
                break
            time.sleep(0.15)
        arr = (DeviceInfo * max(n.value, 1))()
        _check(self.d.Moza_DeviceGetList(arr, C.byref(n)), "Moza_DeviceGetList")
        return [arr[i] for i in range(n.value)]


def _list(values):
    """values: [(VT_INT|VT_UINT, number), ...] -> (top-level MozaValue, keepalive)."""
    items = (MozaValue * len(values))()
    for i, (vt, v) in enumerate(values):
        items[i].type = vt
        if vt == VT_UINT:
            items[i].data.uintValue = int(v)
        else:
            items[i].data.intValue = int(v)
    top = MozaValue()
    top.type = VT_LIST
    top.data.listValue.items = C.cast(items, C.POINTER(MozaValue))
    top.data.listValue.size = len(values)
    return top, items


class FlightBase:
    """One open AS flight base. Use as a context manager: exiting ALWAYS stops all effects."""

    def __init__(self, sdk, info, max_fraction=0.25):
        if not 0 < max_fraction <= 1:
            raise ValueError("max_fraction must be in (0, 1]")
        self.sdk, self.info, self.ceiling = sdk, info, int(10000 * max_fraction)
        self.h = C.c_void_p()
        _check(sdk.d.Moza_DeviceOpen(info.id, C.byref(self.h)), "Moza_DeviceOpen")

    def cap(self, v):
        """The ONLY path a force value takes to the base."""
        return max(-self.ceiling, min(self.ceiling, int(v)))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
        return False

    def _send(self, cmd, values, sync=False, timeout_ms=200):
        top, keep = _list(values) if values else (None, None)
        arg = C.byref(top) if top is not None else None
        if sync:
            res = MozaValue()
            err = self.sdk.d.Moza_DeviceCommandSendSync(self.h, cmd, arg, timeout_ms, C.byref(res))
            _check(err, f"command {cmd}")
            out = res.data.intValue if res.type in (VT_INT, VT_UINT) else None
            if res.type == VT_LIST and res.data.listValue.size:
                it = res.data.listValue.items[0]
                out = it.data.intValue if it.type in (VT_INT, VT_UINT) else None
            self.sdk.d.Moza_ValueDestroy(C.byref(res))
            return out
        _check(self.sdk.d.Moza_DeviceCommandSend(self.h, cmd, arg), f"command {cmd}")
        del keep
        return None

    def ffb_enabled(self):
        v = MozaValue()
        _check(self.sdk.d.Moza_DeviceParameterGetValueSync(self.h, PARAM_FFB_ENABLE, 500, C.byref(v)),
               "read FFB enable")
        val = v.data.intValue if v.type in (VT_INT, VT_UINT, VT_BOOL) else None
        self.sdk.d.Moza_ValueDestroy(C.byref(v))
        return val

    def control(self, code, sync=True):
        return self._send(CMD_CONTROL, [(VT_UINT, code)], sync=sync)

    def new_effect(self, fx_type, index):
        got = self._send(CMD_NEW_EFFECT, [(VT_UINT, fx_type), (VT_UINT, index)], sync=True)
        if not got:
            raise MozaError(f"registering effect type {fx_type} at index {index} returned {got}")
        return got

    def effect_op(self, index, op):
        return self._send(CMD_EFFECT_OP, [(VT_UINT, index), (VT_UINT, op)])

    def periodic(self, index, magnitude, period_ms, duration=HOLD, offset=0, phase=0, angle=ANGLE_PITCH):
        """Vibration on ONE axis: angle ANGLE_PITCH (forward/back) or ANGLE_ROLL (left/right). offset leans it."""
        return self._send(CMD_PERIODIC, [(VT_UINT, index), (VT_INT, self.cap(abs(magnitude))),
                                         (VT_INT, self.cap(offset)), (VT_UINT, phase),
                                         (VT_UINT, max(1, int(period_ms))), (VT_UINT, duration), (VT_UINT, AXIS_XY),
                                         (VT_UINT, angle), (VT_UINT, angle)])

    def constant(self, index, magnitude, duration=HOLD, direction_x=0, direction_y=0, axis="y"):
        """Steady push. Positive/negative magnitude = opposite directions. enableAxis is a 3-field struct for
        this command only (X, Y, DirectionEnable), sent as three INTs, per MOZA's guide and the AB6 reference.
        axis "y" = pitch (forward/back), "x" = roll (left/right).
        MEASURED 2026-12-02 (kicktest.py, motor torque): X-only (1,0,1) at angle 0 gives NO force; the base wants
        X+Y enabled with the direction angle at 90 deg (9000). Y is (0,1,1) at angle 0, as MOZA's example shows."""
        if axis == "x":
            axes, direction_x, direction_y = (1, 1, 1), 9000, 9000
        else:
            axes = (0, 1, 1)
        return self._send(CMD_CONSTANT, [(VT_UINT, index), (VT_INT, self.cap(magnitude)), (VT_UINT, duration)] +
                          [(VT_INT, a) for a in axes] + [(VT_UINT, direction_x), (VT_UINT, direction_y)])

    def ramp(self, index, start_level, end_level, duration):
        return self._send(605, [(VT_UINT, index), (VT_UINT, self.cap(abs(start_level))),
                                (VT_UINT, self.cap(abs(end_level))), (VT_UINT, duration), (VT_UINT, AXIS_XY),
                                (VT_UINT, 0), (VT_UINT, 0)])

    def condition(self, index, coefficient, saturation=10000, dead_band=0, center=0, duration=HOLD,
                  angle=ANGLE_PITCH):
        """Spring / damper / friction / inertia on ONE axis (see periodic). MEASURED: the base ignores `center`."""
        c = self.cap(abs(coefficient))
        return self._send(CMD_CONDITION, [(VT_UINT, index), (VT_UINT, 0), (VT_INT, center), (VT_INT, c),
                                          (VT_INT, c), (VT_UINT, self.cap(saturation)), (VT_UINT, self.cap(saturation)),
                                          (VT_UINT, dead_band), (VT_UINT, duration), (VT_UINT, AXIS_XY),
                                          (VT_UINT, angle), (VT_UINT, angle)])

    def close(self):
        if not self.h:
            return
        try:
            self.control(CTRL_STOP_ALL, sync=True)
        except MozaError as e:
            print("warning: stop-all on close failed:", e)
        finally:
            self.sdk.d.Moza_DeviceClose(self.h)
            self.h = C.c_void_p()


def find_flight_base(devs):
    for d in devs:
        if d.category == DC_AS and (d.type & DT_AS_FLIGHTBASE):
            return d
    return None
