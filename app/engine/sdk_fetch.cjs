"use strict";
// Gets MOZA's SDK file (MOZA_SDK.dll) from MOZA's own download on first run. Port of sdk_fetch.py.
//
// The SDK comes with no licence that allows passing it on, so this project never ships it. MOZA publishes it as a
// free download; this fetches that zip (~100 MB, once), keeps only the 64-bit DLL and checks it is exactly the file
// the bridge was built and tested against. A different file is refused rather than loaded.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const URL = "https://image.mozaracing.com/as23repository/MOZA_SDK_1.0.0.6_en.zip";
const MEMBER = "MOZA_SDK_1.0.0.6/MOZA_SDK/x64-release/bin/MOZA_SDK.dll";
const SHA256 = "9ea187a85461aa2562b8715991b573d6ceb593ac23d0370e636fadfc831b0c5f"; // MOZA_SDK.dll 1.0.0.6, x64

function sha(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** One member out of a zip file (no zip64: MOZA's zip is ~100 MB). Throws like zipfile's KeyError when absent. */
function unzipMember(zipFile, member) {
  const b = fs.readFileSync(zipFile);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const entries = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip central directory");
    const method = b.readUInt16LE(p + 10);
    const csize = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28), extraLen = b.readUInt16LE(p + 30), commentLen = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const name = b.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === member) {
      if (b.readUInt32LE(local) !== 0x04034b50) throw new Error("bad zip local header");
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const data = b.subarray(start, start + csize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`zip compression method ${method} not supported`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`There is no item named '${member}' in the archive`);
}

/** -> true when dll is present and is the tested file, downloading it from MOZA if needed. */
async function ensure(dll, log = console.log, url = URL) {
  if (fs.existsSync(dll)) {
    if (sha(dll) === SHA256) return true;
    log(`MOZA SDK: ${dll} is not the tested 1.0.0.6 file; using it anyway`);
    return true;
  }
  log(`MOZA SDK: not found, downloading it once from MOZA (${url})`);
  fs.mkdirSync(path.dirname(dll), { recursive: true });
  const tmp = path.join(os.tmpdir(), "MOZA_SDK_1.0.0.6_en.zip");
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(600000) });
    if (!r.ok) throw new Error(`HTTP Error ${r.status}: ${r.statusText}`);
    const total = parseInt(r.headers.get("content-length") || "0", 10);
    let got = 0, shown = -1;
    const fd = fs.openSync(tmp, "w");
    try {
      for await (const chunk of r.body) {
        fs.writeSync(fd, chunk);
        got += chunk.length;
        const pc = total ? Math.floor((got * 100) / total) : -1;
        if (pc >= 0 && Math.floor(pc / 10) !== shown) {
          shown = Math.floor(pc / 10);
          log(`MOZA SDK: ${got >> 20} of ${total >> 20} MB`);
        }
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.writeFileSync(dll + ".part", unzipMember(tmp, MEMBER));
    if (sha(dll + ".part") !== SHA256) {
      fs.unlinkSync(dll + ".part");
      log("MOZA SDK: the downloaded file is not the one this bridge was tested with. Not using it. "
        + "Check the project page for an update.");
      return false;
    }
    fs.renameSync(dll + ".part", dll);
    log("MOZA SDK: ready");
    return true;
  } catch (e) {
    log(`MOZA SDK: download failed (${e.message}). Download ${url} yourself and put `
      + `x64-release/bin/MOZA_SDK.dll in ${path.dirname(dll)}`);
    return false;
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

module.exports = { URL, MEMBER, SHA256, ensure, unzipMember, sha };
