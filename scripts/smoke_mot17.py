"""Tạo clip kiểm khói S01 từ MOT17-09 để chạy thử luồng trên ảnh thật khi chưa có BDD100K.

Lấy 150 frame đầu của MOT17-09 (bộ ảnh của Lab Day05), cứ ``--stride`` frame lấy một
(mặc định 6: 30 fps → 5 fps như BDD100K MOT), rồi đổi GT MOT17 sang ``gt.json`` +
``ignore.json``. Chỉ là clip kiểm code, **không** dùng để chọn tham số hay báo cáo.

    python scripts/smoke_mot17.py --images <thư mục mot17-09 của Lab Day05>
    trackassist track S01 && trackassist refine S01 && trackassist qc S01
    trackassist eval --machine --clip S01
    trackassist viz S01 --stage pre

Nhãn MOT17 (MOTChallenge, Milan et al. 2016) dùng giấy phép CC BY-NC-SA 3.0: ảnh,
``gt.txt`` và file zip nhãn nằm trong ``runs/`` và ``data/`` (đã chặn trong .gitignore).
"""

from __future__ import annotations

import argparse
import io
import shutil
import sys
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from trackassist.io.bdd import save_ignore  # noqa: E402
from trackassist.schema import Box, Clip, save_clip, track_from_dense  # noqa: E402

LABELS_URL = "https://motchallenge.net/data/MOT17Labels.zip"
SEQ = "MOT17-09-FRCNN"
# Lớp MOT17: 1 người đi bộ; 2 người trên xe, 7 người đứng yên, 8 vật gây nhiễu, 12 phản chiếu → vùng bỏ qua.
IGNORE_CLASSES = {2, 7, 8, 12}


def read_gt(labels_zip: Path) -> str:
    with zipfile.ZipFile(labels_zip) as z:
        name = next((n for n in z.namelist() if n.endswith(f"{SEQ}/gt/gt.txt")), None)
        if name is None:
            raise SystemExit(f"{labels_zip} không có {SEQ}/gt/gt.txt")
        return z.read(name).decode("utf-8")


def build(gt_text: str, src_frames: list[int], clip_id: str, width: int, height: int):
    fmap = {n: i for i, n in enumerate(src_frames)}
    dense: dict[int, dict[int, Box]] = defaultdict(dict)
    ignore: dict[int, list] = defaultdict(list)
    for line in io.StringIO(gt_text):
        p = line.strip().split(",")
        if len(p) < 8 or int(p[0]) not in fmap:
            continue
        f, tid = fmap[int(p[0])], int(p[1])
        x, y, w, h = map(float, p[2:6])
        consider, cls = int(p[6]), int(p[7])
        xyxy = (x, y, x + w, y + h)
        if cls == 1 and consider == 1:
            dense[tid][f] = Box(f, *xyxy)
        elif cls in IGNORE_CLASSES:
            ignore[f].append(xyxy)
    n = len(src_frames)
    tracks = [track_from_dense(i, "pedestrian", dense[tid], n) for i, tid in enumerate(sorted(dense), 1)]
    return Clip(clip_id, width, height, n, tracks), dict(ignore)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--images", required=True, help="thư mục ảnh MOT17-09 (000001.jpg ...)")
    ap.add_argument("--labels", default=str(ROOT / "data" / "MOT17Labels.zip"), help="MOT17Labels.zip (thiếu thì tự tải)")
    ap.add_argument("--clip", default="S01")
    ap.add_argument("--frames", type=int, default=150, help="lấy frame 1..N của chuỗi gốc")
    ap.add_argument("--stride", type=int, default=6)
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    labels = Path(args.labels)
    if not labels.is_file():
        labels.parent.mkdir(parents=True, exist_ok=True)
        print(f"Tải {LABELS_URL} → {labels}")
        urllib.request.urlretrieve(LABELS_URL, labels)

    src_frames = list(range(1, args.frames + 1, args.stride))
    out = ROOT / "runs" / args.clip
    img_dir = out / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    for i, n in enumerate(src_frames):
        src = Path(args.images) / f"{n:06d}.jpg"
        if not src.is_file():
            raise SystemExit(f"Thiếu ảnh {src}")
        shutil.copy2(src, img_dir / f"{i:06d}.jpg")

    clip, ignore = build(read_gt(labels), src_frames, args.clip, 1920, 1080)
    save_clip(clip, out / "gt.json")
    save_ignore(ignore, out / "ignore.json")
    print(f"{args.clip}: {clip.frames} frame, {len(clip.tracks)} track GT, {sum(map(len, ignore.values()))} box bỏ qua → {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
