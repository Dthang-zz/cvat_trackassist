"""Sinh dữ liệu MÔ PHỎNG cho các phiên gán tay (baseline) và sửa nháp (pilot).

KHÔNG PHẢI SỐ ĐO. Dùng để chạy thử trọn quy trình ``eval → report`` khi chưa có
phiên thật. Mọi đầu ra nằm trong thư mục riêng của ``configs/mo_phong.yaml`` và
báo cáo có dòng "DỮ LIỆU MÔ PHỎNG". Clip đo (C, K) bị chặn.

Người gán ảo:
- **baseline**: vẽ lại từng track GT (bỏ box thấp hơn ``data.min_box_height``),
  đặt keyframe theo luật guideline (IoU nội suy ≥ 0,7) cộng thêm một phần dư,
  box keyframe lệch ngẫu nhiên ``box_noise``; track GT ngắn có thể bị sót.
- **pilot**: mở bản nháp ``pre.json``, giữ keyframe nháp ở những frame nháp
  khớp GT (IoU ≥ 0,7; lệch nhẹ 0,5–0,7 thì có xác suất bỏ qua), vẽ lại đoạn
  lệch/thiếu theo GT, gộp các mảnh nháp của cùng một vật, xoá track giả,
  đổi nhãn theo GT, vẽ mới track nháp bỏ sót.

Thời gian mỗi phiên = mô hình tuyến tính theo số thao tác (tham số ``mo_phong.time``)
nhân nhiễu lognormal. Thao tác được đếm lại từ file export bằng chính hàm của ``eval``.
"""

from __future__ import annotations

import csv
import math
import random
import zipfile
from collections import defaultdict
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

from .eval.edits import count_baseline, count_pilot, link_tracks
from .io.cvat_xml import read_cvat_xml, to_xml
from .refine.sparsify import sparsify_dense
from .schema import LABELS, Box, Clip, Track, dense_boxes, iou, segments

NOTE = "MÔ PHỎNG — không phải số đo"


def _visible(track: Track, n: int, min_h: float) -> dict[int, Box]:
    return {f: b for f, b in dense_boxes(track, n).items() if b.y2 - b.y1 >= min_h}


def _jitter(b: Box, rng: random.Random, s: float) -> Box:
    w, h = b.x2 - b.x1, b.y2 - b.y1
    x1, x2 = b.x1 + rng.gauss(0, s * w), b.x2 + rng.gauss(0, s * w)
    y1, y2 = b.y1 + rng.gauss(0, s * h), b.y2 + rng.gauss(0, s * h)
    if x2 - x1 < 1 or y2 - y1 < 1:
        x1, y1, x2, y2 = b.x1, b.y1, b.x2, b.y2
    return replace(b, x1=x1, y1=y1, x2=x2, y2=y2, keyframe=True, outside=False, score=None)


def _human_keys(dense: dict[int, Box], P: dict, rng: random.Random) -> set[int]:
    keys = set(sparsify_dense(dense, P["keyframe_iou"]))
    rest = sorted(set(dense) - keys)
    extra = min(len(rest), round(P["extra_keyframe_ratio"] * len(keys)))
    return keys | set(rng.sample(rest, extra))


def _build(tid: int, label: str, kf: dict[int, Box], visible: set[int], n: int) -> Track:
    """Track kiểu CVAT: keyframe + box ``outside`` đóng mỗi đoạn nhìn thấy."""
    boxes = [replace(b, f=f, keyframe=True, outside=False, score=None) for f, b in kf.items()]
    for s, e in segments(visible):
        if e + 1 < n:
            boxes.append(replace(kf[e], f=e + 1, keyframe=True, outside=True, score=None))
    return Track(tid, label, sorted(boxes, key=lambda b: b.f))


def _draw_new(g: Track, dense: dict[int, Box], P: dict, rng: random.Random, tid: int, n: int) -> Track | None:
    if len(dense) < P["short_track_len"] and rng.random() < P["miss_short_track"]:
        return None
    kf = {f: _jitter(dense[f], rng, P["box_noise"]) for f in _human_keys(dense, P, rng)}
    return _build(tid, g.label, kf, set(dense), n)


