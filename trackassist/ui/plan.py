"""Bảng phân công (``paths.phan_cong``): danh sách phiên cần làm, mỗi dòng ``clip_id,dieu_kien``.

Giao diện web thêm/bỏ phiên ở đây (nút Tạo phiên ở tab Clip, hoặc tự thêm khi bắt đầu bấm giờ).
File cũ còn cột ``nguoi`` vẫn ghi tiếp được: giữ nguyên tiêu đề sẵn có, cột thiếu để trống.
"""

from __future__ import annotations

import csv
from pathlib import Path

COLUMNS = ["clip_id", "dieu_kien"]


class PlanError(ValueError):
    pass


def _read(path: Path) -> tuple[list[str], list[dict]]:
    if not path.is_file():
        return COLUMNS, []
    with path.open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        rows = list(reader)
        header = [h.strip() for h in (reader.fieldnames or COLUMNS)]
    return header, rows


def _key(r: dict) -> tuple[str, str]:
    return (r.get("clip_id") or "").strip(), (r.get("dieu_kien") or "").strip()


def has_session(path: Path, clip_id: str, dieu_kien: str) -> bool:
    return any(_key(r) == (clip_id, dieu_kien) for r in _read(path)[1])


def add_session(path: Path, clip_id: str, dieu_kien: str) -> bool:
    """Thêm một phiên. Trả về False nếu phiên đã có sẵn."""
    header, rows = _read(path)
    if any(_key(r) == (clip_id, dieu_kien) for r in rows):
        return False
    new = not path.is_file() or path.stat().st_size == 0
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=header, restval="", extrasaction="ignore", lineterminator="\n")
        if new:
            w.writeheader()
        w.writerow({"clip_id": clip_id, "dieu_kien": dieu_kien})
    return True


def remove_session(path: Path, clip_id: str, dieu_kien: str) -> None:
    header, rows = _read(path)
    keep = [r for r in rows if _key(r) != (clip_id, dieu_kien)]
    if len(keep) == len(rows):
        raise PlanError(f"Bảng phân công không có phiên {clip_id} {dieu_kien}.")
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=header, restval="", extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(keep)
    tmp.replace(path)
