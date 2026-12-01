"""Ánh xạ lớp COCO → 7 lớp BDD100K và luật ``rider``.

COCO không có lớp rider. Luật của nhóm: một người (person) mà box chồng lên
xe đạp/xe máy ở phần lớn số frame thì là ``rider``.
"""

from __future__ import annotations

from collections import defaultdict

from ..schema import Clip, dense_boxes

# id lớp COCO (theo ultralytics) → lớp BDD
COCO_TO_BDD = {
    0: "pedestrian",  # person
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}
COCO_CLASSES = sorted(COCO_TO_BDD)


def coco_to_bdd(class_id: int) -> str | None:
    return COCO_TO_BDD.get(int(class_id))


def _overlap_ratio(person, vehicle) -> float:
    """Tỉ lệ diện tích box người nằm trong box xe (mở rộng box xe lên trên,
    vì người ngồi trên xe thường cao hơn box xe)."""
    vx1, vy1, vx2, vy2 = vehicle
    vh = vy2 - vy1
    vy1 -= 1.0 * vh
    px1, py1, px2, py2 = person
    iw = min(px2, vx2) - max(px1, vx1)
    ih = min(py2, vy2) - max(py1, vy1)
    if iw <= 0 or ih <= 0:
        return 0.0
    area = (px2 - px1) * (py2 - py1)
    return iw * ih / area if area > 0 else 0.0


def assign_riders(clip: Clip, min_overlap: float = 0.5, min_fraction: float = 0.5) -> list[int]:
    """Đổi nhãn pedestrian → rider cho track người chồng lên xe hai bánh ở
    ít nhất ``min_fraction`` số frame. Trả về danh sách ID đã đổi."""
    two_wheel = defaultdict(list)
    for t in clip.tracks:
        if t.label in ("bicycle", "motorcycle"):
            for f, b in dense_boxes(t, clip.frames).items():
                two_wheel[f].append(b.xyxy)
    changed = []
    for t in clip.tracks:
        if t.label != "pedestrian":
            continue
        dense = dense_boxes(t, clip.frames)
        if not dense:
            continue
        hits = sum(
            1 for f, b in dense.items() if any(_overlap_ratio(b.xyxy, v) >= min_overlap for v in two_wheel.get(f, []))
        )
        if hits / len(dense) >= min_fraction:
            t.label = "rider"
            t.meta["rider_rule"] = f"{hits}/{len(dense)} frame chồng xe hai bánh"
            changed.append(t.id)
    return changed