def sim_baseline(gt: Clip, P: dict, rng: random.Random, min_h: float) -> Clip:
    n, tracks = gt.frames, []
    for g in gt.tracks:
        dense = _visible(g, n, min_h)
        if g.label not in LABELS or not dense:
            continue
        t = _draw_new(g, dense, P, rng, len(tracks) + 1, n)
        if t:
            tracks.append(t)
    return Clip(gt.clip_id, gt.width, gt.height, n, tracks)


def sim_pilot(pre: Clip, gt: Clip, P: dict, rng: random.Random, min_h: float, fix_iou: float = 0.7) -> Clip:
    n = gt.frames
    best: dict[int, tuple[int, int]] = {}  # track nháp → (GT, số frame khớp)
    for (g, p), h in link_tracks(gt, pre).items():
        if h > best.get(p, (None, -1))[1]:
            best[p] = (g, h)
    groups: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for p, (g, h) in best.items():
        groups[g].append((h, p))
    pre_by = {t.id: t for t in pre.tracks}

    tracks: list[Track] = []
    for g in gt.tracks:
        dg = _visible(g, n, min_h)
        if g.label not in LABELS or not dg:
            continue
        ps = [pre_by[p] for _, p in sorted(groups.get(g.id, []), reverse=True)]
        if not ps:  # nháp bỏ sót vật này: vẽ mới
            t = _draw_new(g, dg, P, rng, len(tracks) + 1, n)
            if t:
                tracks.append(t)
            continue
        dp: dict[int, Box] = {}
        kp: dict[int, Box] = {}
        for t in reversed(ps):  # mảnh chính ghi sau cùng nên được ưu tiên
            dp.update(dense_boxes(t, n))
            kp.update({b.f: b for b in t.boxes if b.keyframe and not b.outside})
        score = {f: (iou(dp[f].xyxy, b.xyxy) if f in dp else 0.0) for f, b in dg.items()}
        good = {f for f, v in score.items() if v >= fix_iou}
        # Người sửa quyết định theo cả đoạn, không theo từng frame: đoạn chỉ lệch nhẹ (mọi frame
        # IoU ≥ 0,5) có xác suất được bỏ qua; khe tốt ≤ merge_gap frame giữa hai đoạn lệch bị vẽ lại luôn.
        for s, e in segments(f for f in dg if f not in good):
            if all(score[f] >= 0.5 for f in range(s, e + 1)) and rng.random() < P["pilot_keep_slight"]:
                good.update(range(s, e + 1))
        bad_runs = segments(f for f in dg if f not in good)
        for (s1, e1), (s2, e2) in zip(bad_runs, bad_runs[1:]):
            if s2 - e1 - 1 <= P.get("merge_gap", 2) and all(f in dg for f in range(e1 + 1, s2)):
                good.difference_update(range(e1 + 1, s2))
        kf = {f: kp[f] for f in good if f in kp}  # keyframe nháp giữ nguyên
        for s, e in segments(f for f in dg if f not in good):  # đoạn lệch/thiếu: vẽ lại
            sub = {f: dg[f] for f in range(s, e + 1)}
            for f in sparsify_dense(sub, P["keyframe_iou"]):
                kf[f] = _jitter(dg[f], rng, P["box_noise"])
        for s, e in segments(good) + segments(dg):  # hai đầu mỗi đoạn phải là keyframe
            for f in (s, e):
                if f not in kf:
                    kf[f] = dp[f] if f in good else _jitter(dg[f], rng, P["box_noise"])
        tracks.append(_build(len(tracks) + 1, g.label, kf, set(dg), n))
    return Clip(gt.clip_id, gt.width, gt.height, n, tracks)


