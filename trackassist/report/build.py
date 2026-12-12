"""Bảng và biểu đồ baseline vs pilot (so theo cặp trên cùng clip).

Đầu vào: ``results/sessions.csv`` (từ ``trackassist eval``) và ``logs/timesheet.csv``.
Đầu ra: ``results/baseline_vs_pilot.csv``, ``report/results.md``, ``report/results.html``.

Báo cáo đủ từng cặp và trung vị; 6 cặp là mẫu nhỏ nên không kết luận về ý
nghĩa thống kê. Hiệu ứng quen tay: so thời gian gán tay tuần 2 (baseline) với
phiên đối chứng tuần 3 của cùng người.
"""

from __future__ import annotations

import csv
import html
import math
from pathlib import Path
from statistics import median

from ..config import is_measured_clip
from ..eval.timesheet import read_timesheet

METRICS = [
    ("minutes", "Thời gian (phút)", "lower"),
    ("edits_total", "Số thao tác", "lower"),
    ("num_switches", "ID switch", "lower"),
    ("mota", "MOTA", "higher"),
    ("idf1", "IDF1", "higher"),
]


def _f(v):
    try:
        x = float(v)
        return None if math.isnan(x) else x
    except (TypeError, ValueError):
        return None


# Clip tune (T), khói (S) và dữ liệu tự thêm (U) chỉ để thử tool: phiên trên đó không vào báo cáo.
NOT_MEASURED_PREFIX = ("T", "S", "U")


def is_measured(clip_id: str) -> bool:
    """Vào báo cáo: clip của thiết kế thí nghiệm hiện hành (clips/phan_cong.csv), hoặc clip không phải T/S/U."""
    return is_measured_clip(clip_id) or clip_id[:1] not in NOT_MEASURED_PREFIX


def load_sessions(sessions_csv: Path, timesheet_csv: Path | None, all_clips: bool = False) -> tuple[list[dict], list[str]]:
    """``all_clips=True`` (chỉ dùng cho bộ mô phỏng) giữ cả clip khói/tune S, T, U."""
    measured = (lambda cid: True) if all_clips else is_measured
    rows = list(csv.DictReader(Path(sessions_csv).open(encoding="utf-8-sig"))) if Path(sessions_csv).is_file() else []
    rows = [r for r in rows if measured(r["clip_id"])]
    problems: list[str] = []
    times = {}
    if timesheet_csv and Path(timesheet_csv).is_file():
        ts, problems = read_timesheet(timesheet_csv)
        times = {(s.clip_id, s.dieu_kien): s for s in ts if measured(s.clip_id)}
    for r in rows:
        s = times.get((r["clip_id"], r["dieu_kien"]))
        r["minutes"] = s.minutes if s else None
        r["xong"] = s.xong if s else None
        if s is None:
            problems.append(f"{r['clip_id']} {r['dieu_kien']}: chưa có dòng timesheet")
    seen = {(r["clip_id"], r["dieu_kien"]) for r in rows}
    for clip, cond in sorted(k for k in times if k not in seen):
        problems.append(f"{clip} {cond}: có dòng timesheet nhưng chưa có kết quả eval (thiếu export hoặc chưa chạy `trackassist eval`)")
    return rows, problems


COND_ORDER = {"hieu_chuan": 0, "baseline": 1, "pilot": 2, "doi_chung": 3}


def session_rows(rows: list[dict]) -> list[dict]:
    """Mọi phiên (kể cả phiên chưa có cặp), xếp theo điều kiện rồi clip."""
    return sorted(rows, key=lambda r: (COND_ORDER.get(r["dieu_kien"], 9), r["clip_id"]))


