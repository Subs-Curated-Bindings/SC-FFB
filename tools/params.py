"""Read-only: list the flight base's parameters and their current values. Sends no force.
usage: python params.py [name-filter-regex]
"""
import re
import sys
import ctypes as C
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))))
import moza  # noqa: E402


class ParamInfo(C.Structure):
    _pack_ = 1
    _fields_ = [("id", C.c_int32), ("name", C.c_char * 64), ("readable", C.c_uint8), ("writable", C.c_uint8),
                ("reserved", C.c_void_p)]


pat = re.compile(sys.argv[1] if len(sys.argv) > 1 else ".", re.I)
sdk = moza.Sdk()
sdk.initialize()
try:
    info = moza.find_flight_base(sdk.devices())
    h = C.c_void_p()
    moza._check(sdk.d.Moza_DeviceOpen(info.id, C.byref(h)), "open")
    n = C.c_uint32(0)
    sdk.d.Moza_DeviceParameterGetList.argtypes = [C.c_void_p, C.c_void_p, C.POINTER(C.c_uint32)]
    moza._check(sdk.d.Moza_DeviceParameterGetList(h, None, C.byref(n)), "param count")
    arr = (ParamInfo * n.value)()
    moza._check(sdk.d.Moza_DeviceParameterGetList(h, arr, C.byref(n)), "param list")
    print(f"{n.value} parameters")
    for p in arr[: n.value]:
        name = p.name.decode(errors="replace")
        if not pat.search(name):
            continue
        val = "-"
        if p.readable:
            v = moza.MozaValue()
            err = sdk.d.Moza_DeviceParameterGetValueSync(h, p.id, 400, C.byref(v))
            if err == 0:
                val = {moza.VT_INT: v.data.intValue, moza.VT_UINT: v.data.uintValue, moza.VT_BOOL: v.data.boolValue,
                       moza.VT_DOUBLE: round(v.data.doubleValue, 3)}.get(v.type, f"<type {v.type}>")
                sdk.d.Moza_ValueDestroy(C.byref(v))
            else:
                val = f"<{moza.ERRS.get(err, err)}>"
        print(f"{p.id:5d} {'rw' if p.writable else 'r-'} {name:48s} {val}")
    sdk.d.Moza_DeviceClose(h)
finally:
    sdk.shutdown()
