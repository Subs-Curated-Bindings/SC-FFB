"use strict";
// Game controllers read straight from Windows' HID API (hid.dll + setupapi.dll through koffi), for the flight inputs.
//
// Why not winmm joyGetPosEx (what guns.cjs Trigger uses for the fire buttons): it reports 32 buttons and 6 axes. vJoy
// devices have up to 128 buttons and 8 axes, and Joystick Gremlin profiles use buttons above 32 (Sub 2026-12-18: boost
// is virtual joystick 1 button 62, invisible to winmm). HID reports every button and axis the device describes.
//
// Measured on Sub's PC 2026-12-18: each vJoy device is one HID top-level collection (VID 1234, PID BEAD, usage page 1
// usage 4), its report ID = the vJoy device number = Joystick Gremlin's "virtual joystick N". Axes X..Dial (usages
// 0x30-0x37) range 0..32767. vJoy refuses HidD_GetInputReport (error 50) and only sends a report when its feeder
// changes something, so a device's state is unknown until the first report after it is opened. Reads are overlapped
// ReadFile calls checked every tick, never a blocking read. HidHide hides the real devices from this app; the vJoy
// devices stay visible, and they are what the game sees.
//
// Device ids: "vjoy-<n>" for vJoy device n, else "<vid>:<pid>" (plus ":colNN" for a multi-collection device), which
// stays the same whatever order Windows lists them in. Names: "vJoy <n>", else the product string.
//
// HidHide: a device HidHide hides is not listed at all (and its other interfaces answer "access denied"). On Sub's PC
// HidHide hides the real sticks (MOZA 346E, VKB 231D) from everything but Joystick Gremlin, the game included: JG
// feeds them into vJoy (stick pitch = vJoy 2 Y, throttle levers = vJoy 1 Rx/Ry), and vJoy is what the game flies by,
// so vJoy is the right thing to read. A vJoy stick in motion sends ~1,000 reports a second.
let koffi = null;   // loaded on first use, so the id helpers work without it (tests)

const AXES = ["x", "y", "z", "rx", "ry", "rz", "slider", "dial"];   // generic desktop usages 0x30..0x37
const AXIS_LABEL = { x: "X", y: "Y", z: "Z", rx: "Rx", ry: "Ry", rz: "Rz", slider: "Slider", dial: "Dial" };
const GAME = [4, 5, 8];   // joystick, gamepad, multi-axis controller
const HIDP_OK = 0x110000, STATUS_PENDING = 0x103n, ERROR_IO_PENDING = 997;
// Read buffers whose cancel had not finished when the device was closed. Windows may still write into them, so they
// must never be freed: kept here for the life of the process (a few bytes, and only if a driver ignores the cancel).
const abandoned = [];

/** "vjoy-1" -> "vJoy 1" (Joystick Gremlin calls it virtual joystick 1); other ids as they are. */
const deviceLabel = (id) => (/^vjoy-\d+$/.test(id) ? `vJoy ${id.slice(5)}` : id);

