"""Đọc/ghi MOT 1.1 (dạng ``gt/gt.txt`` + ``gt/labels.txt`` của CVAT).

Đây là chỗ DUY NHẤT đổi số frame: MOT đánh số từ 1, nội bộ đánh số từ 0.

Cột gt.txt: ``frame, id, x, y, w, h, not_ignored, class_id, visibility``
(class_id đếm từ 1 theo thứ tự dòng trong labels.txt).
"""

from __future__ import annotations

import csv
import io
import zipfile
from collections import defaultdict
from pathlib import Path

from ..schema import LABELS, Box, Clip, dense_boxes, track_from_dense


def write_mot(clip: Clip, path: str | Path, labels: tuple[str, ...] = LABELS) -> Path:
    """Ghi ``gt.txt`` (box nhìn thấy ở mọi frame, kể cả frame nội suy) và
    ``labels.txt`` cùng thư mục."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    for track in sorted(clip.tracks, key=lambda t: t.id):
        class_id = labels.index(track.label) + 1 if track.label in labels else -1
        for f, b in sorted(dense_boxes(track, clip.frames).items()):
            visibility = 0.5 if b.occluded else 1.0
            rows.append((f + 1, track.id, b.x1, b.y1, b.w, b.h, 1, class_id, visibility))
    rows.sort(key=lambda r: (r[0], r[1]))
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        for r in rows:
            w.writerow([r[0], r[1], f"{r[2]:.2f}", f"{r[3]:.2f}", f"{r[4]:.2f}", f"{r[5]:.2f}", r[6], r[7], r[8]])
    (path.parent / "labels.txt").write_text("\n".join(labels) + "\n", encoding="utf-8")
    return path


def _read_zip_member(path: Path, member_suffix: str) -> str | None:
    with zipfile.ZipFile(path) as zf:
        for name in zf.namelist():
            if name.replace("\\", "/").endswith(member_suffix):
                return zf.read(name).decode("utf-8-sig")
    return None


def read_mot(
    path: str | Path,
    clip_id: str,
    width: int,
    height: int,
    frames: int,
    labels: tuple[str, ...] | None = None,
) -> Clip:
    """Đọc ``gt.txt`` hoặc file ZIP MOT 1.1 do CVAT xuất.

    Dòng có ``not_ignored = 0`` bị bỏ. Box của mỗi track thành keyframe ở mọi
    frame, kèm box ``outside`` sau mỗi đoạn vắng mặt.
    """
    path = Path(path)
    if path.suffix.lower() == ".zip":
        text = _read_zip_member(path, "gt/gt.txt")
        labels_text = _read_zip_member(path, "gt/labels.txt")
    else:
        text = path.read_text(encoding="utf-8-sig")
        lt = path.parent / "labels.txt"
        labels_text = lt.read_text(encoding="utf-8-sig") if lt.is_file() else None
    if text is None:
        raise ValueError(f"{path}: không thấy gt/gt.txt")
    if labels is None:
        labels = tuple(x.strip() for x in labels_text.splitlines() if x.strip()) if labels_text else LABELS

    per_track: dict[int, dict[int, Box]] = defaultdict(dict)
    label_of: dict[int, str] = {}
    for row in csv.reader(io.StringIO(text)):
        if not row or row[0].lstrip().startswith("#"):
            continue
        frame, tid = int(float(row[0])) - 1, int(float(row[1]))
        x, y, w, h = (float(v) for v in row[2:6])
        if len(row) > 6 and row[6].strip() in ("0", "0.0"):
            continue
        class_id = int(float(row[7])) if len(row) > 7 else -1
        vis = float(row[8]) if len(row) > 8 else 1.0
        if not 0 <= frame < frames:
            continue
        per_track[tid][frame] = Box(frame, x, y, x + w, y + h, occluded=vis < 1.0)
        if 1 <= class_id <= len(labels):
            label_of.setdefault(tid, labels[class_id - 1])
    tracks = [
        track_from_dense(tid, label_of.get(tid, "unknown"), dense, frames)
        for tid, dense in sorted(per_track.items())
    ]
    return Clip(clip_id, width, height, frames, tracks)
