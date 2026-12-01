"""Chuỗi dọn dẹp: lọc → bầu lớp → nối ID → luật rider → lấp khoảng → thưa hoá.

Mỗi bước có thể tắt trong config (dùng cho ablation W4-01). Hàm trả về cả các
bản trung gian để đo IDSW/MOTA sau từng bước.
"""

from __future__ import annotations

from ..schema import Clip
from ..track.classmap import assign_riders
from .filter import fill_gaps, filter_clip
from .sparsify import sparsify_track
from .stitch import stitch_clip
from .vote import vote_labels


def refine(raw: Clip, cfg: dict) -> tuple[Clip, dict, dict[str, Clip]]:
    """Trả về (bản nháp ``pre``, nhật ký, các bản trung gian theo tên bước)."""
    log: dict = {}
    stages: dict[str, Clip] = {"raw": raw}
    clip = raw.copy()

    if cfg.get("filter", {}).get("enabled", True):
        f = cfg.get("filter", {})
        clip, dropped = filter_clip(
            clip,
            min_box_height=f.get("min_box_height", 15),
            min_len=f.get("min_len", 5),
            min_score=f.get("min_score", 0.0),
        )
        log["dropped_tracks"] = dropped
    clip = vote_labels(clip)

    if cfg.get("stitch", {}).get("enabled", True):
        s = cfg.get("stitch", {})
        clip, links = stitch_clip(
            clip,
            max_gap=s.get("max_gap", 10),
            min_iou=s.get("min_iou", 0.3),
            max_center_dist=s.get("max_center_dist", 0.6),
        )
        log["stitch_links"] = links

    if cfg.get("rider", {}).get("enabled", True):
        r = cfg.get("rider", {})
        log["riders"] = assign_riders(clip, r.get("min_overlap", 0.5), r.get("min_fraction", 0.5))

    gap = cfg.get("fill_gaps", {})
    if gap.get("enabled", True):
        clip.tracks = [fill_gaps(t, clip.frames, gap.get("max_gap", 3), gap.get("mark_occluded", True)) for t in clip.tracks]
    stages["cleaned"] = clip.copy()

    sp = cfg.get("sparsify", {})
    if sp.get("enabled", True):
        clip.tracks = [sparsify_track(t, clip.frames, sp.get("iou_thr", 0.7), sp.get("max_span", 100)) for t in clip.tracks]

    # Đánh số lại ID 1..n cho dễ đọc trong CVAT/timeline.
    for new_id, t in enumerate(sorted(clip.tracks, key=lambda t: (min((b.f for b in t.boxes), default=0), t.id)), 1):
        t.meta.setdefault("raw_ids", [t.id])
        t.id = new_id
    stages["pre"] = clip
    log["n_tracks"] = {k: len(v.tracks) for k, v in stages.items()}
    log["n_keyframes"] = {
        k: sum(1 for t in v.tracks for b in t.boxes if b.keyframe and not b.outside) for k, v in stages.items()
    }
    return clip, log, stages
