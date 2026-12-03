"""Are MOZA Cockpit's Spring/Damper sliders (params 87/88) the volume knobs for SDK spring/damper effects?
Raises them, runs handsoff.py, and ALWAYS restores the original values (read first), then reads them back.
usage: python gaintest.py [spring=50] [damper=50]      Sub approved this test 2026-12-02.
"""
import ctypes as C
import subprocess
import sys
import moza

TARGET = {87: int(sys.argv[1]) if len(sys.argv) > 1 else 50, 88: int(sys.argv[2]) if len(sys.argv) > 2 else 50}
NAMES = {87: "Spring", 88: "Damper"}


def with_base(fn):
    """Opens the base, runs fn(sdk, handle), closes."""
    sdk = moza.Sdk()
    sdk.initialize()
    sdk.d.Moza_DeviceParameterSetValueSync.argtypes = [C.c_void_p, C.c_int32, C.POINTER(moza.MozaValue), C.c_int32,
                                                      C.POINTER(moza.MozaValue)]
    try:
        dev = moza.find_flight_base(sdk.devices())
        h = C.c_void_p()
        moza._check(sdk.d.Moza_DeviceOpen(dev.id, C.byref(h)), "open")
        try:
            return fn(sdk, h)
        finally:
            sdk.d.Moza_DeviceClose(h)
    finally:
        sdk.shutdown()


def get(sdk, h, pid):
    v = moza.MozaValue()
    moza._check(sdk.d.Moza_DeviceParameterGetValueSync(h, pid, 500, C.byref(v)), f"get {pid}")
    out = (v.type, v.data.intValue if v.type == moza.VT_INT else v.data.uintValue if v.type == moza.VT_UINT
           else v.data.doubleValue)
    sdk.d.Moza_ValueDestroy(C.byref(v))
    return out


def set_(sdk, h, pid, typ, val):
    v = moza.MozaValue()
    v.type = typ
    if typ == moza.VT_INT:
        v.data.intValue = int(val)
    elif typ == moza.VT_UINT:
        v.data.uintValue = int(val)
    else:
        v.data.doubleValue = float(val)
    res = moza.MozaValue()
    moza._check(sdk.d.Moza_DeviceParameterSetValueSync(h, pid, C.byref(v), 500, C.byref(res)), f"set {pid}")
    sdk.d.Moza_ValueDestroy(C.byref(res))


original = with_base(lambda sdk, h: {pid: get(sdk, h, pid) for pid in TARGET})
print("original:", {NAMES[p]: v[1] for p, v in original.items()}, flush=True)
try:
    with_base(lambda sdk, h: [set_(sdk, h, pid, original[pid][0], val) for pid, val in TARGET.items()])
    print("raised to:", with_base(lambda sdk, h: {NAMES[p]: get(sdk, h, p)[1] for p in TARGET}), flush=True)
    subprocess.run([sys.executable, "-u", "handsoff.py"], check=False)
finally:
    with_base(lambda sdk, h: [set_(sdk, h, pid, typ, val) for pid, (typ, val) in original.items()])
    print("RESTORED:", with_base(lambda sdk, h: {NAMES[p]: get(sdk, h, p)[1] for p in TARGET}), flush=True)
