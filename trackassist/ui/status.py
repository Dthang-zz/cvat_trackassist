"""Đọc trạng thái từng clip từ các file trong ``runs/``, ``exports/`` và ``logs/``.

Không giữ trạng thái riêng: giao diện luôn phản ánh đúng file trên đĩa, nên chạy
lệnh ở terminal hay bấm nút trên web đều cho cùng một bảng.
"""

from __future__ import annotations

import csv
import json
import os
from pathlib import Path

from ..cli import EXPORT_NAME, _p, clip_dir
from ..eval.timesheet import CONDITIONS, read_timesheet
from .plan import allowed_conditions
from .timer import CLIP_RE

STEPS = [
    ("prepare", "Chuẩn bị", "gt.json"),
    ("track", "Track", "raw.json"),
    ("refine", "Dọn dẹp", "pre.json"),
    ("qc", "QC", "review.csv"),
]
MEASURED_PREFIX = ("C", "K")
OPENABLE = ["timeline.html", "viz_pre.mp4", "viz_raw.mp4", "viz_cleaned.mp4", "review.csv"]

_cache: dict[Path, tuple[float, object]] = {}


def _mtime(p: Path) -> float | None:
    try:
        return p.stat().st_mtime
    except OSError:
        return None


def _cached(path: Path, loader):
    m = _mtime(path)
    if m is None:
        return None
    hit = _cache.get(path)
    if hit and hit[0] == m:
        return hit[1]
    try:
        value = loader(path)
    except (OSError, ValueError, KeyError):
        value = None
    _cache[path] = (m, value)
    return value


def _json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _review(path: Path) -> dict:
    rows = list(csv.DictReader(path.open(encoding="utf-8-sig")))
    return {"total": len(rows), "cao": sum(r.get("severity") == "cao" for r in rows)}


def _read_csv(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as fh:
        return [{k: (v or "").strip() for k, v in r.items()} for r in csv.DictReader(fh) if (r.get("clip_id") or "").strip()]


def _step_detail(step: str, out: Path, n_images: int) -> str:
    if step == "prepare":
        gt = _cached(out / "gt.json", _json)
        return f"{n_images} ảnh, {len(gt['tracks'])} track GT" if gt else f"{n_images} ảnh, chưa có GT"
    if step == "track":
        raw = _cached(out / "raw.json", _json)
        run = _cached(out / "run_track.json", _json) or {}
        n = len(raw["tracks"]) if raw else "?"
        sec = run.get("seconds")
        return f"{n} track thô" + (f", {sec:.0f} s" if isinstance(sec, (int, float)) else "")
    if step == "refine":
        log = _cached(out / "refine_log.json", _json) or {}
        nt, nk = log.get("n_tracks", {}), log.get("n_keyframes", {})
        if nt:
            return f"{nt.get('pre')} track, keyframe {nk.get('cleaned')} → {nk.get('pre')}"
        return ""
    if step == "qc":
        rv = _cached(out / "review.csv", _review)
        return f"{rv['total']} chỗ cần xem, {rv['cao']} mức Cao" if rv else ""
    return ""


def clip_status(cfg: dict, cid: str, meta: dict | None, plan: list[dict], exports: list[dict], sessions: list[dict]) -> dict:
    out = clip_dir(cfg, cid)
    img_dir = out / "images"
    n_images = sum(1 for _ in img_dir.glob("*.jpg")) if img_dir.is_dir() else 0
    steps, prev, upstream_stale = [], None, False
    for key, label, fname in STEPS:
        m = _mtime(out / fname)
        if key == "prepare":
            # Dữ liệu tự thêm (U..) không có GT: lấy giờ của thư mục ảnh (sửa source.json không làm các bước sau thành cũ).
            if m is None and (out / "source.json").is_file():
                m = _mtime(img_dir)
            if n_images == 0:
                m = None
        if m is None:
            state = "missing"
        elif upstream_stale or (prev is not None and m + 1 < prev):
            state = "stale"  # bước trước đã chạy lại sau bước này, hoặc đầu vào của nó đã cũ
            upstream_stale = True
        else:
            state = "done"
        steps.append({"key": key, "label": label, "state": state, "detail": _step_detail(key, out, n_images) if m else ""})
        prev = m
    source = _cached(out / "source.json", _json)
    tasks = _cached(out / "cvat_tasks.json", _json) or {}
    return {
        "clip_id": cid,
        "meta": meta,
        "source": source,
        "user": cid.startswith("U"),
        "conds": allowed_conditions(cid),
        "cvat": [
            {"name": k, "url": v.get("url"), "condition": v.get("condition")}
            for k, v in sorted(tasks.items())
        ],
        "steps": steps,
        "files": [f for f in OPENABLE if (out / f).is_file()],
        "plan": [{"dieu_kien": c} for c in dict.fromkeys(p["dieu_kien"] for p in plan if p["clip_id"] == cid)],
        "exports": [e for e in exports if e["clip_id"] == cid],
        "sessions": [s for s in sessions if s["clip_id"] == cid],
    }


def overview(cfg: dict) -> dict:
    clips_rows = _read_csv(_p(cfg, "clips_csv"))
    plan = _read_csv(_p(cfg, "phan_cong")) if "phan_cong" in cfg["paths"] else []
    meta = {r["clip_id"]: r for r in clips_rows}
    ids = [r["clip_id"] for r in clips_rows]
    runs = _p(cfg, "runs")
    if runs.is_dir():
        # Thư mục khác trong runs/ (U.., T.., S..) cũng hiện; clip đo C/K chỉ hiện khi có trong danh sách clip
        # của cấu hình đang dùng, để cấu hình luyện tập không đụng được tới clip đo.
        ids += sorted(
            d.name
            for d in runs.iterdir()
            if d.is_dir() and CLIP_RE.match(d.name) and d.name not in meta and not (meta and d.name[:1] in MEASURED_PREFIX)
        )

    exports = []
    exp_dir = _p(cfg, "exports")
    if exp_dir.is_dir():
        for p in sorted(exp_dir.glob("*.zip")):
            m = EXPORT_NAME.match(p.stem)
            if m:
                exports.append({"clip_id": m["clip"], "dieu_kien": m["cond"], "file": p.name})

    sessions, problems = [], []
    ts = _p(cfg, "timesheet")
    if ts.is_file():
        found, problems = read_timesheet(ts)
        sessions = [{"clip_id": s.clip_id, "dieu_kien": s.dieu_kien, "minutes": s.minutes, "xong": s.xong} for s in found]

    data_root = os.environ.get("DATA_ROOT") or ""
    labels = Path(data_root) / "labels" / "box_track_20" / cfg["data"]["split"] if data_root else None
    return {
        "clips": [clip_status(cfg, cid, meta.get(cid), plan, exports, sessions) for cid in ids],
        # Bảng phân công = danh sách phiên (clip + điều kiện); cột người của file cũ bị bỏ qua.
        "plan": [{"clip_id": k[0], "dieu_kien": k[1]} for k in dict.fromkeys((p["clip_id"], p["dieu_kien"]) for p in plan)],
        "conditions": sorted(CONDITIONS),
        "timesheet_problems": problems,
        "data_root": {"path": data_root, "ok": bool(labels and labels.is_dir())},
        "cvat_host": os.environ.get("CVAT_HOST", "http://localhost:8080"),
        "has_clips_csv": bool(clips_rows),
    }