def _session_lines(rows: list[dict]) -> list[str]:
    head = "| Clip | Điều kiện | Xong | " + " | ".join(label for _, label, _ in METRICS) + " |"
    lines = [head, "|" + "---|" * (len(METRICS) + 3)]
    for r in session_rows(rows):
        xong = {True: "có", False: "chưa"}.get(r.get("xong"), "—")
        cells = [_fmt(_f(r.get(k)), k) for k, _, _ in METRICS]
        lines.append(f"| {r['clip_id']} | {r['dieu_kien']} | {xong} | " + " | ".join(cells) + " |")
    for cond in sorted({r["dieu_kien"] for r in rows}, key=lambda c: COND_ORDER.get(c, 9)):
        group = [r for r in rows if r["dieu_kien"] == cond]
        cells = []
        for k, _, _ in METRICS:
            vals = [v for v in (_f(r.get(k)) for r in group) if v is not None]
            cells.append(_fmt(median(vals), k) if vals else "—")
        lines.append(f"| **Trung vị {cond}** | n = {len(group)} | | " + " | ".join(cells) + " |")
    return lines


def paired_table(rows: list[dict]) -> list[dict]:
    by = {}
    for r in rows:
        by.setdefault(r["clip_id"], {})[r["dieu_kien"]] = r
    out = []
    for clip in sorted(by):
        b, p = by[clip].get("baseline"), by[clip].get("pilot")
        if not (b and p):
            continue
<<<<<<< HEAD
        row = {"clip_id": clip}
=======
        if b.get("xong") is not True or p.get("xong") is not True:
            continue
        row = {"clip_id": clip, "nguoi_baseline": b["nguoi"], "nguoi_pilot": p["nguoi"]}
>>>>>>> d7b4eb8 (update UI)
        for key, _, _ in METRICS:
            bv, pv = _f(b.get(key)), _f(p.get(key))
            row[f"{key}_baseline"] = bv
            row[f"{key}_pilot"] = pv
            row[f"{key}_delta"] = None if bv is None or pv is None else pv - bv
            row[f"{key}_pct"] = None if bv in (None, 0) or pv is None else (pv - bv) / bv
        row["xong_baseline"], row["xong_pilot"] = b.get("xong"), p.get("xong")
        out.append(row)
    return out


def summarize(pairs: list[dict], targets: dict) -> dict:
    def med(key):
        vals = [r[key] for r in pairs if r.get(key) is not None]
        return median(vals) if vals else None

    s = {f"{k}_{suf}": med(f"{k}_{suf}") for k, _, _ in METRICS for suf in ("baseline", "pilot", "delta", "pct")}
    checks = []
    if s["minutes_pct"] is not None:
        checks.append(("Thời gian/chuỗi giảm ≥ {:.0%}".format(targets["time_reduction"]), -s["minutes_pct"] >= targets["time_reduction"]))
    if s["edits_total_pct"] is not None:
        checks.append(("Số thao tác giảm ≥ {:.0%}".format(targets["edit_reduction"]), -s["edits_total_pct"] >= targets["edit_reduction"]))
    if s["num_switches_delta"] is not None:
        checks.append(("IDSW bản cuối pilot ≤ baseline", s["num_switches_delta"] <= 0))
    for k in ("mota", "idf1"):
        if s[f"{k}_delta"] is not None:
            checks.append((f"{k.upper()} pilot không thấp hơn baseline quá {targets['quality_drop']}", s[f"{k}_delta"] >= -targets["quality_drop"]))
    s["checks"] = checks
    return s


def practice_effect(rows: list[dict]) -> list[dict]:
    """Thời gian gán tay tuần 2 (baseline) vs phiên đối chứng tuần 3 (trung vị mọi phiên, không tách theo người)."""
    base = [_f(r["minutes"]) for r in rows if r["dieu_kien"] == "baseline" and _f(r["minutes"])]
    ctrl = [_f(r["minutes"]) for r in rows if r["dieu_kien"] == "doi_chung" and _f(r["minutes"])]
    if not (base and ctrl):
        return []
    b, c = median(base), median(ctrl)
    return [{"n_baseline": len(base), "n_doi_chung": len(ctrl), "baseline_tuan2": b, "doi_chung_tuan3": c, "pct": (c - b) / b}]


def _fmt(v, key="", pct=False):
    if v is None:
        return "—"
    if pct:
        return f"{v:+.0%}"
    if key in ("mota", "idf1"):
        return f"{v:.3f}"
    return f"{v:.1f}" if isinstance(v, float) and not v.is_integer() else f"{v:.0f}"


