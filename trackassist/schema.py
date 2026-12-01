"""Định dạng track nội bộ: Clip → Track → Box.

Mọi module chỉ trao đổi với nhau qua các lớp này (hoặc file JSON tương ứng).
Chỉ ``trackassist.io`` biết đến MOT và CVAT XML.

Quy ước:
- Frame đánh số từ 0 (giống CVAT).
- Box của một track là các *keyframe* theo ngữ nghĩa CVAT track mode: giữa hai
  box liên tiếp, box ở frame trung gian được nội suy tuyến tính, trừ khi box bên
  trái có ``outside=True`` (vật không có mặt cho tới box kế tiếp).
- Track nháp do máy tạo (bản ``raw``) có box ở mọi frame, ``keyframe=True``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Iterable

LABELS = ("pedestrian", "rider", "car", "truck", "bus", "motorcycle", "bicycle")


@dataclass
class Box:
    f: int
    x1: float
    y1: float
    x2: float
    y2: float
    keyframe: bool = True
    outside: bool = False
    occluded: bool = False
    score: float | None = None  # độ tin cậy detector, chỉ có ở track máy tạo

    @property
    def xyxy(self) -> tuple[float, float, float, float]:
        return (self.x1, self.y1, self.x2, self.y2)

    @property
    def w(self) -> float:
        return self.x2 - self.x1

    @property
    def h(self) -> float:
        return self.y2 - self.y1

    def to_dict(self) -> dict:
        d = {
            "f": self.f,
            "x1": round(self.x1, 2),
            "y1": round(self.y1, 2),
            "x2": round(self.x2, 2),
            "y2": round(self.y2, 2),
            "keyframe": self.keyframe,
            "outside": self.outside,
            "occluded": self.occluded,
        }
        if self.score is not None:
            d["score"] = round(self.score, 4)
        return d

    @classmethod
    def from_dict(cls, d: dict) -> "Box":
        return cls(
            f=int(d["f"]),
            x1=float(d["x1"]),
            y1=float(d["y1"]),
            x2=float(d["x2"]),
            y2=float(d["y2"]),
            keyframe=bool(d.get("keyframe", True)),
            outside=bool(d.get("outside", False)),
            occluded=bool(d.get("occluded", False)),
            score=None if d.get("score") is None else float(d["score"]),
        )


@dataclass
class Track:
    id: int
    label: str
    boxes: list[Box] = field(default_factory=list)
    score: float | None = None
    # Ghi chú máy sinh (ví dụ track này được nối từ những ID thô nào).
    meta: dict = field(default_factory=dict)

    def sorted_boxes(self) -> list[Box]:
        return sorted(self.boxes, key=lambda b: b.f)

    def visible_frames(self, n_frames: int) -> list[int]:
        return sorted(dense_boxes(self, n_frames))

    def to_dict(self) -> dict:
        d = {
            "id": self.id,
            "label": self.label,
            "score": None if self.score is None else round(self.score, 4),
            "boxes": [b.to_dict() for b in self.sorted_boxes()],
        }
        if self.meta:
            d["meta"] = self.meta
        return d

    @classmethod
    def from_dict(cls, d: dict) -> "Track":
        return cls(
            id=int(d["id"]),
            label=str(d["label"]),
            score=None if d.get("score") is None else float(d["score"]),
            boxes=[Box.from_dict(b) for b in d.get("boxes", [])],
            meta=dict(d.get("meta", {})),
        )


@dataclass
class Clip:
    clip_id: str
    width: int
    height: int
    frames: int
    tracks: list[Track] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "clip_id": self.clip_id,
            "width": self.width,
            "height": self.height,
            "frames": self.frames,
            "tracks": [t.to_dict() for t in sorted(self.tracks, key=lambda t: t.id)],
        }

    @classmethod
    def from_dict(cls, d: dict) -> "Clip":
        return cls(
            clip_id=str(d["clip_id"]),
            width=int(d["width"]),
            height=int(d["height"]),
            frames=int(d["frames"]),
            tracks=[Track.from_dict(t) for t in d.get("tracks", [])],
        )

    def copy(self) -> "Clip":
        return Clip.from_dict(self.to_dict())

    def next_id(self) -> int:
        return max((t.id for t in self.tracks), default=0) + 1


def load_clip(path: str | Path) -> Clip:
    return Clip.from_dict(json.loads(Path(path).read_text(encoding="utf-8")))


def save_clip(clip: Clip, path: str | Path) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clip.to_dict(), ensure_ascii=False, indent=1), encoding="utf-8")
    return path


# ---------------------------------------------------------------- hình học


def iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    iw, ih = ix2 - ix1, iy2 - iy1
    if iw <= 0 or ih <= 0:
        return 0.0
    inter = iw * ih
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def lerp_box(a: Box, b: Box, f: int) -> Box:
    t = (f - a.f) / (b.f - a.f)
    return Box(
        f=f,
        x1=a.x1 + t * (b.x1 - a.x1),
        y1=a.y1 + t * (b.y1 - a.y1),
        x2=a.x2 + t * (b.x2 - a.x2),
        y2=a.y2 + t * (b.y2 - a.y2),
        keyframe=False,
        outside=False,
        occluded=a.occluded,
    )


def dense_boxes(track: Track, n_frames: int | None = None) -> dict[int, Box]:
    """Trả về box *nhìn thấy* ở từng frame theo ngữ nghĩa nội suy của CVAT.

    - Box trùng frame: lấy box đó (keyframe giữ nguyên cờ).
    - Giữa hai box: nội suy tuyến tính nếu box trái không ``outside``.
    - Sau box cuối: nếu box cuối không ``outside`` thì CVAT giữ nguyên box tới
      hết clip; hàm này làm giống vậy khi biết ``n_frames``.
    """
    boxes = track.sorted_boxes()
    out: dict[int, Box] = {}
    for i, left in enumerate(boxes):
        if left.outside:
            continue
        out[left.f] = left
        if i + 1 < len(boxes):
            right = boxes[i + 1]
            for f in range(left.f + 1, right.f):
                out[f] = lerp_box(left, right, f)
        elif n_frames is not None:
            for f in range(left.f + 1, n_frames):
                out[f] = replace(left, f=f, keyframe=False)
    if n_frames is not None:
        out = {f: b for f, b in out.items() if 0 <= f < n_frames}
    return out


def segments(frames: Iterable[int]) -> list[tuple[int, int]]:
    """[0,1,2,5,6] → [(0, 2), (5, 6)] (đoạn liên tục, hai đầu đều tính)."""
    out: list[tuple[int, int]] = []
    for f in sorted(set(frames)):
        if out and f == out[-1][1] + 1:
            out[-1] = (out[-1][0], f)
        else:
            out.append((f, f))
    return out


def track_from_dense(
    track_id: int,
    label: str,
    dense: dict[int, Box],
    n_frames: int,
    score: float | None = None,
    meta: dict | None = None,
) -> Track:
    """Đổi box từng frame thành track có keyframe ở mọi frame và box ``outside``
    ngay sau mỗi đoạn biến mất, để CVAT không kéo dài track."""
    boxes: list[Box] = []
    for start, end in segments(dense):
        for f in range(start, end + 1):
            b = dense[f]
            boxes.append(replace(b, f=f, keyframe=True, outside=False))
        if end + 1 < n_frames:
            last = dense[end]
            boxes.append(replace(last, f=end + 1, keyframe=True, outside=True, score=None))
    return Track(id=track_id, label=label, boxes=boxes, score=score, meta=dict(meta or {}))