let API = null;
function api() {
  if (API) return API;
  koffi = require("koffi");
  const GUID = koffi.struct("SCFFB_GUID", { Data1: "uint32", Data2: "uint16", Data3: "uint16", Data4: koffi.array("uint8", 8) });
  koffi.struct("SCFFB_IFDATA", { cbSize: "uint32", guid: GUID, Flags: "uint32", Reserved: "uintptr" });
  koffi.struct("SCFFB_HIDD_ATTRIBUTES", { Size: "uint32", VendorID: "uint16", ProductID: "uint16", VersionNumber: "uint16" });
  koffi.struct("SCFFB_HIDP_CAPS", { Usage: "uint16", UsagePage: "uint16", InputReportByteLength: "uint16", OutputReportByteLength: "uint16",
    FeatureReportByteLength: "uint16", Reserved: koffi.array("uint16", 17), NumberLinkCollectionNodes: "uint16", NumberInputButtonCaps: "uint16",
    NumberInputValueCaps: "uint16", NumberInputDataIndices: "uint16", NumberOutputButtonCaps: "uint16", NumberOutputValueCaps: "uint16",
    NumberOutputDataIndices: "uint16", NumberFeatureButtonCaps: "uint16", NumberFeatureValueCaps: "uint16", NumberFeatureDataIndices: "uint16" });
  // HIDP_VALUE_CAPS and HIDP_BUTTON_CAPS are both 72 bytes; only the fields used here are named
  const VCAPS = koffi.struct("SCFFB_HIDP_VALUE_CAPS", { UsagePage: "uint16", ReportID: "uint8", IsAlias: "uint8", BitField: "uint16",
    LinkCollection: "uint16", LinkUsage: "uint16", LinkUsagePage: "uint16", IsRange: "uint8", IsStringRange: "uint8", IsDesignatorRange: "uint8",
    IsAbsolute: "uint8", HasNull: "uint8", Reserved: "uint8", BitSize: "uint16", ReportCount: "uint16", Reserved2: koffi.array("uint16", 5),
    UnitsExp: "uint32", Units: "uint32", LogicalMin: "int32", LogicalMax: "int32", PhysicalMin: "int32", PhysicalMax: "int32",
    UsageMin: "uint16", UsageMax: "uint16", Rest: koffi.array("uint16", 6) });
  const BCAPS = koffi.struct("SCFFB_HIDP_BUTTON_CAPS", { UsagePage: "uint16", ReportID: "uint8", IsAlias: "uint8", BitField: "uint16",
    LinkCollection: "uint16", LinkUsage: "uint16", LinkUsagePage: "uint16", IsRange: "uint8", IsStringRange: "uint8", IsDesignatorRange: "uint8",
    IsAbsolute: "uint8", ReportCount: "uint16", Reserved2: "uint16", Reserved: koffi.array("uint32", 9), UsageMin: "uint16", UsageMax: "uint16",
    Rest: koffi.array("uint16", 6) });
  const setupapi = koffi.load("setupapi.dll"), hid = koffi.load("hid.dll"), k32 = koffi.load("kernel32.dll");
  API = {
    VCAPS, BCAPS,
    HidD_GetHidGuid: hid.func("void __stdcall HidD_GetHidGuid(_Out_ SCFFB_GUID *g)"),
    GetClassDevs: setupapi.func("void * __stdcall SetupDiGetClassDevsW(SCFFB_GUID *g, void *e, void *w, uint32 flags)"),
    EnumIf: setupapi.func("bool __stdcall SetupDiEnumDeviceInterfaces(void *set, void *dev, SCFFB_GUID *g, uint32 i, _Inout_ SCFFB_IFDATA *d)"),
    IfDetail: setupapi.func("bool __stdcall SetupDiGetDeviceInterfaceDetailW(void *set, SCFFB_IFDATA *d, void *detail, uint32 size, _Out_ uint32 *req, void *dev)"),
    DestroyList: setupapi.func("bool __stdcall SetupDiDestroyDeviceInfoList(void *set)"),
    CreateFileW: k32.func("void * __stdcall CreateFileW(str16 p, uint32 acc, uint32 share, void *sa, uint32 disp, uint32 flags, void *t)"),
    CloseHandle: k32.func("bool __stdcall CloseHandle(void *h)"),
    ReadFile: k32.func("bool __stdcall ReadFile(void *h, void *buf, uint32 n, void *got, void *ov)"),
    CancelIoEx: k32.func("bool __stdcall CancelIoEx(void *h, void *ov)"),
    GetOverlappedResultEx: k32.func("bool __stdcall GetOverlappedResultEx(void *h, void *ov, _Out_ uint32 *n, uint32 ms, bool alertable)"),
    GetLastError: k32.func("uint32 __stdcall GetLastError()"),
    GetAttributes: hid.func("bool __stdcall HidD_GetAttributes(void *h, _Inout_ SCFFB_HIDD_ATTRIBUTES *a)"),
    GetPreparsed: hid.func("bool __stdcall HidD_GetPreparsedData(void *h, _Out_ void **pp)"),
    FreePreparsed: hid.func("bool __stdcall HidD_FreePreparsedData(void *pp)"),
    GetCaps: hid.func("uint32 __stdcall HidP_GetCaps(void *pp, _Out_ SCFFB_HIDP_CAPS *c)"),
    GetValueCaps: hid.func("uint32 __stdcall HidP_GetValueCaps(int t, void *caps, _Inout_ uint16 *n, void *pp)"),
    GetButtonCaps: hid.func("uint32 __stdcall HidP_GetButtonCaps(int t, void *caps, _Inout_ uint16 *n, void *pp)"),
    GetProduct: hid.func("bool __stdcall HidD_GetProductString(void *h, _Out_ uint8 *buf, uint32 n)"),
    SetBuffers: hid.func("bool __stdcall HidD_SetNumInputBuffers(void *h, uint32 n)"),
    GetUsages: hid.func("uint32 __stdcall HidP_GetUsages(int t, uint16 page, uint16 link, _Out_ uint16 *list, _Inout_ uint32 *n, void *pp, uint8 *rep, uint32 len)"),
    GetUsageValue: hid.func("uint32 __stdcall HidP_GetUsageValue(int t, uint16 page, uint16 link, uint16 usage, _Out_ uint32 *v, void *pp, uint8 *rep, uint32 len)"),
  };
  return API;
}

