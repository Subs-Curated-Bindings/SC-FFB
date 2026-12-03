"""Read-only: watch every joystick Windows exposes (incl. Joystick Gremlin's vJoy devices) and print button presses.
Uses winmm joyGetPosEx (no dependencies). Sends nothing.
usage: python joybuttons.py [seconds=20]
"""
import ctypes as C
import ctypes.wintypes as W
import sys
import time

winmm = C.WinDLL("winmm")


class JOYCAPSW(C.Structure):
    _fields_ = [("wMid", W.WORD), ("wPid", W.WORD), ("szPname", W.WCHAR * 32), ("wXmin", W.UINT), ("wXmax", W.UINT),
                ("wYmin", W.UINT), ("wYmax", W.UINT), ("wZmin", W.UINT), ("wZmax", W.UINT), ("wNumButtons", W.UINT),
                ("wPeriodMin", W.UINT), ("wPeriodMax", W.UINT), ("wRmin", W.UINT), ("wRmax", W.UINT),
                ("wUmin", W.UINT), ("wUmax", W.UINT), ("wVmin", W.UINT), ("wVmax", W.UINT), ("wCaps", W.UINT),
                ("wMaxAxes", W.UINT), ("wNumAxes", W.UINT), ("wMaxButtons", W.UINT), ("szRegKey", W.WCHAR * 32),
                ("szOEMVxD", W.WCHAR * 260)]


class JOYINFOEX(C.Structure):
    _fields_ = [("dwSize", W.DWORD), ("dwFlags", W.DWORD), ("dwXpos", W.DWORD), ("dwYpos", W.DWORD),
                ("dwZpos", W.DWORD), ("dwRpos", W.DWORD), ("dwUpos", W.DWORD), ("dwVpos", W.DWORD),
                ("dwButtons", W.DWORD), ("dwButtonNumber", W.DWORD), ("dwPOV", W.DWORD), ("dwReserved1", W.DWORD),
                ("dwReserved2", W.DWORD)]


JOY_RETURNALL = 0xFF
SECONDS = float(sys.argv[1]) if len(sys.argv) > 1 else 20

devices = []
for jid in range(16):
    info = JOYINFOEX(dwSize=C.sizeof(JOYINFOEX), dwFlags=JOY_RETURNALL)
    if winmm.joyGetPosEx(jid, C.byref(info)) != 0:
        continue
    caps = JOYCAPSW()
    winmm.joyGetDevCapsW(jid, C.byref(caps), C.sizeof(caps))
    devices.append(jid)
    print(f"joystick {jid}: '{caps.szPname}' buttons {caps.wNumButtons} axes {caps.wNumAxes} "
          f"(vid {caps.wMid:04X} pid {caps.wPid:04X})", flush=True)
print(f"--- pull the trigger a few times now, watching {SECONDS:.0f} s (only buttons 1-32 are visible this way) ---",
      flush=True)
prev = {}
end = time.time() + SECONDS
while time.time() < end:
    for jid in devices:
        info = JOYINFOEX(dwSize=C.sizeof(JOYINFOEX), dwFlags=JOY_RETURNALL)
        if winmm.joyGetPosEx(jid, C.byref(info)) != 0:
            continue
        b = info.dwButtons
        old = prev.get(jid, b)
        for i in range(32):
            m = 1 << i
            if (b & m) and not (old & m):
                print(f"{time.strftime('%H:%M:%S')} joystick {jid}: button {i + 1} DOWN", flush=True)
            if (old & m) and not (b & m):
                print(f"{time.strftime('%H:%M:%S')} joystick {jid}: button {i + 1} up", flush=True)
        prev[jid] = b
    time.sleep(0.01)
