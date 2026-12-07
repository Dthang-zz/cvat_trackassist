"""Chạy YOLO (COCO) + ByteTrack/BoT-SORT của ultralytics trên thư mục ảnh của clip.

Kết quả là track *thô*: box ở mọi frame tracker trả về, keyframe ở mọi frame,
nhãn theo đa số phiếu (bước ``refine`` sẽ bầu lại có trọng số).

ultralytics được import trễ để các module khác và test chạy được khi máy chưa cài.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path

import yaml

from ..schema import Box, Clip, track_from_dense
from .classmap import COCO_CLASSES, coco_to_bdd

TRACKER_DEFAULTS = {
    "bytetrack": {
        "tracker_type": "bytetrack",
        "track_high_thresh": 0.25,
        "track_low_thresh": 0.1,
        "new_track_thresh": 0.25,
        "track_buffer": 30,
        "match_thresh": 0.8,
        "fuse_score": True,
    },
    "botsort": {
        "tracker_type": "botsort",
        "track_high_thresh": 0.25,
        "track_low_thresh": 0.1,
        "new_track_thresh": 0.25,
        "track_buffer": 30,
        "match_thresh": 0.8,
        "fuse_score": True,
        "gmc_method": "sparseOptFlow",
        "proximity_thresh": 0.5,
        "appearance_thresh": 0.8,
        "with_reid": False,
        "model": "auto",
    },
}


def write_tracker_yaml(cfg: dict, path: Path) -> Path:
    """Ghi file cấu hình tracker cho ultralytics từ mục ``tracker`` của config."""
    kind = cfg.get("tracker_type", "bytetrack")
    full = dict(TRACKER_DEFAULTS[kind])
    full.update(cfg)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(full, sort_keys=False), encoding="utf-8")
    return path


def detections_to_clip(
    clip_id: str,
    width: int,
    height: int,
    n_frames: int,
    per_frame: list[list[tuple[int, int, float, tuple[float, float, float, float]]]],
) -> Clip:
    """``per_frame[f]`` = danh sách (track_id, coco_class, conf, xyxy) → Clip thô.

    Tách riêng để test được mà không cần ultralytics.
    """
    dense: dict[int, dict[int, Box]] = defaultdict(dict)
    votes: dict[int, Counter] = defaultdict(Counter)
    for f, dets in enumerate(per_frame):
        for tid, cls, conf, xyxy in dets:
            label = coco_to_bdd(cls)
            if label is None:
                continue
            dense[tid][f] = Box(f, *map(float, xyxy), score=float(conf))
            votes[tid][label] += float(conf)
    tracks = []
    for tid in sorted(dense):
        boxes = dense[tid]
        label = votes[tid].most_common(1)[0][0]
        score = sum(b.score for b in boxes.values()) / len(boxes)
        meta = {"raw_ids": [tid], "label_votes": {k: round(v, 3) for k, v in votes[tid].items()}}
        tracks.append(track_from_dense(tid, label, boxes, n_frames, score=score, meta=meta))
    return Clip(clip_id, width, height, n_frames, tracks)


def run_tracker(images_dir: Path, clip_id: str, cfg: dict, work_dir: Path) -> Clip:
    """Chạy detector + tracker trên ``images_dir`` (ảnh 000000.jpg, 000001.jpg, ...)."""
    try:
        from ultralytics import YOLO
    except ImportError as exc:  # pragma: no cover - phụ thuộc môi trường
        raise SystemExit("Chưa cài ultralytics: pip install -r requirements-track.txt") from exc
    import cv2

    images = sorted(p for p in Path(images_dir).iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    if not images:
        raise SystemExit(f"Không có ảnh trong {images_dir}")
    h, w = cv2.imread(str(images[0])).shape[:2]

    det = cfg["detector"]
    tracker_yaml = write_tracker_yaml(cfg["tracker"], work_dir / "tracker.yaml")
    model = YOLO(det["model"])
    per_frame: list[list] = []
    # Gọi từng ảnh một: đưa cả danh sách thì ultralytics nạp hết ảnh thành MỘT lô (200 ảnh ≈ 6 GB RAM
    # → hết bộ nhớ). persist=True giữ trạng thái tracker giữa các lần gọi nên kết quả không đổi.
    for path in images:
        result = model.track(
            source=str(path),
            persist=True,
            tracker=str(tracker_yaml),
            conf=det["conf"],
            iou=det["nms_iou"],
            imgsz=det["imgsz"],
            classes=COCO_CLASSES,
            device=det.get("device") or None,
            verbose=False,
        )[0]
        dets = []
        boxes = result.boxes
        if boxes is not None and boxes.id is not None:
            for tid, cls, conf, xyxy in zip(
                boxes.id.int().tolist(), boxes.cls.int().tolist(), boxes.conf.tolist(), boxes.xyxy.tolist()
            ):
                dets.append((tid, cls, conf, tuple(xyxy)))
        per_frame.append(dets)
    return detections_to_clip(clip_id, w, h, len(images), per_frame)
