"""Sinh bộ dữ liệu MÔ PHỎNG (export + timesheet ảo) cho các task luyện tập.

    python scripts/mo_phong.py --config configs/mo_phong.yaml
    trackassist --config configs/mo_phong.yaml eval
    trackassist --config configs/mo_phong.yaml report

KHÔNG PHẢI SỐ ĐO: chỉ để chạy thử quy trình. Xem docstring của trackassist/mo_phong.py.
"""

from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from trackassist.cli import _p, clip_dir  # noqa: E402
from trackassist.config import load_config  # noqa: E402
from trackassist.mo_phong import check_safe, run  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=str(ROOT / "configs" / "mo_phong.yaml"))
    ap.add_argument("clips", nargs="*", help="chỉ sinh cho các clip này (mặc định: mọi dòng trong phan_cong)")
    args = ap.parse_args()

    cfg = load_config(args.config)
    real = load_config(None)
    with _p(cfg, "phan_cong").open(encoding="utf-8-sig", newline="") as fh:
        sessions = [(r["clip_id"].strip(), r["dieu_kien"].strip()) for r in csv.DictReader(fh)]
    if args.clips:
        sessions = [s for s in sessions if s[0] in args.clips]
    exports, timesheet = _p(cfg, "exports"), _p(cfg, "timesheet")
    check_safe(cfg, sorted({c for c, _ in sessions}), exports, timesheet, _p(real, "exports"), _p(real, "timesheet"))

    rows = run(cfg, sessions, clip_dir(cfg, "x").parent, exports, timesheet)
    print("DỮ LIỆU MÔ PHỎNG — không phải số đo")
    print(f"{'phiên':<16}{'phút':>6}  thao tác")
    for r in rows:
        ed = r["_edits"]
        print(f"{r['clip_id'] + ' ' + r['dieu_kien']:<16}{r['_minutes']:>6}  {ed['total']}  {ed}")
    print(f"→ {len(rows)} export trong {exports}")
    print(f"→ {timesheet}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