def sim_minutes(cond: str, ed: dict, frames: int, T: dict, rng: random.Random) -> float:
    sec = T["setup"] + T["review_per_frame"] * frames
    if cond == "pilot":
        sec += (
            T["pilot_read_qc"]
            + T["keyframe"] * (ed["kf_added"] + ed["kf_changed"])
            + T["new_track"] * ed["tracks_added"]
            + T["delete_track"] * ed["tracks_deleted"]
            + T["merge_split"] * (ed["id_merges"] + ed["id_splits"])
            + T["label_change"] * ed["label_changes"]
        )
    else:
        sec += T["new_track"] * ed["tracks_created"] + T["keyframe"] * ed["keyframes"]
    return sec * math.exp(rng.gauss(0, T["noise_sigma"])) / 60


def write_export(clip: Clip, path: Path, task_name: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("annotations.xml", to_xml(clip, task_name, source="manual"))
    return path


def check_safe(cfg: dict, clip_ids: list[str], exports: Path, timesheet: Path, real_exports: Path, real_timesheet: Path) -> None:
    P = cfg.get("mo_phong") or {}
    if not P.get("enabled"):
        raise SystemExit("Cần cấu hình có mo_phong.enabled: true (configs/mo_phong.yaml).")
    if exports.resolve() == real_exports.resolve() or timesheet.resolve() == real_timesheet.resolve():
        raise SystemExit("Từ chối: thư mục export/timesheet mô phỏng trùng với nơi lưu số đo thật.")
    from .config import is_measured_clip

    bad = [c for c in clip_ids if c[:1] not in P["clip_prefix"] or c == "C00" or is_measured_clip(c)]
    if bad:
        raise SystemExit(f"Từ chối mô phỏng clip đo/hiệu chuẩn: {', '.join(bad)}")


def run(cfg: dict, sessions: list[tuple[str, str]], runs_dir: Path, exports: Path, timesheet: Path) -> list[dict]:
    from .schema import load_clip

    P, T = cfg["mo_phong"], cfg["mo_phong"]["time"]
    min_h = cfg["data"]["min_box_height"]
    clock = datetime(2000, 1, 1, 8, 0)  # ngày giả, để không lẫn với giờ thật
    order = {"baseline": 0, "doi_chung": 1, "pilot": 2}
    out = []
    for cid, cond in sorted(sessions, key=lambda s: (order.get(s[1], 9), s[0])):
        if cond not in ("baseline", "pilot", "doi_chung"):
            continue
        rng = random.Random(f"{P['seed']}-{cid}-{cond}")
        gt = load_clip(runs_dir / cid / "gt.json")
        if cond == "pilot":
            pre = load_clip(runs_dir / cid / "pre.json")
            final = sim_pilot(pre, gt, P, rng, min_h, cfg["refine"]["sparsify"]["iou_thr"])
        else:
            final = sim_baseline(gt, P, rng, min_h)
        path = write_export(final, exports / f"{cid}_{cond}.zip", f"N1-02A_{cid}_{cond}_MO_PHONG")
        back = read_cvat_xml(path, cid)  # đếm thao tác trên đúng file eval sẽ đọc
        ed = count_pilot(pre, back, cfg["eval"]["same_keyframe_iou"]) if cond == "pilot" else count_baseline(back)
        minutes = sim_minutes(cond, ed, gt.frames, T, rng)
        done = minutes <= T["max_minutes"]
        minutes = min(minutes, T["max_minutes"])
        start = clock
        end = start + timedelta(minutes=minutes)
        clock = end + timedelta(minutes=10)
        out.append({
            "clip_id": cid,
            "dieu_kien": cond,
            "bat_dau": start.strftime("%Y-%m-%d %H:%M:%S"),
            "ket_thuc": end.strftime("%Y-%m-%d %H:%M:%S"),
            "phut_nghi": "0",
            "xong": "1" if done else "0",
            "ghi_chu": f"{NOTE}; seed={P['seed']}",
            "_edits": ed,
            "_minutes": round(minutes, 1),
            "_export": path,
        })
    timesheet.parent.mkdir(parents=True, exist_ok=True)
    with timesheet.open("w", newline="", encoding="utf-8-sig") as fh:
        cols = ["clip_id", "dieu_kien", "bat_dau", "ket_thuc", "phut_nghi", "xong", "ghi_chu"]
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        w.writerows(out)
    return out
