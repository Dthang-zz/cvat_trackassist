"""Đọc và kiểm ``logs/timesheet.csv``.

Cột: clip_id, dieu_kien, bat_dau, ket_thuc, phut_nghi, xong, ghi_chu. Một phiên = một clip + một điều kiện
(file cũ còn cột ``nguoi`` vẫn đọc được, cột đó bị bỏ qua).
``bat_dau``/``ket_thuc`` dạng ``2026-12-08 14:05`` (hoặc ``14:05`` khi cùng ngày).
"""

from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

COLUMNS = ["clip_id", "dieu_kien", "bat_dau", "ket_thuc", "phut_nghi", "xong", "ghi_chu"]
CONDITIONS = {"baseline", "pilot", "doi_chung", "hieu_chuan"}
MAX_MINUTES = 60
TRUE = {"1", "co", "có", "yes", "true", "x"}
FALSE = {"0", "khong", "không", "no", "false", ""}


@dataclass
class Session:
    clip_id: str
    dieu_kien: str
    minutes: float
    xong: bool
    ghi_chu: str


def _parse_time(text: str) -> datetime:
    text = text.strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            pass
    raise ValueError(f"không đọc được thời gian {text!r}")


def read_timesheet(path: str | Path) -> tuple[list[Session], list[str]]:
    """Trả về (danh sách phiên hợp lệ, danh sách lỗi/cảnh báo kèm số dòng)."""
    sessions, problems = [], []
    with Path(path).open(encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        missing = [c for c in COLUMNS if c not in (reader.fieldnames or [])]
        if missing:
            return [], [f"thiếu cột: {', '.join(missing)}"]
        seen = set()
        for line, row in enumerate(reader, start=2):
            try:
                cond = row["dieu_kien"].strip()
                if cond not in CONDITIONS:
                    raise ValueError(f"dieu_kien={cond!r} không thuộc {sorted(CONDITIONS)}")
                start, end = _parse_time(row["bat_dau"]), _parse_time(row["ket_thuc"])
                if end < start:
                    end += timedelta(days=1)
                rest = float(row["phut_nghi"] or 0)
                minutes = (end - start).total_seconds() / 60 - rest
                if minutes <= 0:
                    raise ValueError("thời gian làm ≤ 0 phút")
                done_text = row["xong"].strip().lower()
                if done_text not in TRUE | FALSE:
                    raise ValueError(f"xong={row['xong']!r}: dùng 1/0")
                key = (row["clip_id"].strip(), cond)
                if key in seen:
                    problems.append(f"dòng {line}: trùng phiên {key}")
                seen.add(key)
                if minutes > MAX_MINUTES + 1:
                    problems.append(f"dòng {line}: {minutes:.0f} phút, vượt giới hạn {MAX_MINUTES} phút/phiên")
                sessions.append(Session(key[0], cond, round(minutes, 1), done_text in TRUE, row.get("ghi_chu", "")))
            except (ValueError, KeyError) as exc:
                problems.append(f"dòng {line}: {exc}")
    return sessions, problems