def to_markdown(pairs, summary, practice, problems, sessions=None) -> str:
    lines = ["# Kết quả baseline vs pilot", ""]
    lines.append(f"{len(pairs)} cặp clip có đủ hai phiên hoàn thành. Phiên chưa hoàn tất vẫn được giữ ở bảng từng phiên, nhưng không được tính vào so sánh theo cặp. Mỗi ô: baseline → pilot (chênh lệch %). Dòng cuối là trung vị.")
    lines.append("")
    head = "| Clip | " + " | ".join(label for _, label, _ in METRICS) + " |"
    lines += [head, "|" + "---|" * (len(METRICS) + 1)]
    for r in pairs:
        cells = [
            f"{_fmt(r[f'{k}_baseline'], k)} → {_fmt(r[f'{k}_pilot'], k)} ({_fmt(r[f'{k}_pct'], pct=True)})" for k, _, _ in METRICS
        ]
        lines.append(f"| {r['clip_id']} | " + " | ".join(cells) + " |")
    if pairs:
        cells = [
            f"{_fmt(summary[f'{k}_baseline'], k)} → {_fmt(summary[f'{k}_pilot'], k)} ({_fmt(summary[f'{k}_pct'], pct=True)})"
            for k, _, _ in METRICS
        ]
        lines.append("| **Trung vị** | " + " | ".join(cells) + " |")
    lines += ["", "## Đối chiếu mục tiêu", ""]
    for name, ok in summary.get("checks", []):
        lines.append(f"- {'Đạt' if ok else 'Chưa đạt'}: {name}")
    lines += ["", "## Hiệu ứng quen tay (gán tay tuần 2 vs đối chứng tuần 3)", ""]
    if practice:
        lines += ["| Số phiên (tuần 2 / tuần 3) | Tuần 2 (phút) | Tuần 3 (phút) | Thay đổi |", "|---|---|---|---|"]
        for p in practice:
            lines.append(f"| {p['n_baseline']} / {p['n_doi_chung']} | {p['baseline_tuan2']:.1f} | {p['doi_chung_tuan3']:.1f} | {p['pct']:+.0%} |")
        med_pct = median(p["pct"] for p in practice)
        lines += ["", f"Trung vị thay đổi do quen tay: {med_pct:+.0%}. Phần giảm thời gian của pilot cần trừ đi mức này trước khi quy cho tool."]
    else:
        lines.append("Chưa có phiên đối chứng.")
    if sessions:
        lines += ["", "## Từng phiên", "", "Thời gian lấy từ `logs/timesheet.csv`; các cột còn lại từ `results/sessions.csv`.", ""]
        lines += _session_lines(sessions)
    if problems:
        lines += ["", "## Cần kiểm lại dữ liệu", ""] + [f"- {p}" for p in problems]
    return "\n".join(lines) + "\n"


def _svg_pairs(pairs, key, label, width=560, row=26) -> str:
    vals = [v for r in pairs for v in (r[f"{key}_baseline"], r[f"{key}_pilot"]) if v is not None]
    if not vals:
        return ""
    lo, hi = min(0.0, min(vals)), max(vals) * 1.05 or 1.0
    left, right = 70, 20
    h = 40 + row * len(pairs)

    def x(v):
        return left + (v - lo) / (hi - lo) * (width - left - right)

    parts = [f'<svg viewBox="0 0 {width} {h}" width="100%" role="img" aria-label="{html.escape(label)}">']
    parts.append(f'<text x="{left}" y="16" class="t">{html.escape(label)}</text>')
    for i, r in enumerate(pairs):
        y = 34 + i * row
        b, p = r[f"{key}_baseline"], r[f"{key}_pilot"]
        parts.append(f'<text x="8" y="{y + 4}" class="m">{r["clip_id"]}</text>')
        if b is not None and p is not None:
            parts.append(f'<line x1="{x(b)}" y1="{y}" x2="{x(p)}" y2="{y}" stroke="var(--line)" stroke-width="3"/>')
        if b is not None:
            parts.append(f'<circle cx="{x(b)}" cy="{y}" r="6" fill="var(--base)"><title>baseline {b:.2f}</title></circle>')
        if p is not None:
            parts.append(f'<circle cx="{x(p)}" cy="{y}" r="6" fill="var(--pilot)"><title>pilot {p:.2f}</title></circle>')
    parts.append("</svg>")
    return "".join(parts)