const invalid = (h) => !h || koffi.address(h) === 0xffffffffffffffffn;

/** Every HID interface path Windows lists (present devices only). */
function paths() {
  const a = api();
  const g = {};
  a.HidD_GetHidGuid(g);
  const set = a.GetClassDevs(g, null, null, 0x12);   // DIGCF_PRESENT | DIGCF_DEVICEINTERFACE
  const out = [];
  try {
    for (let i = 0; i < 256; i++) {
      const d = { cbSize: 32 };
      if (!a.EnumIf(set, null, g, i, d)) break;
      const buf = Buffer.alloc(2048);
      buf.writeUInt32LE(8, 0);   // SP_DEVICE_INTERFACE_DETAIL_DATA_W.cbSize on 64-bit
      if (a.IfDetail(set, d, buf, buf.length, [0], null)) out.push(buf.toString("utf16le", 4).split("\0")[0]);
    }
  } finally {
    a.DestroyList(set);
  }
  return out;
}

const hex4 = (n) => n.toString(16).padStart(4, "0");

/** One game controller: its axes' ranges, an overlapped read in flight, and its last state. */
class Controller {
  /** -> a Controller, or null if the path is not a game controller (or cannot be opened for reading). */
  static open(path) {
    const a = api();
    const h0 = a.CreateFileW(path, 0, 3, null, 3, 0, null);   // no access: attributes and caps only
    if (invalid(h0)) return null;
    let pp = null, info = null;
    try {
      const attr = { Size: 12 };
      if (!a.GetAttributes(h0, attr)) return null;
      const ppo = [null];
      if (!a.GetPreparsed(h0, ppo)) return null;
      pp = ppo[0];
      const caps = {};
      if (a.GetCaps(pp, caps) !== HIDP_OK || caps.UsagePage !== 1 || !GAME.includes(caps.Usage)) return null;
      const name = Buffer.alloc(256);
      info = { vid: attr.VendorID, pid: attr.ProductID, caps, product: a.GetProduct(h0, name, 256) ? name.toString("utf16le").split("\0")[0] : "" };
    } finally {
      a.CloseHandle(h0);
      if (pp && !info) a.FreePreparsed(pp);
    }
    const h = a.CreateFileW(path, 0x80000000, 3, null, 3, 0x40000000, null);   // GENERIC_READ, share r/w, OVERLAPPED
    if (invalid(h)) { a.FreePreparsed(pp); return null; }
    return new Controller(path, h, pp, info);
  }

