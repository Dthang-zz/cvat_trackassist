"""Đưa video hoặc bộ ảnh của người dùng vào thành ảnh của một clip (000000.jpg, ...).

Dùng cho dữ liệu tự thêm (lệnh ``trackassist import``, nút Thêm dữ liệu trên web).
Dữ liệu này không có GT nên chỉ để thử tool và làm demo, không dùng cho phiên đo.

File .zip được đọc từng ảnh vào bộ nhớ rồi giải mã; không giải nén ra đĩa theo
đường dẫn trong file, nên tên file lạ trong zip không ghi được ra ngoài thư mục.
"""

from __future__ import annotations

import re
import zipfile
from pathlib import Path

VIDEO_EXT = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
MAX_IMAGE_BYTES = 50 * 1024 * 1024


def _natural_key(name: str):
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", name)]


def _resize(cv2, img, max_width: int | None):
    h, w = img.shape[:2]
    if max_width and w > max_width:
        img = cv2.resize(img, (max_width, round(h * max_width / w)), interpolation=cv2.INTER_AREA)
    return img


def _write(cv2, img, path: Path) -> None:
    if not cv2.imwrite(str(path), img, [cv2.IMWRITE_JPEG_QUALITY, 95]):
        raise SystemExit(f"Không ghi được ảnh {path}")


def extract_video(
    src: Path,
    out_dir: Path,
    start_s: float = 0.0,
    duration_s: float = 10.0,
    fps: float = 5.0,
    max_width: int | None = 1280,
    max_frames: int = 300,
) -> dict:
    """Lấy ảnh ở ``fps`` từ giây ``start_s`` trong ``duration_s`` giây."""
    import cv2

    if fps <= 0 or duration_s <= 0 or start_s < 0:
        raise SystemExit("fps và độ dài phải lớn hơn 0, thời điểm bắt đầu không âm.")
    cap = cv2.VideoCapture(str(src))
    if not cap.isOpened():
        raise SystemExit(f"Không mở được video {src.name}. Thử đổi sang .mp4 (H.264).")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    if src_fps <= 0 or src_fps > 1000:
        src_fps = 30.0
    src_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    if src_frames and start_s >= src_frames / src_fps:
        cap.release()
        raise SystemExit(f"Video chỉ dài {src_frames / src_fps:.1f} giây, không bắt đầu được ở giây {start_s:g}.")
    targets = [start_s + i / fps for i in range(min(int(round(duration_s * fps)), max_frames))]
    if start_s > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(start_s * src_fps))
    idx = int(cap.get(cv2.CAP_PROP_POS_FRAMES) or 0)
    out_dir.mkdir(parents=True, exist_ok=True)
    written, ti, size = 0, 0, (0, 0)
    # Đọc tuần tự, lấy frame đầu tiên có thời điểm ≥ mốc cần lấy.
    while ti < len(targets):
        ok, img = cap.read()
        if not ok:
            break
        t = idx / src_fps
        idx += 1
        if t + 1e-6 < targets[ti]:
            continue
        img = _resize(cv2, img, max_width)
        size = (img.shape[1], img.shape[0])
        _write(cv2, img, out_dir / f"{written:06d}.jpg")
        written += 1
        ti += 1
        while ti < len(targets) and targets[ti] <= t + 1e-6:
            ti += 1  # fps cần lấy cao hơn fps của video
    cap.release()
    if written == 0:
        raise SystemExit("Không lấy được frame nào từ video.")
    return {
        "kind": "video",
        "fps": fps,
        "start_s": start_s,
        "duration_s": round(written / fps, 2),
        "frames": written,
        "width": size[0],
        "height": size[1],
        "src_fps": round(src_fps, 3),
        "src_frames": src_frames,
    }


def extract_images(src: Path, out_dir: Path, max_frames: int = 300, every: int = 1, max_width: int | None = 1280) -> dict:
    """Ảnh trong file .zip hoặc trong một thư mục, xếp theo tên (img2 trước img10)."""
    import cv2
    import numpy as np

    if src.is_dir():
        names = sorted((p for p in src.iterdir() if p.suffix.lower() in IMAGE_EXT), key=lambda p: _natural_key(p.name))

        def read(p):
            return cv2.imread(str(p))

        total = len(names)
    else:
        try:
            zf = zipfile.ZipFile(src)
        except zipfile.BadZipFile as exc:
            raise SystemExit(f"{src.name} không phải file .zip hợp lệ.") from exc
        names = sorted(
            (
                i
                for i in zf.infolist()
                if not i.is_dir()
                and Path(i.filename).suffix.lower() in IMAGE_EXT
                and "__MACOSX" not in i.filename
                and i.file_size <= MAX_IMAGE_BYTES
            ),
            key=lambda i: _natural_key(i.filename),
        )

        def read(info):
            return cv2.imdecode(np.frombuffer(zf.read(info), np.uint8), cv2.IMREAD_COLOR)

        total = len(names)
    picked = names[:: max(1, every)][:max_frames]
    if not picked:
        raise SystemExit(f"Không thấy ảnh ({', '.join(sorted(IMAGE_EXT))}) trong {src.name}.")
    out_dir.mkdir(parents=True, exist_ok=True)
    written, size = 0, (0, 0)
    for item in picked:
        img = read(item)
        if img is None:
            continue
        img = _resize(cv2, img, max_width)
        size = (img.shape[1], img.shape[0])
        _write(cv2, img, out_dir / f"{written:06d}.jpg")
        written += 1
    if written == 0:
        raise SystemExit(f"Không đọc được ảnh nào trong {src.name}.")
    return {"kind": "images", "frames": written, "width": size[0], "height": size[1], "src_images": total, "every": every}