MO_PHONG_BANNER = (
    "> **DỮ LIỆU MÔ PHỎNG — KHÔNG PHẢI SỐ ĐO.** Export và thời gian do `scripts/mo_phong.py` sinh từ GT/bản nháp "
    "theo mô hình giả định trong `configs/mo_phong.yaml`. Chỉ dùng để chạy thử quy trình eval → report; "
    "không đưa vào báo cáo dự án."
)


def to_html(md_text: str, pairs, mo_phong: bool = False) -> str:
    charts = "".join(f'<div class="card">{_svg_pairs(pairs, k, lb)}</div>' for k, lb, _ in METRICS)
    body = html.escape(md_text)
    return f"""<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Baseline vs pilot</title><style>
:root{{--bg:#fbfaf7;--fg:#1d1d1b;--muted:#6b6a64;--line:#d9d6cc;--card:#fff;--base:#8a8a82;--pilot:#2f6fd6}}
@media (prefers-color-scheme:dark){{:root:not([data-theme="light"]){{--bg:#16161a;--fg:#ecebe6;--muted:#a3a29b;--line:#3a3a42;--card:#1e1e24;--base:#9a9a92;--pilot:#6ea8ff}}}}
body{{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,"Segoe UI",sans-serif}}
main{{max-width:960px;margin:0 auto;padding:24px 16px}}.card{{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:12px 0}}
.t{{fill:var(--fg);font-weight:600;font-size:13px}}.m{{fill:var(--muted);font-size:12px}}pre{{white-space:pre-wrap;overflow-x:auto}}
.lg span{{margin-right:16px}}.dot{{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px}}
</style></head><body><main><h1>Baseline vs pilot</h1>{'<p class="card" style="border:2px solid #d64545;font-weight:600">DỮ LIỆU MÔ PHỎNG — KHÔNG PHẢI SỐ ĐO. Chỉ dùng để chạy thử quy trình.</p>' if mo_phong else ''}
<p class="lg"><span><i class="dot" style="background:var(--base)"></i>baseline (gán tay)</span><span><i class="dot" style="background:var(--pilot)"></i>pilot (sửa nháp)</span></p>
{charts}<div class="card"><pre>{body}</pre></div></main></body></html>
"""


def build_report(
    sessions_csv: Path, timesheet_csv: Path, out_dir: Path, report_dir: Path, targets: dict, mo_phong: bool = False
) -> dict:
    rows, problems = load_sessions(sessions_csv, timesheet_csv, all_clips=mo_phong)
    pairs = paired_table(rows)
    summary = summarize(pairs, targets)
    practice = practice_effect(rows)
    out_dir.mkdir(parents=True, exist_ok=True)
    report_dir.mkdir(parents=True, exist_ok=True)
    if pairs:
        with (out_dir / "baseline_vs_pilot.csv").open("w", newline="", encoding="utf-8-sig") as fh:
            w = csv.DictWriter(fh, fieldnames=list(pairs[0]))
            w.writeheader()
            w.writerows(pairs)
    md = to_markdown(pairs, summary, practice, problems, rows)
    if mo_phong:
        title, rest = md.split("\n", 1)
        md = f"{title} (MÔ PHỎNG)\n\n{MO_PHONG_BANNER}\n{rest}"
    (report_dir / "results.md").write_text(md, encoding="utf-8")
    (report_dir / "results.html").write_text(to_html(md, pairs, mo_phong), encoding="utf-8")
    return {"pairs": len(pairs), "sessions": len(rows), "problems": problems, "checks": summary["checks"]}
