"""Đọc nhãn BDD100K MOT 2020 (``labels/box_track_20/val/<video>.json``, định dạng Scalabel).

Mỗi file là danh sách frame::

    {"name": "<video>-0000001.jpg", "videoName": "<video>", "frameIndex": 0,
     "labels": [{"id": "12", "category": "car",
                 "attributes": {"occluded": false, "truncated": false, "crowd": false},
                 "box2d": {"x1": .., "y1": .., "x2": .., "y2": ..}}]}

Lớp ``train`` và các lớp bị bỏ qua (``other person``, ``other vehicle``,
``trailer``), box ``crowd`` và box thấp hơn ``min_height`` đều thành *vùng bỏ qua*:
không tính vào GT, và box của tool/người trùng vào đó cũng không bị tính FP.
"""

from __future__ import annotations

import json
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from ..schema import LABELS, Box, Clip, track_from_dense

IGNORED_CATEGORIES = {"train", "other person", "other vehicle", "trailer"}
IMAGE_SIZE = (1280, 720)


@dataclass
class BddClip:
    clip: Clip
    image_paths: list[Path]
    # frame → danh sách box vùng bỏ qua (x1, y1, x2, y2)
    ignore: dict[int, list[tuple[float, float, float, float]]] = field(default_factory=dict)
    # ID gốc của BDD cho từng track ID nội bộ
    source_ids: dict[int, str] = field(default_factory=dict)


def label_path(data_root: Path, video_id: str, split: str = "val") -> Path:
    return Path(data_root) / "labels" / "box_track_20" / split / f"{video_id}.json"


def image_dir(data_root: Path, video_id: str, split: str = "val") -> Path:
    return Path(data_root) / "images" / "track" / split / video_id


def load_video(path: str | Path) -> list[dict]:
    frames = json.loads(Path(path).read_text(encoding="utf-8"))
    return sorted(frames, key=lambda fr: int(fr.get("frameIndex", 0)))


def is_ignored(label: dict, min_height: float) -> bool:
    cat = label.get("category", "")
    if cat in IGNORED_CATEGORIES or cat not in LABELS:
        return True
    if (label.get("attributes") or {}).get("crowd"):
        return True
    b = label.get("box2d")
    return b is None or (b["y2"] - b["y1"]) < min_height


def video_to_clip(
    frames: list[dict],
    clip_id: str,
    frame_start: int,
    frame_end: int,
    min_height: float = 15.0,
    data_root: Path | None = None,
    split: str = "val",
) -> BddClip:
    """Cắt đoạn ``frame_start..frame_end`` (hai đầu đều tính, theo ``frameIndex``)
    thành một ``Clip`` có frame đánh số lại từ 0."""
    window = [fr for fr in frames if frame_start <= int(fr["frameIndex"]) <= frame_end]
    n = frame_end - frame_start + 1
    if len(window) != n:
        raise ValueError(f"{clip_id}: cần {n} frame, nhãn chỉ có {len(window)} frame trong đoạn")

    id_map: dict[str, int] = {}
    dense: dict[int, dict[int, Box]] = defaultdict(dict)
    labels_of: dict[int, list[str]] = defaultdict(list)
    ignore: dict[int, list[tuple[float, float, float, float]]] = defaultdict(list)
    for fr in window:
        f = int(fr["frameIndex"]) - frame_start
        for lab in fr.get("labels") or []:
            b = lab.get("box2d")
            if b is None:
                continue
            xyxy = (float(b["x1"]), float(b["y1"]), float(b["x2"]), float(b["y2"]))
            if is_ignored(lab, min_height):
                ignore[f].append(xyxy)
                continue
            tid = id_map.setdefault(str(lab["id"]), len(id_map) + 1)
            occluded = bool((lab.get("attributes") or {}).get("occluded"))
            dense[tid][f] = Box(f, *xyxy, occluded=occluded)
            labels_of[tid].append(lab["category"])

    tracks = []
    for tid, boxes in sorted(dense.items()):
        label = max(set(labels_of[tid]), key=labels_of[tid].count)
        tracks.append(track_from_dense(tid, label, boxes, n))
    clip = Clip(clip_id, IMAGE_SIZE[0], IMAGE_SIZE[1], n, tracks)

    images: list[Path] = []
    if data_root is not None:
        video = window[0].get("videoName")
        images = [image_dir(data_root, video, split) / fr["name"] for fr in window]
    return BddClip(clip, images, dict(ignore), {v: k for k, v in id_map.items()})


def save_ignore(ignore: dict[int, list], path: str | Path) -> Path:
    path = Path(path)
    path.write_text(json.dumps({str(k): v for k, v in sorted(ignore.items())}), encoding="utf-8")
    return path


def load_ignore(path: str | Path) -> dict[int, list[tuple[float, float, float, float]]]:
    path = Path(path)
    if not path.is_file():
        return {}
    return {int(k): [tuple(b) for b in v] for k, v in json.loads(path.read_text(encoding="utf-8")).items()}


# ------------------------------------------------------- thống kê, chọn clip


def window_stats(frames: list[dict], start: int, length: int, min_height: float = 15.0) -> dict:
    """Số liệu một cửa sổ ``length`` frame bắt đầu ở ``start`` (theo vị trí trong list)."""
    win = frames[start : start + length]
    present: dict[str, list[int]] = defaultdict(list)
    occluded_ids: set[str] = set()
    cats: dict[str, str] = {}
    for i, fr in enumerate(win):
        for lab in fr.get("labels") or []:
            if is_ignored(lab, min_height):
                continue
            tid = str(lab["id"])
            present[tid].append(i)
            cats[tid] = lab["category"]
            if (lab.get("attributes") or {}).get("occluded"):
                occluded_ids.add(tid)
    enter_exit = sum(1 for fs in present.values() if fs[0] > 0 or fs[-1] < len(win) - 1)
    gaps = sum(1 for fs in present.values() if fs[-1] - fs[0] + 1 > len(fs))
    by_cat: dict[str, int] = defaultdict(int)
    for c in cats.values():
        by_cat[c] += 1
    return {
        "frame_start": int(win[0]["frameIndex"]) if win else start,
        "frame_end": int(win[-1]["frameIndex"]) if win else start,
        "n_tracks": len(present),
        "n_occluded_tracks": len(occluded_ids),
        "n_enter_exit": enter_exit,
        "n_gap_tracks": gaps,
        **{f"n_{c}": by_cat.get(c, 0) for c in LABELS},
    }


def candidate_windows(
    frames: list[dict], length: int = 50, step: int = 10, min_tracks: int = 8, max_tracks: int = 20, min_height: float = 15.0
) -> list[dict]:
    """Các cửa sổ thoả tiêu chí chọn clip (8–20 track, có che hoặc ra/vào khung)."""
    out = []
    for start in range(0, max(len(frames) - length + 1, 0), step):
        s = window_stats(frames, start, length, min_height)
        has_event = s["n_occluded_tracks"] + s["n_enter_exit"] + s["n_gap_tracks"] > 0
        if min_tracks <= s["n_tracks"] <= max_tracks and has_event:
            out.append(s)
    return out
