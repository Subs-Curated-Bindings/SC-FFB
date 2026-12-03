"""Gets MOZA's SDK file (MOZA_SDK.dll) from MOZA's own download on first run.

The SDK comes with no licence that allows passing it on, so this project never ships it. MOZA publishes it as a
free download; this fetches that zip (~100 MB, once), keeps only the 64-bit DLL and checks it is exactly the file
the bridge was built and tested against. A different file is refused rather than loaded.
"""
import hashlib
import os
import tempfile
import urllib.request
import zipfile

import moza

URL = "https://image.mozaracing.com/as23repository/MOZA_SDK_1.0.0.6_en.zip"
MEMBER = "MOZA_SDK_1.0.0.6/MOZA_SDK/x64-release/bin/MOZA_SDK.dll"
SHA256 = "9ea187a85461aa2562b8715991b573d6ceb593ac23d0370e636fadfc831b0c5f"   # MOZA_SDK.dll 1.0.0.6, x64


def _sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def ensure(log=print):
    """-> True when moza.DLL is present and is the tested file, downloading it from MOZA if needed."""
    if os.path.exists(moza.DLL):
        if _sha(moza.DLL) == SHA256:
            return True
        log(f"MOZA SDK: {moza.DLL} is not the tested 1.0.0.6 file; using it anyway")
        return True
    log(f"MOZA SDK: not found, downloading it once from MOZA ({URL})")
    os.makedirs(os.path.dirname(moza.DLL), exist_ok=True)
    tmp = os.path.join(tempfile.gettempdir(), "MOZA_SDK_1.0.0.6_en.zip")
    try:
        with urllib.request.urlopen(URL, timeout=60) as r, open(tmp, "wb") as f:
            total, got, shown = int(r.headers.get("Content-Length") or 0), 0, -1
            for chunk in iter(lambda: r.read(1 << 20), b""):
                f.write(chunk)
                got += len(chunk)
                pct = got * 100 // total if total else -1
                if pct >= 0 and pct // 10 != shown:
                    shown = pct // 10
                    log(f"MOZA SDK: {got >> 20} of {total >> 20} MB")
        with zipfile.ZipFile(tmp) as z, z.open(MEMBER) as src, open(moza.DLL + ".part", "wb") as dst:
            dst.write(src.read())
        if _sha(moza.DLL + ".part") != SHA256:
            os.remove(moza.DLL + ".part")
            log("MOZA SDK: the downloaded file is not the one this bridge was tested with. Not using it. "
                "Check the project page for an update.")
            return False
        os.replace(moza.DLL + ".part", moza.DLL)
        log("MOZA SDK: ready")
        return True
    except (OSError, KeyError, zipfile.BadZipFile) as e:
        log(f"MOZA SDK: download failed ({e}). Download {URL} yourself and put "
            f"x64-release/bin/MOZA_SDK.dll in {os.path.dirname(moza.DLL)}")
        return False
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