  constructor(path, h, pp, { vid, pid, caps, product }) {
    const a = api();
    this.path = path; this.h = h; this.pp = pp;
    this.len = caps.InputReportByteLength;
    this.axes = {};       // name -> [min, max]
    let reportId = 0;
    const nv = [caps.NumberInputValueCaps];
    if (nv[0]) {
      const mem = koffi.alloc(a.VCAPS, nv[0]);
      if (a.GetValueCaps(0, mem, nv, pp) === HIDP_OK) {
        for (const v of koffi.decode(mem, a.VCAPS, nv[0])) {
          reportId = reportId || v.ReportID;
          if (v.UsagePage !== 1) continue;
          const lo = v.IsRange ? v.UsageMin : v.UsageMin, hi = v.IsRange ? v.UsageMax : v.UsageMin;
          for (let u = lo; u <= hi; u++) if (u >= 0x30 && u <= 0x37) this.axes[AXES[u - 0x30]] = [v.LogicalMin, v.LogicalMax];
        }
      }
      koffi.free(mem);
    }
    const nb = [caps.NumberInputButtonCaps];
    this.buttons = 0;
    if (nb[0]) {
      const mem = koffi.alloc(a.BCAPS, nb[0]);
      if (a.GetButtonCaps(0, mem, nb, pp) === HIDP_OK) {
        for (const b of koffi.decode(mem, a.BCAPS, nb[0])) {
          reportId = reportId || b.ReportID;
          if (b.UsagePage === 9) this.buttons = Math.max(this.buttons, b.IsRange ? b.UsageMax : b.UsageMin);
        }
      }
      koffi.free(mem);
    }
    const col = (path.match(/&col([0-9a-f]{2})/i) || [])[1];
    const vjoy = vid === 0x1234 && pid === 0xbead && reportId > 0;
    this.id = vjoy ? `vjoy-${reportId}` : `${hex4(vid)}:${hex4(pid)}${col ? `:col${col}` : ""}`;
    this.name = vjoy ? deviceLabel(this.id) : product || this.id;
    this.state = null;    // { axes: { x: -1..1, ... }, buttons: Set of pressed button numbers }, null until the first report
    this.reports = 0;
    this.dead = false;
    a.SetBuffers(h, 64);
    // The read buffer and the OVERLAPPED are Node Buffers, kept alive here: koffi passes their own memory to
    // ReadFile, and the kernel fills them in later. NOT koffi.alloc + koffi.view: Electron (the app's main process and
    // the engine's utility process) refuses external buffers ("This runtime does not support external buffers"), so
    // every report threw there while plain Node worked (2026-12-18: Detect hung in the settings window).
    this.buf = Buffer.alloc(this.len);
    this.ov = Buffer.alloc(32);   // OVERLAPPED; Internal (status) at 0, InternalHigh (bytes read) at 8
    this.pending = false;
  }

  decode(rep) {
    const a = api();
    const axes = {};
    for (const [name, [lo, hi]] of Object.entries(this.axes)) {
      const v = [0];
      if (a.GetUsageValue(0, 1, 0, 0x30 + AXES.indexOf(name), v, this.pp, rep, rep.length) === HIDP_OK && hi > lo) {
        axes[name] = Math.max(-1, Math.min(1, ((v[0] - lo) / (hi - lo)) * 2 - 1));
      }
    }
    const buttons = new Set();
    if (this.buttons) {
      const list = new Array(128).fill(0), n = [128];
      if (a.GetUsages(0, 9, 0, list, n, this.pp, rep, rep.length) === HIDP_OK) for (const b of list.slice(0, n[0])) buttons.add(b);
    }
    return { axes, buttons };
  }

  /** Starts a read; -> "pending", "done" (a report is in buf) or "error". */
  issue() {
    const a = api();
    this.ov.fill(0);
    if (a.ReadFile(this.h, this.buf, this.len, null, this.ov)) return "done";
    return a.GetLastError() === ERROR_IO_PENDING ? "pending" : "error";
  }

  /** Copies the report just read out of the read buffer (the next read reuses it). */
  grab(n) {
    this.reports++;
    return Buffer.from(this.buf.subarray(0, n || this.len));
  }

