"""Vẽ track lên ảnh của clip thành video mp4.

Dùng cho W1-07 (xem lỗi ID của track thô bằng mắt), cho người kiểm bản nháp và
cho video demo. Màu theo ID track nên chỗ đổi ID hiện thành chỗ đổi màu.
Box nét dày là keyframe, nét mảnh là box CVAT sẽ nội suy.

opencv được import trễ để test và các lệnh khác chạy được khi máy chưa cài.
"""

from __future__ import annotations

import colorsys
import sys
from pathlib import Path

from ..schema import Clip, dense_boxes


def track_color(track_id: int) -> tuple[int, int, int]:
    """Màu BGR cố định theo ID, các ID liền nhau có màu khác xa nhau."""
    hue = (track_id * 0.618033988749895) % 1.0
    r, g, b = colorsys.hsv_to_rgb(hue, 0.85, 1.0)
    return int(b * 255), int(g * 255), int(r * 255)


def _open_writer(cv2, out: Path, fps: float, size: tuple[int, int]):
    """H.264 (trình duyệt phát được) qua Media Foundation trên Windows; nơi khác dùng mp4v."""
    tries = []
    if sys.platform == "win32" and hasattr(cv2, "CAP_MSMF"):
        tries.append((cv2.CAP_MSMF, "avc1"))
    tries.append((cv2.CAP_ANY, "mp4v"))
    for api, fourcc in tries:
        writer = cv2.VideoWriter(str(out), api, cv2.VideoWriter_fourcc(*fourcc), fps, size)
        if writer.isOpened():
            return writer
        writer.release()
    raise SystemExit(f"Không ghi được video {out}")


def render_video(clip: Clip, images: list[Path], out: Path, fps: float = 5.0, title: str = "") -> Path:
    import cv2

    if len(images) != clip.frames:
        raise SystemExit(f"Clip có {clip.frames} frame nhưng thư mục ảnh có {len(images)} ảnh.")
    dense = {t.id: dense_boxes(t, clip.frames) for t in clip.tracks}
    labels = {t.id: t.label for t in clip.tracks}

    first = cv2.imread(str(images[0]))
    if first is None:
        raise SystemExit(f"Không đọc được ảnh {images[0]}")
    h, w = first.shape[:2]
    scale = max(w / 1280, 0.5)
    font = cv2.FONT_HERSHEY_SIMPLEX
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    writer = _open_writer(cv2, out, fps, (w, h))
    try:
        for f, path in enumerate(images):
            img = first if f == 0 else cv2.imread(str(path))
            for tid, boxes in dense.items():
                b = boxes.get(f)
                if b is None:
                    continue
                color = track_color(tid)
                p1, p2 = (int(b.x1), int(b.y1)), (int(b.x2), int(b.y2))
                cv2.rectangle(img, p1, p2, color, max(1, round((3 if b.keyframe else 1) * scale)))
                text = f"{tid} {labels[tid]}" + (" occ" if b.occluded else "")
                cv2.putText(img, text, (p1[0], max(p1[1] - 6, 14)), font, 0.5 * scale, color, max(1, round(scale)), cv2.LINE_AA)
            head = f"{title}  frame {f}/{clip.frames - 1}".strip()
            cv2.putText(img, head, (10, int(30 * scale)), font, 0.8 * scale, (0, 0, 0), max(3, round(4 * scale)), cv2.LINE_AA)
            cv2.putText(img, head, (10, int(30 * scale)), font, 0.8 * scale, (255, 255, 255), max(1, round(scale)), cv2.LINE_AA)
            writer.write(img)
    finally:
        writer.release()
    return out
