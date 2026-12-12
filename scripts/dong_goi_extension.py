"""Chuẩn bị phần AI cho extension và đóng gói ZIP để gửi bạn cùng nhóm.

Model và ONNX Runtime (khoảng 65 MB) không lên git. Clone repo về thì chạy một lần:

    python scripts/dong_goi_extension.py          # tạo extension/model/, extension/vendor/ và dist/*.zip
    python scripts/dong_goi_extension.py --khong-zip

Cần ``yolo11s.pt`` ở gốc repo (chưa có thì ultralytics tự tải). Gói ``onnx`` để xuất
model được cài vào ``build/onnx``, không đụng môi trường Python đang dùng.

YOLO11 dùng giấy phép AGPL-3.0: gửi ZIP trong nhóm thì được, phát hành công khai phải xem lại.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "extension"
BUILD = ROOT / "build"

ORT_URL = "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz"
ORT_SHA512 = "e46787f9b590f87c4cd74cfb7ab1a5b16aabcabc0c6d2be6ff5b6422c2934f8f20d1f235f555d5542e37e6de2ded5b0f75241e4bb366b993d7ad0ef793cd9447"
ORT_FILES = ("ort.webgpu.min.mjs", "ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm")
ONNX = ("onnx==1.23.2", "onnxscript==0.7.2")


def vendor() -> None:
    out = EXT / "vendor"
    if all((out / f).exists() for f in ORT_FILES):
        print("vendor/: đã có")
        return
    print("Đang tải ONNX Runtime Web 1.31.1…")
    with urllib.request.urlopen(ORT_URL, timeout=120) as r:
        data = r.read()
    if hashlib.sha512(data).hexdigest() != ORT_SHA512:
        raise SystemExit("File tải về không đúng mã băm, không dùng.")
    out.mkdir(exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        for f in ORT_FILES:
            (out / f).write_bytes(tar.extractfile(f"package/dist/{f}").read())
    print("vendor/: xong")


def model() -> None:
    out = EXT / "model" / "yolo11s.onnx"
    if out.exists():
        print("model/: đã có")
        return
    libs = BUILD / "onnx"
    if not (libs / "onnx").exists():
        print("Đang cài gói onnx vào build/onnx…")
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--target", str(libs), *ONNX], check=True)
    sys.path.append(str(libs))  # sau cùng: gói của môi trường đang dùng vẫn được ưu tiên
    from ultralytics import YOLO

    pt = BUILD / "yolo11s.pt"
    if (ROOT / "yolo11s.pt").exists():
        shutil.copy(ROOT / "yolo11s.pt", pt)
    print("Đang xuất model sang ONNX…")
    # Kích thước động: ảnh 16:9 chạy ở 1280x736, ảnh tỉ lệ khác không phải đệm thừa.
    made = YOLO(str(pt)).export(format="onnx", imgsz=(736, 1280), opset=17, simplify=False, dynamic=True, device="cpu")
    out.parent.mkdir(exist_ok=True)
    shutil.move(made, out)
    print("model/: xong")


def pack() -> None:
    version = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))["version"]
    dest = ROOT / "dist" / f"trackassist-extension-{version}.zip"
    dest.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(EXT.rglob("*")):
            rel = p.relative_to(EXT)
            if p.is_file() and rel.parts[0] not in ("tests", "package.json"):
                z.write(p, Path("trackassist-extension") / rel)
    print(f"{dest.relative_to(ROOT)}: {dest.stat().st_size / 1e6:.0f} MB")


def main() -> None:
    ap = argparse.ArgumentParser(description="Chuẩn bị phần AI cho extension và đóng gói ZIP.")
    ap.add_argument("--khong-zip", action="store_true", help="chỉ tạo model/ và vendor/")
    args = ap.parse_args()
    BUILD.mkdir(exist_ok=True)
    vendor()
    model()
    if not args.khong_zip:
        pack()


if __name__ == "__main__":
    main()