  /** Takes every report waiting (they come in order, newest last). With onReport, each one is decoded and passed to
   *  it (Detect: a quick flick must not be missed); without, only the newest is decoded. A vJoy stick in motion sends
   *  about 1,000 reports a second (measured 2026-12-18, Sub's vJoy 2), so the engine's 50 Hz tick takes ~20 at once. */
  poll(onReport) {
    if (this.dead) return;
    let newest = null;
    const got = (rep) => {
      if (onReport) { this.state = this.decode(rep); onReport(this.state); } else newest = rep;
    };
    for (let k = 0; k < 256; k++) {
      if (this.pending) {
        const status = this.ov.readBigUInt64LE(0), n = this.ov.readBigUInt64LE(8);
        if (status === STATUS_PENDING) break;
        this.pending = false;
        if (status !== 0n) { this.dead = true; break; }   // unplugged, or vJoy device switched off
        got(this.grab(Number(n)));
      }
      const r = this.issue();
      if (r === "error") { this.dead = true; break; }
      if (r === "pending") { this.pending = true; continue; }
      got(this.grab(this.len));
    }
    if (newest) this.state = this.decode(newest);
  }

  /** Cancels the read in flight and closes the device. Waits at most 500 ms for the cancel: a stop must never hang on
   *  a driver that does not answer it (if it doesn't, the buffers are kept alive, never freed). */
  close() {
    const a = api();
    if (this.pending) {
      a.CancelIoEx(this.h, this.ov);
      if (!a.GetOverlappedResultEx(this.h, this.ov, [0], 500, false) && this.ov.readBigUInt64LE(0) === STATUS_PENDING) {
        abandoned.push(this.buf, this.ov);
      }
      this.pending = false;
    }
    a.CloseHandle(this.h);
    a.FreePreparsed(this.pp);
    this.dead = true;
  }
}

/** The game controllers Windows lists. wanted = a Set of ids to open (null = all). Missing wanted ones, and dropped
 *  ones, are looked for again every `rescan` seconds. */
class Controllers {
  constructor(wanted = null, { rescan = 3.0, log = null } = {}) {
    this.wanted = wanted;
    this.rescan = rescan;
    this.log = log;
    this.open = new Map();   // path -> Controller
    this.nextScan = 0;
  }

  scan() {
    const seen = new Set();
    for (const path of paths()) {
      seen.add(path);
      if (this.open.has(path)) continue;
      const c = Controller.open(path);
      if (!c) continue;
      if (this.wanted && !this.wanted.has(c.id)) { c.close(); continue; }
      this.open.set(path, c);
      if (this.log) this.log(`inputs: ${c.name} found (${Object.keys(c.axes).map((x) => AXIS_LABEL[x]).join(" ")}, ${c.buttons} buttons)`);
    }
    for (const [path, c] of this.open) if (!seen.has(path)) { c.close(); this.open.delete(path); }
  }

  missing() {
    if (!this.wanted) return true;
    const have = new Set([...this.open.values()].map((c) => c.id));
    return [...this.wanted].some((id) => !have.has(id));
  }

  /** Reads what came in. onReport(id, state) for each report. */
  poll(now, onReport = null) {
    for (const [path, c] of this.open) {
      try {
        c.poll(onReport ? (s) => onReport(c.id, s) : null);
      } catch (e) {   // a bug reading one device must not stop the others, Detect or the engine
        if (this.log) this.log(`inputs: ${c.name} read failed (${e.message})`);
        c.dead = true;
      }
      if (c.dead) {
        if (this.log) this.log(`inputs: ${c.name} lost`);
        c.close();
        this.open.delete(path);
      }
    }
    if (now >= this.nextScan && (this.missing() || !this.open.size)) {
      this.nextScan = now + this.rescan;
      this.scan();
    }
  }

  /** -> the controller's state ({ axes, buttons }), or null (not found, or no report yet). */
  state(id) {
    for (const c of this.open.values()) if (c.id === id) return c.state;
    return null;
  }

  has(id) { return [...this.open.values()].some((c) => c.id === id); }

  /** -> the controller's name: "vJoy 1", or the product string ("MOZA AB6 ..."), or its id. */
  name(id) {
    for (const c of this.open.values()) if (c.id === id) return c.name;
    return deviceLabel(id);
  }

  /** -> [{ id, name }] of the open controllers. */
  list() { return [...this.open.values()].map((c) => ({ id: c.id, name: c.name })); }

  ids() { return [...new Set([...this.open.values()].map((c) => c.id))]; }

  close() {
    for (const c of this.open.values()) c.close();
    this.open.clear();
  }
}

module.exports = { AXES, AXIS_LABEL, Controllers, Controller, deviceLabel, paths };
