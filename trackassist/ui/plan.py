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


def allowed_conditions(clip_id: str) -> list[str]:
    """Phiên hợp lệ theo thiết kế thí nghiệm: C00 hiệu chuẩn, C01.. gán tay + sửa nháp, K.. đối chứng.

    Clip khác (luyện tập P, tune T, khói S, tự thêm U) chỉ có gán tay và sửa nháp.
    """
    if clip_id == "C00":
        return ["hieu_chuan"]
    if clip_id.startswith("K"):
        return ["doi_chung"]
    return ["baseline", "pilot"]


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


def drop_clip_rows(path: Path, clip_id: str) -> int:
    """Bỏ mọi dòng của một clip trong file CSV (phân công, timesheet, kết quả). Giữ tiêu đề và BOM sẵn có.

    Dùng khi xoá dữ liệu tự thêm U..: mã clip sẽ được dùng lại, dòng cũ không được dính sang clip mới.
    """
    if not path.is_file():
        return 0
    bom = path.read_bytes().startswith(b"\xef\xbb\xbf")
    header, rows = _read(path)
    keep = [r for r in rows if (r.get("clip_id") or "").strip() != clip_id]
    if len(keep) == len(rows):
        return 0
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8-sig" if bom else "utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=header, restval="", extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(keep)
    tmp.replace(path)
    return len(rows) - len(keep)
