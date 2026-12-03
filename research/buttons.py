"""Read-only: watch the MOZA devices' buttons through MOZA's SDK and print each press. Sends no force.
usage: python buttons.py [seconds=15]
"""
import ctypes as C
import sys
import time
import moza


class HidInfo(C.Structure):
    _pack_ = 1
    _fields_ = [("vendorId", C.c_uint16), ("productId", C.c_uint16), ("interfaceNumber", C.c_int8),
                ("collectionNumber", C.c_int8), ("productName", C.c_char * 64), ("axisCount", C.c_uint8),
                ("buttonCount", C.c_uint8)]


class Axis(C.Structure):
    _pack_ = 1
    _fields_ = [("raw", C.c_int32), ("norm", C.c_float)]


class InputState(C.Structure):
    _pack_ = 1
    _fields_ = [("timestamp", C.c_int64), ("axes", Axis * 10), ("buttons", C.c_uint8 * 16)]


assert C.sizeof(HidInfo) == 72 and C.sizeof(InputState) == 104

SECONDS = float(sys.argv[1]) if len(sys.argv) > 1 else 15
sdk = moza.Sdk()
sdk.initialize()
d = sdk.d
d.Moza_DeviceHidGetList.argtypes = [C.c_void_p, C.c_void_p, C.POINTER(C.c_uint32)]
d.Moza_DeviceHidOpen.argtypes = [C.c_void_p, C.c_uint8]
d.Moza_DeviceHidClose.argtypes = [C.c_void_p, C.c_uint8]
d.Moza_DeviceHidGetInputState.argtypes = [C.c_void_p, C.c_uint8, C.POINTER(InputState)]
opened = []
try:
    for dev in sdk.devices():
        name = dev.name.decode(errors="replace")
        h = C.c_void_p()
        if d.Moza_DeviceOpen(dev.id, C.byref(h)) != 0:
            print("cannot open", name)
            continue
        n = C.c_uint32(0)
        d.Moza_DeviceHidGetList(h, None, C.byref(n))
        arr = (HidInfo * max(n.value, 1))()
        d.Moza_DeviceHidGetList(h, arr, C.byref(n))
        for i in range(n.value):
            err = d.Moza_DeviceHidOpen(h, i)
            print(f"{name}: hid {i} '{arr[i].productName.decode(errors='replace')}' axes {arr[i].axisCount} "
                  f"buttons {arr[i].buttonCount} open={moza.ERRS.get(err, err)}", flush=True)
            if err == 0:
                opened.append((name, h, i))
    print(f"--- press the trigger (and anything else) now, watching for {SECONDS:.0f} s ---", flush=True)
    prev = {}
    end = time.time() + SECONDS
    while time.time() < end:
        for name, h, i in opened:
            st = InputState()
            if d.Moza_DeviceHidGetInputState(h, i, C.byref(st)) != 0:
                continue
            pressed = {b + 1 for b in range(128) if st.buttons[b // 8] & (1 << (b % 8))}
            old = prev.get((name, i), set())
            for b in sorted(pressed - old):
                print(f"{time.strftime('%H:%M:%S')} {name} hid {i}: button {b} DOWN", flush=True)
            for b in sorted(old - pressed):
                print(f"{time.strftime('%H:%M:%S')} {name} hid {i}: button {b} up", flush=True)
            prev[(name, i)] = pressed
        time.sleep(0.01)
finally:
    for name, h, i in opened:
        d.Moza_DeviceHidClose(h, i)
    sdk.shutdown()
