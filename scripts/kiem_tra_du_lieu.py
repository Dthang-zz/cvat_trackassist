"""Kiểm tra số liệu phiên đo có HỢP LỆ trước khi chạy eval/report.

    python scripts/kiem_tra_du_lieu.py                          # số đo thật (configs/default.yaml)
    python scripts/kiem_tra_du_lieu.py --config configs/luyen_tap.yaml

Mỗi phiên hợp lệ khi:
- có đúng một dòng timesheet đọc được (giờ thật, ≤ 60 phút, xong = 1/0), thuộc bảng phân công;
- có file export ``<clip>_<dieu_kien>.zip`` kéo về từ CVAT, đúng số frame của clip, không rỗng;
- không phải dữ liệu mô phỏng/mẫu (ghi chú, năm 2000, trùng byte với exports_mo_phong/).
Ngoài ra kiểm guideline đã là v1 và có tag ``v0.9-pilot`` trước khi có phiên pilot.
Thoát mã 1 nếu có LỖI.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from trackassist.cli import _p, clip_dir  # noqa: E402
from trackassist.config import load_config  # noqa: E402
from trackassist.eval.timesheet import _parse_time, read_timesheet  # noqa: E402
from trackassist.io.cvat_xml import read_cvat_xml  # noqa: E402
from trackassist.schema import load_clip  # noqa: E402

FAKE_MARKS = ("mô phỏng", "mo phong", "mẫu")  # chắc chắn không phải phiên đo
TRIAL_MARKS = ("test", "thử")  # có thể là phiên thử: cần xem lại
SIM_DIR = ROOT / "exports_mo_phong"


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check(cfg: dict, now: datetime) -> tuple[list[str], list[str], list[str]]:
    errors, warns, ok = [], [], []

    # 1. Guideline v1 và tag đóng băng
    guide = (ROOT / "guideline" / "GUIDELINE_TRACK.md").read_text(encoding="utf-8").splitlines()[0]
    (ok if "v1" in guide else errors).append(f"Guideline: {guide.lstrip('# ').strip()}")
    strict = cfg["paths"]["exports"] == "exports"  # luật đóng băng chỉ áp cho số đo thật, không cho luyện tập
    tags = subprocess.run(["git", "tag", "--list", "v0.9-pilot"], cwd=ROOT, capture_output=True, text=True).stdout.strip()

    # 2. Bảng phân công
    with _p(cfg, "phan_cong").open(encoding="utf-8-sig", newline="") as fh:
        plan = [(r["clip_id"].strip(), r["dieu_kien"].strip()) for r in csv.DictReader(fh)]
    plan_set = set(plan)

    # 3. Timesheet
    ts_path = _p(cfg, "timesheet")
    rows = list(csv.DictReader(ts_path.open(encoding="utf-8-sig", newline=""))) if ts_path.is_file() else []
    sessions, problems = read_timesheet(ts_path) if ts_path.is_file() else ([], ["chưa có file timesheet"])
    errors += [f"Timesheet {p}" for p in problems if "dòng" in p or "thiếu cột" in p]
    for line, r in enumerate(rows, start=2):
        key = (r["clip_id"].strip(), r["dieu_kien"].strip())
        note = (r.get("ghi_chu") or "").lower()
        if key not in plan_set:
            errors.append(f"Timesheet dòng {line}: {key[0]} {key[1]} không có trong {_p(cfg, 'phan_cong').name}")
        if any(m in note for m in FAKE_MARKS):
            errors.append(f"Timesheet dòng {line}: ghi chú {r.get('ghi_chu')!r} cho thấy dữ liệu mô phỏng/mẫu")
        elif any(m in note for m in TRIAL_MARKS):
            warns.append(f"Timesheet dòng {line}: ghi chú {r.get('ghi_chu')!r} — phiên thử? Phiên đo phải là lần làm thật")
        try:
            start, end = _parse_time(r["bat_dau"]), _parse_time(r["ket_thuc"])
            if start.year < 2026:
                errors.append(f"Timesheet dòng {line}: ngày {start:%Y-%m-%d} không phải giờ bấm thật")
            if end > now:
                errors.append(f"Timesheet dòng {line}: giờ kết thúc {end} ở tương lai")
        except ValueError:
            pass  # read_timesheet đã báo
    timed = {(s.clip_id, s.dieu_kien): s for s in sessions}

    # 4. Export
    exp_dir = _p(cfg, "exports")
    sim_hashes = {_sha(p) for p in SIM_DIR.glob("*.zip")} if SIM_DIR.is_dir() else set()
    exports = {}
    for p in sorted(exp_dir.glob("*.zip")) if exp_dir.is_dir() else []:
        exports[tuple(p.stem.split("_", 1))] = p

    for key in plan:
        cid, cond = key
        name = f"{cid} {cond}"
        p = exports.get(key)
        s = timed.get(key)
        if s is None and p is None:
            continue  # chưa làm
        if s is None:
            errors.append(f"{name}: có export nhưng chưa có dòng timesheet")
        if p is None:
            warns.append(f"{name}: đã bấm giờ nhưng chưa kéo export về ({exp_dir.name}/{cid}_{cond}.zip)")
            continue
        if _sha(p) in sim_hashes:
            errors.append(f"{name}: export trùng byte với một file trong exports_mo_phong/ (dữ liệu mô phỏng)")
            continue
        try:
            clip = read_cvat_xml(p, cid)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{name}: không đọc được export ({exc})")
            continue
        gt_path = clip_dir(cfg, cid) / "gt.json"
        if gt_path.is_file() and load_clip(gt_path).frames != clip.frames:
            errors.append(f"{name}: export có {clip.frames} frame, clip có {load_clip(gt_path).frames}")
        if not clip.tracks:
            errors.append(f"{name}: export rỗng (0 track)")
        if cond == "pilot" and not (clip_dir(cfg, cid) / "pre.json").is_file():
            errors.append(f"{name}: thiếu bản nháp runs/{cid}/pre.json để đếm công sửa")
        if cond == "pilot" and not tags and strict:
            errors.append(f"{name}: chưa có tag v0.9-pilot (tham số phải đóng băng trước phiên pilot)")
        if s and s.minutes < 2:
            warns.append(f"{name}: chỉ {s.minutes} phút — có quên bấm dừng/bắt đầu không?")
        if s and p and not any(e.startswith(name + ":") for e in errors):
            ok.append(f"{name}: {s.minutes} phút, {len(clip.tracks)} track, xong={int(s.xong)}")
    for key in exports:
        if key not in plan_set:
            errors.append(f"{exports[key].name}: không thuộc bảng phân công")

    done = sum(1 for k in plan if k in timed and k in exports)
    ok.insert(0, f"Phiên đủ timesheet + export: {done}/{len(plan)}")
    if not tags:
        warns.append("Chưa có tag v0.9-pilot")
    return errors, warns, ok


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=None, help="mặc định: số đo thật (configs/default.yaml)")
    args = ap.parse_args()
    cfg = load_config(args.config)
    errors, warns, ok = check(cfg, datetime.now())
    print(f"Kiểm tra số liệu: {args.config or 'configs/default.yaml (số đo thật)'}")
    for x in ok:
        print(f"  OK    {x}")
    for x in warns:
        print(f"  CHÚ Ý {x}")
    for x in errors:
        print(f"  LỖI   {x}")
    print("→ HỢP LỆ" if not errors else f"→ {len(errors)} LỖI, sửa trước khi chạy eval/report")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
