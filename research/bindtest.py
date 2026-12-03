"""Hands-OFF: does the SDK spring start working once it is bound with Main_DynamicConditionForceBind_Aileron (360)
and _Elevator (363)? MOZA's guide: "Some dynamic condition-force effects also require [these] to be written after
registration." Reads the originals first and ALWAYS restores them. Sub approved this test 2026-12-02.
"""
import ctypes as C
import time
import moza

BIND = {360: "Aileron (left/right)", 363: "Elevator (forward/back)"}


class JoyInfo(C.Structure):
    _fields_ = [(f, C.c_uint32) for f in ("dwSize", "dwFlags", "x", "y", "z", "r", "u", "v", "dwButtons",
                                          "dwButtonNumber", "dwPOV", "r1", "r2")]


winmm = C.WinDLL("winmm")


def pos():
    i = JoyInfo(dwSize=C.sizeof(JoyInfo), dwFlags=0xFF)
    return ((i.x - 32768) / 327.68, (i.y - 32768) / 327.68) if winmm.joyGetPosEx(1, C.byref(i)) == 0 else (0.0, 0.0)


sdk = moza.Sdk()
sdk.initialize()
d = sdk.d
d.Moza_DeviceParameterSetValueSync.argtypes = [C.c_void_p, C.c_int32, C.POINTER(moza.MozaValue), C.c_int32,
                                               C.POINTER(moza.MozaValue)]


def get(h, pid):
    v = moza.MozaValue()
    moza._check(d.Moza_DeviceParameterGetValueSync(h, pid, 500, C.byref(v)), f"get {pid}")
    out = (v.type, v.data.intValue if v.type == moza.VT_INT else v.data.uintValue if v.type == moza.VT_UINT
           else v.data.doubleValue)
    d.Moza_ValueDestroy(C.byref(v))
    return out


def set_(h, pid, typ, val):
    v = moza.MozaValue()
    v.type = typ
    if typ == moza.VT_INT:
        v.data.intValue = int(val)
    elif typ == moza.VT_UINT:
        v.data.uintValue = int(val)
    else:
        v.data.doubleValue = float(val)
    res = moza.MozaValue()
    err = d.Moza_DeviceParameterSetValueSync(h, pid, C.byref(v), 500, C.byref(res))
    d.Moza_ValueDestroy(C.byref(res))
    return err


def spring_run(fb, sp, label, center):
    time.sleep(1.5)
    x0, y0 = pos()
    t0, last, peak = time.time(), 0.0, [0.0, 0.0]
    while time.time() - t0 < 2.0:
        if time.time() - last >= 0.25:
            fb.condition(sp, 10000, center=center, duration=600)
            fb.effect_op(sp, moza.OP_START)
            last = time.time()
        x, y = pos()
        peak = [max(peak[0], abs(x - x0)), max(peak[1], abs(y - y0))]
        time.sleep(0.005)
    print(f"{label}: stick moved left/right {peak[0]:.1f}%, forward/back {peak[1]:.1f}%", flush=True)
    fb.effect_op(sp, moza.OP_STOP)


try:
    with moza.FlightBase(sdk, moza.find_flight_base(sdk.devices()), max_fraction=1.0) as fb:
        original = {pid: get(fb.h, pid) for pid in BIND}
        print("original bindings:", {BIND[p]: v[1] for p, v in original.items()}, flush=True)
        try:
            fb.control(moza.CTRL_RESET)
            fb.control(moza.CTRL_START)
            sp = fb.new_effect(moza.FX_SPRING, 1)
            spring_run(fb, sp, "UNBOUND spring, centre +50%", 5000)
            for pid in BIND:
                err = set_(fb.h, pid, original[pid][0], sp)
                print(f"bind {BIND[pid]} -> effect {sp}: {moza.ERRS.get(err, err)}; now {get(fb.h, pid)[1]}", flush=True)
            spring_run(fb, sp, "BOUND spring, centre +50%", 5000)
            spring_run(fb, sp, "BOUND spring, centre -50%", -5000)
        finally:
            fb.control(moza.CTRL_STOP_ALL)
            for pid, (typ, val) in original.items():
                set_(fb.h, pid, typ, val)
            print("RESTORED:", {BIND[p]: get(fb.h, p)[1] for p in BIND}, flush=True)
finally:
    sdk.shutdown()
