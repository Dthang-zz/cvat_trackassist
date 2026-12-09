"""Dữ liệu cho tab Kết quả và cho việc đồng bộ CVAT → tool.

- ``list_tasks``: mọi task CVAT đã đẩy (đọc ``runs/<clip>/cvat_tasks.json``).
- ``cvat_changes``: so ``updated_date`` của job trên CVAT với lần kéo về gần nhất.
- ``results``: mỗi phiên một dòng (thời gian, công sửa, chất lượng nếu có GT, so với
  bản nháp và với phiên gán tay cùng clip), cùng các tiêu chí của báo cáo.

Chỉ đọc file trên đĩa và hỏi CVAT; không giữ trạng thái riêng.
"""

from __future__ import annotations

import csv
import json
import math
from datetime import datetime, timezone
from pathlib import Path

from ..cli import _p, clip_dir, export_path, report_dir
from ..config import is_measured_clip
from ..eval.timesheet import read_timesheet
from ..report.build import is_measured
from .timer import CLIP_RE

QUALITY = ("mota", "idf1", "num_switches", "num_false_positives", "num_misses", "label_acc", "motp")
EDITS = (
    "edits_kf_added",
    "edits_kf_changed",
    "edits_kf_removed",
    "edits_tracks_added",
    "edits_tracks_deleted",
    "edits_id_merges",
    "edits_id_splits",
    "edits_label_changes",
    "edits_tracks_created",
    "edits_keyframes",
)
# Đợi job đứng yên chừng này giây rồi mới tự kéo về, để không lấy bản đang sửa dở.
IDLE_SECONDS = 60

_draft_cache: dict[Path, tuple[tuple, dict | None]] = {}


def _f(v):
    try:
        x = None if v in (None, "") else float(v)
    except (TypeError, ValueError):
        return None
    return None if x is None or math.isnan(x) else x


def _with_iou(q: dict | None) -> dict | None:
    """Thêm ``iou_mean``: IoU trung bình của các cặp box đã khớp GT. motmetrics lưu MOTP = trung bình (1 − IoU)."""
    if q is not None:
        q["iou_mean"] = round(1 - q["motp"], 4) if q.get("motp") is not None else None
    return q


def parse_ts(text: str | None) -> datetime | None:
    """ISO từ CVAT (``…Z``) hoặc từ cvat-sdk (``…+00:00``) → datetime có múi giờ."""
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.astimezone()


