"""Danh sách chỗ nghi ngờ cho người sửa bản nháp (review.csv).

Chuyển từ luật cảnh báo của Day05 (box nhảy, chồng track, khuất dài, đổi lớp)
và thêm các luật riêng cho bản nháp máy tạo (chỗ đã nối ID, chỗ đã lấp khoảng,
điểm thấp, track ngắn, track xuất hiện/biến mất giữa ảnh, luật rider).
"""

from __future__ import annotations

import csv
from dataclasses import asdict, dataclass
from pathlib import Path

from ..schema import Clip, dense_boxes, iou, segments

SEVERITY_ORDER = {"cao": 0, "vua": 1, "thap": 2}


@dataclass
class Issue:
    clip_id: str
    track_id: int
    label: str
    frame_start: int
    frame_end: int
    rule: str
    severity: str
    message: str


def _near_border(b, width: int, height: int, margin: float) -> bool:
    return b.x1 <= margin or b.y1 <= margin or b.x2 >= width - margin or b.y2 >= height - margin


def check_clip(clip: Clip, cfg: dict | None = None) -> list[Issue]:
    cfg = cfg or {}
    jump_ratio = cfg.get("jump_ratio", 0.5)
    size_ratio = cfg.get("size_ratio", 1.8)
    overlap_iou = cfg.get("overlap_iou", 0.7)
    overlap_frames = cfg.get("overlap_min_frames", 3)
    purity_min = cfg.get("label_purity_min", 0.8)
    score_min = cfg.get("score_min", 0.4)
    short_len = cfg.get("short_len", 8)
    border = cfg.get("border_margin", 20)
    fill_report_min = cfg.get("fill_report_min", 2)

    n = clip.frames
    issues: list[Issue] = []
    dense = {t.id: dense_boxes(t, n) for t in clip.tracks}

    def add(t, a, b, rule, sev, msg):
        issues.append(Issue(clip.clip_id, t.id, t.label, int(a), int(b), rule, sev, msg))

    for t in clip.tracks:
        d = dense[t.id]
        if not d:
            continue
        frames = sorted(d)
        # 1. Box nhảy: tâm dời xa hoặc diện tích đổi mạnh giữa hai frame liền nhau.
        for f0, f1 in zip(frames, frames[1:]):
            if f1 != f0 + 1:
                continue
            a, b = d[f0], d[f1]
            ca = ((a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2)
            cb = ((b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2)
            scale = max((a.w * a.h) ** 0.5, 1.0)
            move = ((ca[0] - cb[0]) ** 2 + (ca[1] - cb[1]) ** 2) ** 0.5 / scale
            area = max(a.w * a.h, 1.0), max(b.w * b.h, 1.0)
            ratio = max(area) / min(area)
            if move > jump_ratio or ratio > size_ratio:
                add(t, f0, f1, "box_nhay", "cao", f"box dời {move:.2f}× cỡ box, diện tích đổi {ratio:.1f}×: kiểm đổi ID hoặc box lệch")
        # 2. Chỗ máy đã nối ID qua khoảng vắng.
        for a_end, b_start in t.meta.get("stitched", []):
            add(t, a_end, b_start, "noi_id", "cao", f"máy nối ID qua {b_start - a_end - 1} frame vắng: xác nhận cùng vật")
        # 3. Khoảng vắng còn lại (outside) giữa hai đoạn.
        segs = segments(frames)
        for (s0, e0), (s1, e1) in zip(segs, segs[1:]):
            add(t, e0 + 1, s1 - 1, "khuat_dai", "vua", f"track vắng {s1 - e0 - 1} frame rồi xuất hiện lại: kiểm cờ outside và ID")
        # 4. Khoảng ngắn máy tự lấp bằng nội suy.
        for a, b in t.meta.get("filled_gaps", []):
            if b - a + 1 < fill_report_min:
                continue  # lấp 1 frame là chuyện thường, không cần người xem
            add(t, a, b, "lap_khoang", "thap", "máy nội suy qua chỗ detector bỏ sót: kiểm box và cờ occluded")
        # 5. Lớp không chắc.
        purity = t.meta.get("label_purity")
        if purity is not None and purity < purity_min:
            votes = ", ".join(f"{k} {v:.1f}" for k, v in sorted(t.meta.get("label_votes", {}).items(), key=lambda kv: -kv[1]))
            add(t, frames[0], frames[-1], "doi_lop", "vua", f"lớp không chắc ({purity:.0%}; phiếu: {votes})")
        # 6. Điểm thấp, track ngắn.
        if t.score is not None and t.score < score_min:
            add(t, frames[0], frames[-1], "diem_thap", "vua", f"độ tin cậy trung bình {t.score:.2f}: có thể là track giả")
        if len(frames) < short_len:
            add(t, frames[0], frames[-1], "track_ngan", "thap", f"track chỉ có {len(frames)} frame")
        # 7. Xuất hiện / biến mất giữa ảnh (không ở mép, không ở đầu/cuối clip).
        first, last = d[frames[0]], d[frames[-1]]
        if frames[0] > 0 and not _near_border(first, clip.width, clip.height, border):
            add(t, frames[0], frames[0], "bat_dau_giua_anh", "thap", "track bắt đầu giữa ảnh: kiểm có phải mảnh của track khác")
        if frames[-1] < n - 1 and not _near_border(last, clip.width, clip.height, border):
            add(t, frames[-1], frames[-1], "ket_thuc_giua_anh", "thap", "track dừng giữa ảnh: kiểm bị che hay bị mất")
        # 8. Luật rider.
        if "rider_rule" in t.meta:
            add(t, frames[0], frames[-1], "rider", "thap", f"đổi pedestrian → rider ({t.meta['rider_rule']}): xác nhận")

    # 9. Hai track chồng nhau (trùng track hoặc một box bao hai vật).
    ids = sorted(dense)
    for i, a in enumerate(ids):
        for b in ids[i + 1 :]:
            common = sorted(dense[a].keys() & dense[b].keys())
            hits = [f for f in common if iou(dense[a][f].xyxy, dense[b][f].xyxy) > overlap_iou]
            if len(hits) >= overlap_frames:
                ta = next(t for t in clip.tracks if t.id == a)
                add(ta, hits[0], hits[-1], "chong_track", "cao", f"track {a} và {b} chồng nhau (IoU > {overlap_iou}) ở {len(hits)} frame: nghi trùng track")

    issues.sort(key=lambda x: (SEVERITY_ORDER.get(x.severity, 9), x.frame_start, x.track_id))
    return issues


def write_review_csv(issues: list[Issue], path: str | Path) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=list(Issue.__dataclass_fields__))
        w.writeheader()
        for it in issues:
            w.writerow(asdict(it))
    return path
