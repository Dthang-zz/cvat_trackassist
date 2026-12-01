"""W1-08: tạo 50 frame trống 1280x720 cho thử round-trip CVAT, không cần BDD100K.

    python scripts/roundtrip_fixture.py            # -> runs/RT00/images/000000.jpg ... 000049.jpg
    trackassist cvat roundtrip --clip RT00 --person TV3 --xml tests/fixtures/roundtrip_2tracks.xml
    trackassist cvat roundtrip --clip RT00 --person TV3b --xml runs/demo/pre.xml   # bản nháp tổng hợp 10 track

Mỗi frame là nền xám có in số frame, đủ để CVAT nhận task; nội dung ảnh không quan trọng.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="runs/RT00/images")
    ap.add_argument("--frames", type=int, default=50)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for i in range(args.frames):
        img = Image.new("RGB", (1280, 720), (90 + i, 90 + i, 90 + i))
        ImageDraw.Draw(img).text((20, 20), f"frame {i}", fill=(255, 255, 255))
        img.save(out / f"{i:06d}.jpg", quality=90)
    print(f"{args.frames} frame -> {out}")


if __name__ == "__main__":
    main()
