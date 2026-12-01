"""Lọc box nhỏ và track ngắn/điểm thấp; lấp khoảng trống ngắn trong một track."""

from __future__ import annotations

from ..schema import Clip, Track, dense_boxes, lerp_box, segments, track_from_dense


def filter_clip(clip: Clip, min_box_height: float = 15.0, min_len: int = 5, min_score: float = 0.0) -> tuple[Clip, list[dict]]:
    """Bỏ box thấp hơn ``min_box_height``; bỏ track còn ít hơn ``min_len`` frame
    hoặc điểm trung bình thấp hơn ``min_score``. Trả về (clip mới, nhật ký bỏ)."""
    out = Clip(clip.clip_id, clip.width, clip.height, clip.frames)
    dropped = []
    for t in clip.tracks:
        dense = {f: b for f, b in dense_boxes(t, clip.frames).items() if b.h >= min_box_height}
        scores = [b.score for b in dense.values() if b.score is not None]
        mean = sum(scores) / len(scores) if scores else (t.score or 0.0)
        if len(dense) < min_len or mean < min_score:
            dropped.append({"id": t.id, "label": t.label, "frames": len(dense), "score": round(mean, 3)})
            continue
        out.tracks.append(track_from_dense(t.id, t.label, dense, clip.frames, score=mean, meta=t.meta))
    return out, dropped


def fill_gaps(track: Track, n_frames: int, max_gap: int = 3, mark_occluded: bool = True) -> Track:
    """Khoảng vắng ≤ ``max_gap`` frame giữa hai đoạn của cùng track được nội
    suy (thường là detector bỏ sót hoặc vật bị che ngắn). Khoảng dài hơn giữ là
    ``outside``."""
    dense = dense_boxes(track, n_frames)
    segs = segments(dense)
    filled = []
    for (s0, e0), (s1, e1) in zip(segs, segs[1:]):
        gap = s1 - e0 - 1
        if 0 < gap <= max_gap:
            for f in range(e0 + 1, s1):
                b = lerp_box(dense[e0], dense[s1], f)
                b.occluded = mark_occluded
                dense[f] = b
            filled.append([e0 + 1, s1 - 1])
    meta = dict(track.meta)
    if filled:
        meta["filled_gaps"] = meta.get("filled_gaps", []) + filled
    return track_from_dense(track.id, track.label, dense, n_frames, score=track.score, meta=meta)

