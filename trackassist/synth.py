"""Dữ liệu tổng hợp nhỏ cho test và lệnh ``trackassist demo`` (không cần ảnh thật).

``make_gt`` sinh clip GT với vật chuyển động, rẽ, ra/vào khung và bị che ngắn.
``make_detections`` giả lập đầu ra detector + tracker: rung box, sót box, đổi
ID sau khi khuất, nhãn nhiễu car ↔ truck và vài track giả ngắn.
"""

from __future__ import annotations

import random

from .schema import Box, Clip, track_from_dense

SIZES = {  # (chiều cao min, max, tỉ lệ rộng/cao)
    "pedestrian": (50, 160, 0.4),
    "rider": (60, 150, 0.5),
    "car": (50, 160, 1.5),
    "truck": (90, 220, 1.3),
    "bus": (110, 260, 1.4),
    "motorcycle": (40, 100, 1.0),
    "bicycle": (35, 90, 1.1),
}
LABEL_TO_COCO = {"pedestrian": 0, "rider": 0, "car": 2, "truck": 7, "bus": 5, "motorcycle": 3, "bicycle": 1}


def make_gt(seed: int = 0, n_frames: int = 50, n_objects: int = 10, width: int = 1280, height: int = 720) -> Clip:
    rng = random.Random(seed)
    labels = ["car", "car", "car", "pedestrian", "pedestrian", "truck", "bus", "rider", "car", "pedestrian"]
    tracks = []
    tid = 0
    for i in range(n_objects):
        label = labels[i % len(labels)]
        hmin, hmax, ar = SIZES[label]
        h = rng.uniform(hmin, hmax)
        w = h * ar
        x = rng.uniform(0, width - w)
        y = rng.uniform(height * 0.35, height - h)
        vx, vy = rng.uniform(-14, 14), rng.uniform(-2, 2)
        grow = rng.uniform(-0.01, 0.02)
        start = 0 if rng.random() < 0.7 else rng.randint(1, n_frames // 3)
        end = n_frames - 1 if rng.random() < 0.7 else rng.randint(2 * n_frames // 3, n_frames - 2)
        turn = rng.randint(n_frames // 3, 2 * n_frames // 3) if rng.random() < 0.4 else None
        occl = None
        if rng.random() < 0.35:
            o0 = rng.randint(start + 5, max(start + 6, end - 10))
            occl = (o0, o0 + rng.randint(3, 6))
        dense: dict[int, Box] = {}
        for f in range(start, end + 1):
            if turn is not None and f == turn:
                vx, vy = -vx * 0.6, vy + rng.uniform(-3, 3)
            scale = 1 + grow
            cx, cy = x + w / 2, y + h / 2
            w, h = w * scale, h * scale
            x, y = cx - w / 2 + vx, cy - h / 2 + vy
            box = (max(0.0, x), max(0.0, y), min(float(width), x + w), min(float(height), y + h))
            if box[2] - box[0] < 8 or box[3] - box[1] < 8:
                continue
            if occl and occl[0] <= f <= occl[1]:
                continue
            near = occl and (occl[0] - 2 <= f < occl[0] or occl[1] < f <= occl[1] + 2)
            dense[f] = Box(f, *box, occluded=bool(near))
        if len(dense) < 3:
            continue
        tid += 1
        tracks.append(track_from_dense(tid, label, dense, n_frames))
        if label == "rider":  # xe đạp đi cùng người lái, nằm dưới box người
            tid += 1
            bike = {
                f: Box(f, b.x1 - 5, b.y1 + b.h * 0.45, b.x2 + 5, min(float(height), b.y2 + b.h * 0.25), occluded=b.occluded)
                for f, b in dense.items()
            }
            tracks.append(track_from_dense(tid, "bicycle", bike, n_frames))
    return Clip(f"SYN{seed:02d}", width, height, n_frames, tracks)


def make_detections(
    gt: Clip,
    seed: int = 0,
    jitter: float = 0.04,
    miss_rate: float = 0.06,
    switch_after_gap: float = 0.8,
    label_noise: float = 0.2,
    n_false: int = 3,
) -> list[list[tuple[int, int, float, tuple[float, float, float, float]]]]:
    """Trả về ``per_frame[f] = [(tracker_id, coco_class, conf, xyxy), ...]``."""
    from .schema import dense_boxes

    rng = random.Random(seed + 1000)
    per_frame: list[list] = [[] for _ in range(gt.frames)]
    next_id = 1
    for t in gt.tracks:
        cur = next_id
        next_id += 1
        last_seen = None
        for f, b in sorted(dense_boxes(t, gt.frames).items()):
            if rng.random() < miss_rate:
                continue
            if last_seen is not None and f - last_seen > 2 and rng.random() < switch_after_gap:
                cur = next_id  # tracker mất dấu, cấp ID mới
                next_id += 1
            last_seen = f
            j = jitter * max(b.w, b.h)
            xyxy = (b.x1 + rng.gauss(0, j), b.y1 + rng.gauss(0, j), b.x2 + rng.gauss(0, j), b.y2 + rng.gauss(0, j))
            cls = LABEL_TO_COCO[t.label]
            if t.label == "car" and rng.random() < label_noise:
                cls = 7
            per_frame[f].append((cur, cls, rng.uniform(0.55, 0.95), xyxy))
    for _ in range(n_false):
        f0 = rng.randint(0, gt.frames - 5)
        x, y = rng.uniform(0, gt.width - 80), rng.uniform(200, gt.height - 80)
        for f in range(f0, min(gt.frames, f0 + rng.randint(2, 4))):
            per_frame[f].append((next_id, 2, rng.uniform(0.25, 0.45), (x, y, x + 60, y + 45)))
        next_id += 1
    return per_frame
