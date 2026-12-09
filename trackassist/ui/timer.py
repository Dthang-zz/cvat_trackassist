"""Bấm giờ một phiên gán nhãn rồi ghi một dòng vào ``logs/timesheet.csv``.

Theo quy trình trong kế hoạch: bắt đầu khi job CVAT đã tải xong ảnh, dừng khi đã
Save lần cuối và tự kiểm xong, trừ thời gian nghỉ, tối đa 60 phút/phiên.

Mọi mốc thời gian do máy chủ ghi và lưu ngay vào ``logs/.timer.json``, nên tải
lại trang, đóng trình duyệt hay khởi động lại ``trackassist ui`` đều không mất giờ.
"""

from __future__ import annotations

import csv
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Callable

from ..eval.timesheet import COLUMNS, CONDITIONS, MAX_MINUTES

CLIP_RE = re.compile(r"^[A-Z]\d{2}$")
FMT = "%Y-%m-%d %H:%M:%S"


class TimerError(ValueError):
    pass


class SessionTimer:
    def __init__(
        self,
        state_path: Path,
        timesheet_path: Path,
        now: Callable[[], datetime] = datetime.now,
        measured: Callable[[str], bool] = lambda c: c[:1] in ("C", "K"),
    ):
        self.measured = measured
        self.state_path = Path(state_path)
        self.timesheet_path = Path(timesheet_path)
        self.now = now

    # ---------------------------------------------------------------- trạng thái

    def _load(self) -> dict | None:
        if not self.state_path.is_file():
            return None
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    def _save(self, st: dict | None) -> None:
        if st is None:
            self.state_path.unlink(missing_ok=True)
            return
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.state_path)

    def _need_active(self) -> dict:
        st = self._load()
        if st is None:
            raise TimerError("Chưa có phiên nào đang bấm giờ.")
        return st

    def _seconds(self, st: dict, now: datetime) -> tuple[float, float]:
        start = datetime.strptime(st["bat_dau"], FMT)
        pause = float(st.get("nghi_truoc", 0.0))  # giây nghỉ của các lần trước (phiên sửa tiếp)
        for a, b in st["pauses"]:
            end = datetime.strptime(b, FMT) if b else now
            pause += (end - datetime.strptime(a, FMT)).total_seconds()
        total = (now - start).total_seconds()
        return max(total - pause, 0.0), pause

    def state(self) -> dict:
        st = self._load()
        if st is None:
            return {"active": False, "limit_minutes": MAX_MINUTES}
        now = self.now()
        work, pause = self._seconds(st, now)
        return {
            "active": True,
            "clip_id": st["clip_id"],
            "dieu_kien": st["dieu_kien"],
            "bat_dau": st["bat_dau"],
            "paused": bool(st["pauses"]) and st["pauses"][-1][1] is None,
            "n_pauses": len(st["pauses"]),
            "work_seconds": round(work, 1),
            "pause_seconds": round(pause, 1),
            "limit_minutes": MAX_MINUTES,
            "lan": st.get("lan", 1),  # lần làm thứ mấy của phiên (sửa tiếp thì > 1)
        }

    # ---------------------------------------------------------------- thao tác

    def _existing_keys(self) -> set[tuple[str, str]]:
        if not self.timesheet_path.is_file():
            return set()
        with self.timesheet_path.open(encoding="utf-8-sig", newline="") as fh:
            return {(r["clip_id"].strip(), r["dieu_kien"].strip()) for r in csv.DictReader(fh)}

    def start(self, clip_id: str, dieu_kien: str) -> dict:
        clip_id, dieu_kien = clip_id.strip(), dieu_kien.strip()
        if self._load() is not None:
            raise TimerError("Đang có một phiên bấm giờ. Kết thúc hoặc bỏ phiên đó trước.")
        if not CLIP_RE.match(clip_id):
            raise TimerError(f"Mã clip {clip_id!r} không hợp lệ (dạng C01, K02, T01).")
        if dieu_kien not in CONDITIONS:
            raise TimerError(f"Điều kiện phải là một trong {', '.join(sorted(CONDITIONS))}.")
        if (clip_id, dieu_kien) in self._existing_keys():
            hint = "Sửa tay file nếu cần làm lại." if self.measured(clip_id) else "Mở job trên CVAT, bấm Sửa tiếp ở bảng extension để làm thêm (giờ cộng dồn)."
            raise TimerError(f"Timesheet đã có phiên {clip_id} {dieu_kien}. {hint}")
        self._save({"clip_id": clip_id, "dieu_kien": dieu_kien, "bat_dau": self.now().strftime(FMT), "pauses": []})
        return self.state()

    def reopen(self, clip_id: str, dieu_kien: str) -> dict:
        """Sửa tiếp một phiên đã ghi: lấy dòng timesheet của phiên ra, đồng hồ chạy tiếp từ tổng cũ.

        Khoảng từ lần kết thúc trước tới bây giờ tính là nghỉ, nên phút làm = tổng các lần.
        Kết thúc thì ghi lại đúng một dòng cho phiên (báo cáo đọc như cũ); Bỏ phiên thì trả dòng cũ về.
        """
        clip_id, dieu_kien = clip_id.strip(), dieu_kien.strip()
        if self._load() is not None:
            raise TimerError("Đang có một phiên bấm giờ. Kết thúc hoặc bỏ phiên đó trước.")
        if not CLIP_RE.match(clip_id) or dieu_kien not in CONDITIONS:
            raise TimerError(f"Phiên {clip_id} {dieu_kien} không hợp lệ.")
        if self.measured(clip_id):
            raise TimerError(f"{clip_id} là clip đo: mỗi phiên chỉ bấm giờ một lần theo thiết kế thí nghiệm.")
        header, rows = self._rows()
        idx = next((i for i in range(len(rows) - 1, -1, -1) if (rows[i]["clip_id"].strip(), rows[i]["dieu_kien"].strip()) == (clip_id, dieu_kien)), None)
        if idx is None:
            raise TimerError(f"Timesheet chưa có phiên {clip_id} {dieu_kien}: bấm Bắt đầu.")
        old = rows[idx]
        try:
            start = datetime.strptime(old["bat_dau"].strip(), FMT)
            end = datetime.strptime(old["ket_thuc"].strip(), FMT)
            rest = float(old.get("phut_nghi") or 0) * 60
        except ValueError as exc:
            raise TimerError(f"Dòng timesheet của {clip_id} {dieu_kien} được sửa tay (thiếu ngày giờ đầy đủ): không nối tiếp được.") from exc
        now = self.now()
        if now < end:
            raise TimerError("Giờ máy đang trước lần kết thúc trước: kiểm lại đồng hồ máy.")
        old_note = (old.get("ghi_chu") or "").strip()
        m = re.search(r"\[lần (\d+)\]$", old_note)
        lan = int(m.group(1)) if m else 1
        self._save({
            "clip_id": clip_id,
            "dieu_kien": dieu_kien,
            "bat_dau": start.strftime(FMT),
            "pauses": [[end.strftime(FMT), now.strftime(FMT)]],  # khoảng giữa hai lần làm
            "nghi_truoc": rest,
            "lan": lan + 1,
            "ghi_chu_truoc": re.sub(r"\s*\[lần \d+\]$", "", old_note),
            "dong_cu": old,  # trả lại nếu bỏ phiên
        })
        self._write_rows(header, rows[:idx] + rows[idx + 1 :])
        return self.state()

    def _rows(self) -> tuple[list[str], list[dict]]:
        if not self.timesheet_path.is_file():
            return COLUMNS, []
        with self.timesheet_path.open(encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            return [h.strip() for h in (reader.fieldnames or COLUMNS)], [r for r in reader if (r.get("clip_id") or "").strip()]

    def _write_rows(self, header: list[str], rows: list[dict]) -> None:
        tmp = self.timesheet_path.with_suffix(".tmp")
        with tmp.open("w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=header, restval="", extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(rows)
        tmp.replace(self.timesheet_path)

    def pause(self) -> dict:
        st = self._need_active()
        if st["pauses"] and st["pauses"][-1][1] is None:
            raise TimerError("Phiên đang nghỉ rồi.")
        st["pauses"].append([self.now().strftime(FMT), None])
        self._save(st)
        return self.state()

    def resume(self) -> dict:
        st = self._need_active()
        if not st["pauses"] or st["pauses"][-1][1] is not None:
            raise TimerError("Phiên không ở trạng thái nghỉ.")
        st["pauses"][-1][1] = self.now().strftime(FMT)
        self._save(st)
        return self.state()

    def stop(self, xong: bool, ghi_chu: str = "") -> dict:
        st = self._need_active()
        ghi_chu = " ".join(ghi_chu.split())
        if not xong and not ghi_chu:
            raise TimerError("Phiên chưa xong: ghi phần còn lại vào ghi chú.")
        now = self.now()
        if st["pauses"] and st["pauses"][-1][1] is None:
            st["pauses"][-1][1] = now.strftime(FMT)
        work, pause = self._seconds(st, now)
        lan = st.get("lan", 1)
        if lan > 1:  # phiên sửa tiếp: giữ ghi chú cũ, đánh dấu số lần làm
            ghi_chu = "; ".join(x for x in (st.get("ghi_chu_truoc", ""), ghi_chu) if x) + f" [lần {lan}]"
        row = {
            "clip_id": st["clip_id"],
            "dieu_kien": st["dieu_kien"],
            "bat_dau": st["bat_dau"],
            "ket_thuc": now.strftime(FMT),
            "phut_nghi": f"{pause / 60:.2f}",
            "xong": "1" if xong else "0",
            "ghi_chu": ghi_chu.strip(),
        }
        self._append(row)
        self._save(None)
        return {**row, "phut_lam": round(work / 60, 1), "lan": lan}

    def cancel(self) -> None:
        st = self._need_active()
        if st.get("dong_cu"):  # bỏ lần sửa tiếp: phiên giữ đúng như trước khi mở lại
            self._append(st["dong_cu"])
        self._save(None)

    def _append(self, row: dict) -> None:
        path = self.timesheet_path
        path.parent.mkdir(parents=True, exist_ok=True)
        new = not path.is_file() or path.stat().st_size == 0
        if not new and not path.read_bytes().endswith(b"\n"):
            with path.open("a", encoding="utf-8", newline="") as fh:
                fh.write("\n")
        with path.open("a", encoding="utf-8", newline="") as fh:
            # File cũ có thể còn cột "nguoi": ghi theo tiêu đề sẵn có của file, cột thiếu để trống.
            fields = COLUMNS if new else _header(path)
            w = csv.DictWriter(fh, fieldnames=fields, restval="", extrasaction="ignore", lineterminator="\n")
            if new:
                w.writeheader()
            w.writerow(row)


def _header(path: Path) -> list[str]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        head = next(csv.reader(fh), None)
    return [h.strip() for h in head] if head else COLUMNS