def _read_csv(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as fh:
        return [r for r in csv.DictReader(fh) if (r.get("clip_id") or "").strip()]


# ------------------------------------------------------------------ task CVAT


def list_tasks(cfg: dict) -> list[dict]:
    runs = _p(cfg, "runs")
    out = []
    if not runs.is_dir():
        return out
    # Như tab Clip: clip đo C/K chỉ tính khi có trong danh sách clip của cấu hình đang dùng.
    listed = {r["clip_id"].strip() for r in _read_csv(_p(cfg, "clips_csv"))} if "clips_csv" in cfg["paths"] else set()
    for path in sorted(runs.glob("*/cvat_tasks.json")):
        clip = path.parent.name
        if not CLIP_RE.match(clip) or (listed and clip[:1] in ("C", "K") and clip not in listed):
            continue
        try:
            tasks = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for name, t in sorted(tasks.items()):
            if not t.get("condition"):
                continue
            out.append({"clip_id": clip, "name": name, **t})
    return out


def _key(clip: str, cond: str) -> str:
    return f"{clip}|{cond}"


def _timer_key(timer_state: dict | None) -> str | None:
    if timer_state and timer_state.get("active"):
        return _key(timer_state["clip_id"], timer_state["dieu_kien"])
    return None


def cvat_changes(cfg: dict, updates: dict[int, str], timer_state: dict | None = None, now: datetime | None = None) -> list[dict]:
    """Trạng thái đồng bộ của từng task.

    ``state``: ``moi_nhat`` (đã kéo bản mới nhất), ``co_thay_doi`` (đã kéo nhưng CVAT vừa lưu thêm),
    ``chua_keo`` (đã có người lưu trên CVAT, chưa kéo lần nào), ``chua_sua`` (chưa ai lưu kể từ khi đẩy),
    ``khong_thay`` (task không còn trên CVAT).
    """
    now = now or datetime.now(timezone.utc)
    active = _timer_key(timer_state)
    out = []
    for t in list_tasks(cfg):
        tid = t.get("task_id")
        cvat_upd = parse_ts(updates.get(int(tid))) if tid is not None else None
        pulled, pushed = parse_ts(t.get("pulled_updated")), parse_ts(t.get("pushed_updated"))
        if cvat_upd is None:
            state = "khong_thay"
        elif pulled is not None:
            state = "co_thay_doi" if cvat_upd > pulled else "moi_nhat"
        elif pushed is not None and cvat_upd <= pushed:
            state = "chua_sua"
        else:
            state = "chua_keo"
        key = _key(t["clip_id"], t["condition"])
        out.append(
            {
                "key": key,
                "clip_id": t["clip_id"],
                "name": t["name"],
                "condition": t["condition"],
                "url": t.get("url"),
                "state": state,
                "cvat_updated": cvat_upd.isoformat() if cvat_upd else None,
                "pulled_at": t.get("pulled_at"),
                "idle_seconds": round((now - cvat_upd).total_seconds()) if cvat_upd else None,
                "dang_bam_gio": key == active,
                # Tự kéo về khi: có thay đổi chưa kéo, đã đứng yên đủ lâu và không phải phiên đang bấm giờ.
                "auto_ok": state in ("co_thay_doi", "chua_keo")
                and cvat_upd is not None
                and (now - cvat_upd).total_seconds() >= IDLE_SECONDS
                and key != active,
            }
        )
    return out


# ------------------------------------------------------------------ kết quả


def _timesheet(cfg: dict) -> tuple[dict, list[str]]:
    ts = _p(cfg, "timesheet")
    if not ts.is_file():
        return {}, []
    sessions, problems = read_timesheet(ts)
    return {_key(s.clip_id, s.dieu_kien): s for s in sessions}, problems


def _plan(cfg: dict) -> list[dict]:
    return _read_csv(_p(cfg, "phan_cong")) if "phan_cong" in cfg["paths"] else []


def gt_viz_allowed(cfg: dict, clip: str, plan: list[dict] | None = None, times: dict | None = None) -> bool:
    """Được xem GT của clip chưa: clip tune/khói/luyện tập luôn được; clip khác khi mọi phiên đã ghi xong."""
    if not (clip_dir(cfg, clip) / "gt.json").is_file():
        return False
    if not is_measured_clip(clip, cfg):
        return True
    plan = _plan(cfg) if plan is None else plan
    times = _timesheet(cfg)[0] if times is None else times
    mine = [p for p in plan if p["clip_id"].strip() == clip]
    if not mine:
        return False
    for p in mine:
        s = times.get(_key(clip, p["dieu_kien"].strip()))
        if not (s and s.xong):
            return False
    return True


def draft_metrics(cfg: dict, clip: str) -> dict | None:
    """Điểm của bản nháp ``pre.json`` so với GT (để so với bản người đã sửa). Có cache theo giờ sửa file."""
    out = clip_dir(cfg, clip)
    files = [out / "gt.json", out / "pre.json", out / "ignore.json"]
    if not (files[0].is_file() and files[1].is_file()):
        return None
    stamp = tuple(f.stat().st_mtime if f.is_file() else 0 for f in files)
    hit = _draft_cache.get(out)
    if hit and hit[0] == stamp:
        return hit[1]
    from ..eval.mot_metrics import evaluate
    from ..io.bdd import load_ignore
    from ..schema import load_clip

    try:
        met = evaluate(
            load_clip(files[0]), load_clip(files[1]), load_ignore(files[2]), cfg["eval"]["iou_thr"], cfg["data"]["min_box_height"]
        )
        value = _with_iou({k: _f(round(float(met[k]), 4)) for k in QUALITY if k in met})
    except (OSError, ValueError, KeyError):
        value = None
    _draft_cache[out] = (stamp, value)
    return value


def _row(cfg: dict, r: dict | None, task: dict | None, sess, key: str, active: str | None, gt_ok: dict) -> dict:
    clip, cond = key.split("|")
    r = r or {}
    exp = Path(task["export"]) if task and task.get("export") else export_path(cfg, clip, cond)
    evaluated = parse_ts(r.get("danh_gia_luc")) if r else None
    exp_m = datetime.fromtimestamp(exp.stat().st_mtime).astimezone() if exp.is_file() else None
    viz_name = f"viz_{exp.stem}.mp4"
    has_eval = bool(r)
    has_gt = has_eval and str(r.get("co_gt", "1")) != "0" and _f(r.get("mota")) is not None
    row = {
        "key": key,
        "clip_id": clip,
        "dieu_kien": cond,
        "co_danh_gia": has_eval,
        # Phiên mới chỉ có trong bảng phân công: chưa đẩy task, chưa bấm giờ, chưa có bản kéo về.
        "chua_lam": not has_eval and task is None and sess is None,
        "co_gt": has_gt,
        "minutes": sess.minutes if sess else None,
        "xong": sess.xong if sess else None,
        "edits_total": _f(r.get("edits_total")),
        "edits": {k[6:]: _f(r.get(k)) for k in EDITS if _f(r.get(k)) is not None},
        "kf_kept_ratio": _f(r.get("kf_kept_ratio")),
        "quality": _with_iou({k: _f(r.get(k)) for k in QUALITY}) if has_gt else None,
        "danh_gia_luc": r.get("danh_gia_luc") or None,
        "export": exp.name if exp.is_file() else None,
        # File kéo về mới hơn lần chấm (vd kéo bằng terminal mà chưa chạy eval): cần chấm lại.
        "can_cham_lai": bool(exp_m and (evaluated is None or exp_m > evaluated)),
        "task": {"name": task["name"], "url": task.get("url")} if task else None,
        "dang_bam_gio": key == active,
        "gt_viz": gt_ok.get(clip, False),
        "viz_export": viz_name if (clip_dir(cfg, clip) / viz_name).is_file() else None,
        "viz_gt": "viz_gt.mp4" if (clip_dir(cfg, clip) / "viz_gt.mp4").is_file() else None,
    }
    # Không lộ điểm so với GT khi phiên đo còn đang làm (đang bấm giờ hoặc chưa có dòng timesheet).
    row["an_chat_luong"] = bool(has_gt and cond != "nhap" and (key == active or sess is None))
    if row["an_chat_luong"]:
        row["quality"] = None
    if cond in ("pilot", "nhap") and has_gt and not row["an_chat_luong"]:
        row["draft"] = draft_metrics(cfg, clip)
    return row


def results(cfg: dict, targets: dict, timer_state: dict | None = None) -> dict:
    from ..report.build import paired_table, summarize

    res_dir = _p(cfg, "results")
    main = {_key(r["clip_id"], r["dieu_kien"]): r for r in _read_csv(res_dir / "sessions.csv")}
    nhap = {_key(r["clip_id"], r["dieu_kien"]): r for r in _read_csv(res_dir / "nhap_sessions.csv")}
    tasks = {_key(t["clip_id"], t["condition"]): t for t in list_tasks(cfg)}
    times, problems = _timesheet(cfg)
    plan = _plan(cfg)
    active = _timer_key(timer_state)

    planned = {_key(r["clip_id"].strip(), r["dieu_kien"].strip()) for r in plan}
    keys_main = set(main) | set(times) | planned | {k for k, t in tasks.items() if t["condition"] != "nhap"}
    keys_nhap = set(nhap) | {k for k, t in tasks.items() if t["condition"] == "nhap"}
    clips = {k.split("|")[0] for k in keys_main | keys_nhap}
    gt_ok = {c: gt_viz_allowed(cfg, c, plan, times) for c in clips}

    order = {"hieu_chuan": 0, "baseline": 1, "pilot": 2, "doi_chung": 3, "nhap": 4}
    sort = lambda k: (k.split("|")[0], order.get(k.split("|")[1], 9))  # noqa: E731
    rows = [_row(cfg, main.get(k), tasks.get(k), times.get(k), k, active, gt_ok) for k in sorted(keys_main, key=sort)]
    nrows = [_row(cfg, nhap.get(k), tasks.get(k), None, k, active, gt_ok) for k in sorted(keys_nhap, key=sort)]

    # So phiên sửa nháp với phiên gán tay cùng clip (giống bảng cặp của báo cáo).
    by_clip: dict[str, dict] = {}
    for r in rows:
        by_clip.setdefault(r["clip_id"], {})[r["dieu_kien"]] = r
    for r in rows:
        b = by_clip[r["clip_id"]].get("baseline")
        if r["dieu_kien"] != "pilot" or not b:
            continue
        cmp = {}
        for k, cur, base in (("minutes", r["minutes"], b["minutes"]), ("edits_total", r["edits_total"], b["edits_total"])):
            if cur is not None and base:
                cmp[f"{k}_pct"] = round((cur - base) / base, 4)
        if r["quality"] and b["quality"]:
            for k in ("mota", "idf1", "num_switches", "iou_mean"):
                if r["quality"][k] is not None and b["quality"][k] is not None:
                    cmp[f"{k}_delta"] = round(r["quality"][k] - b["quality"][k], 4)
        r["vs_baseline"] = cmp or None

    # Tiêu chí của báo cáo: dùng đúng hàm của `trackassist report`, chỉ tính phiên đã ghi xong.
    rep_rows = []
    for k, r in main.items():
        s = times.get(k)
        if s is not None and k != active and is_measured(r["clip_id"]):
            rep_rows.append({**r, "minutes": s.minutes, "xong": s.xong})
    pairs = paired_table(rep_rows)
    summary = summarize(pairs, targets) if pairs else {"checks": []}
    return {
        "rows": rows,
        "nhap": nrows,
        "pairs": len(pairs),
        "checks": [{"name": n, "ok": bool(ok)} for n, ok in summary["checks"]],
        "targets": targets,
        "timesheet_problems": problems,
        "report_html": (report_dir(cfg) / "results.html").is_file(),
    }
