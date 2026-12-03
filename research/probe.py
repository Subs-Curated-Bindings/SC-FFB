"""Read-only check: can we reach the AB6 through MOZA's SDK? Sends NO force.
usage: python probe.py
"""
import moza

sdk = moza.Sdk()
print("SDK", sdk.initialize())
try:
    devs = sdk.devices()
    for d in devs:
        print(f"  device id={d.id} name={d.name.decode(errors='replace')!r} category={d.category} "
              f"type={d.type} state={d.state} vid={d.vendorId:04X} pid={d.productId:04X} hid={d.hidDeviceCount}")
    fb = moza.find_flight_base(devs)
    if not fb:
        raise SystemExit("no AS flight base found")
    h = moza.C.c_void_p()
    moza._check(sdk.d.Moza_DeviceOpen(fb.id, moza.C.byref(h)), "open")
    v = moza.MozaValue()
    moza._check(sdk.d.Moza_DeviceParameterGetValueSync(h, moza.PARAM_FFB_ENABLE, 500, moza.C.byref(v)), "read 312")
    print("FFB enable parameter (312): type", v.type, "value", v.data.intValue)
    sdk.d.Moza_ValueDestroy(moza.C.byref(v))
    sdk.d.Moza_DeviceClose(h)
finally:
    sdk.shutdown()
