"""Thưa hoá keyframe: chọn ít keyframe nhất sao cho box CVAT nội suy giữa hai
keyframe vẫn có IoU ≥ ngưỡng (mặc định 0,7, luật Day05) với box tracker.

Bài toán trên một đoạn liên tục s..e giải bằng quy hoạch động: ``best[j]`` là
số keyframe ít nhất để phủ s..j với keyframe tại j. Đoạn chuyển ``i → j`` hợp
lệ khi mọi frame giữa i và j nội suy đạt ngưỡng. Frame đổi cờ ``occluded`` bắt
buộc là keyframe vì CVAT lấy cờ theo keyframe bên trái.
"""

from __future__ import annotations

from dataclasses import replace

from ..schema import Box, Track, dense_boxes, iou, lerp_box, segments


def _feasible(dense: dict[int, Box], i: int, j: int, thr: float) -> bool:
    a, b = dense[i], dense[j]
    for f in range(i + 1, j):
        if iou(lerp_box(a, b, f).xyxy, dense[f].xyxy) < thr:
            return False
    return True


def keyframes_for_span(dense: dict[int, Box], s: int, e: int, thr: float, max_span: int = 100) -> list[int]:
    """Keyframe tối thiểu trên s..e (cả hai đầu là keyframe)."""
    if e <= s:
        return [s]
    INF = 10**9
    best = {s: 1}
    prev: dict[int, int] = {}
    for j in range(s + 1, e + 1):
        best[j] = INF
        for i in range(max(s, j - max_span), j):
            if best[i] + 1 < best[j] and _feasible(dense, i, j, thr):
                best[j] = best[i] + 1
                prev[j] = i
    out = [e]
    while out[-1] != s:
        out.append(prev[out[-1]])
    return out[::-1]


def sparsify_dense(dense: dict[int, Box], thr: float = 0.7, max_span: int = 100) -> list[int]:
    """Danh sách keyframe cho mọi đoạn nhìn thấy của một track."""
    keys: list[int] = []
    for s, e in segments(dense):
        forced = [s] + [f for f in range(s + 1, e + 1) if dense[f].occluded != dense[f - 1].occluded] + [e]
        forced = sorted(set(forced))
        span_keys: list[int] = [forced[0]]
        for a, b in zip(forced, forced[1:]):
            span_keys.extend(keyframes_for_span(dense, a, b, thr, max_span)[1:])
        keys.extend(span_keys)
    return keys


def sparsify_track(track: Track, n_frames: int, thr: float = 0.7, max_span: int = 100) -> Track:
    """Giữ keyframe tối thiểu + box ``outside`` đóng mỗi đoạn."""
    dense = dense_boxes(track, n_frames)
    # Đoạn cuối của track thô luôn kết thúc bằng box outside (track_from_dense),
    # trừ khi track kéo dài tới frame cuối; dense_boxes đã xử lý cả hai trường hợp.
    keys = set(sparsify_dense(dense, thr, max_span))
    boxes: list[Box] = []
    for s, e in segments(dense):
        for f in range(s, e + 1):
            if f in keys:
                boxes.append(replace(dense[f], keyframe=True, outside=False))
        if e + 1 < n_frames:
            boxes.append(replace(dense[e], f=e + 1, keyframe=True, outside=True, score=None))
    return Track(track.id, track.label, boxes, track.score, dict(track.meta))
