"""Nối hai mảnh track của cùng một vật khi tracker cấp ID mới sau khoảng ngắn.

Mảnh A kết thúc ở frame ``a_end``, mảnh B bắt đầu ở ``b_start`` với
``0 < b_start - a_end <= max_gap``. Ta dự đoán box của A tại ``b_start`` theo
vận tốc không đổi (ước lượng từ vài frame cuối của A) rồi so với box đầu của B.
Cặp được ghép tham lam theo điểm giảm dần, mỗi mảnh nối tối đa một trước một sau.

Theo guideline: khuất ≤ 10 frame (2 giây ở 5 fps) và chắc cùng vật thì giữ ID.
"""

from __future__ import annotations

from collections import Counter

from ..schema import Box, Clip, dense_boxes, iou, track_from_dense

# Lớp được phép nối với nhau (detector hay nhầm trong nhóm).
LABEL_GROUPS = [{"pedestrian", "rider"}, {"car", "truck", "bus"}, {"motorcycle", "bicycle"}]


def _compatible(a: str, b: str) -> bool:
    return a == b or any(a in g and b in g for g in LABEL_GROUPS)


def _predict(dense: dict[int, Box], target: int, history: int = 4) -> tuple[float, float, float, float]:
    frames = sorted(dense)[-history:]
    last = dense[frames[-1]]
    if len(frames) < 2:
        return last.xyxy
    first = dense[frames[0]]
    steps = frames[-1] - frames[0]
    dt = target - frames[-1]
    vel = [(lv - fv) / steps for lv, fv in zip(last.xyxy, first.xyxy)]
    x1, y1, x2, y2 = (v + dv * dt for v, dv in zip(last.xyxy, vel))
    if x2 - x1 < 1 or y2 - y1 < 1:  # dự đoán sụp: dùng box cuối
        return last.xyxy
    return (x1, y1, x2, y2)


def _center_dist(a, b) -> float:
    ca = ((a[0] + a[2]) / 2, (a[1] + a[3]) / 2)
    cb = ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
    scale = max(((a[2] - a[0]) * (a[3] - a[1])) ** 0.5, 1.0)
    return ((ca[0] - cb[0]) ** 2 + (ca[1] - cb[1]) ** 2) ** 0.5 / scale


def stitch_clip(clip: Clip, max_gap: int = 10, min_iou: float = 0.3, max_center_dist: float = 0.6) -> tuple[Clip, list[dict]]:
    dense = {t.id: dense_boxes(t, clip.frames) for t in clip.tracks}
    by_id = {t.id: t for t in clip.tracks}
    span = {tid: (min(d), max(d)) for tid, d in dense.items() if d}

    cands = []
    for a, (a_s, a_e) in span.items():
        for b, (b_s, b_e) in span.items():
            if a == b or not (0 < b_s - a_e <= max_gap):
                continue
            if not _compatible(by_id[a].label, by_id[b].label):
                continue
            pred = _predict(dense[a], b_s)
            first = dense[b][b_s].xyxy
            ov = iou(pred, first)
            dist = _center_dist(pred, first)
            if ov >= min_iou or dist <= max_center_dist:
                score = ov - 0.5 * dist - 0.01 * (b_s - a_e)
                cands.append((score, a, b, round(ov, 3), round(dist, 3)))
    cands.sort(reverse=True)

    nxt: dict[int, int] = {}
    prv: dict[int, int] = {}
    links = []
    for score, a, b, ov, dist in cands:
        if a in nxt or b in prv:
            continue
        # Liên kết luôn đi tới trước theo thời gian nên chuỗi không thể thành vòng.
        nxt[a], prv[b] = b, a
        links.append({"from": a, "to": b, "gap": span[b][0] - span[a][1] - 1, "iou_pred": ov, "center_dist": dist})

    out = Clip(clip.clip_id, clip.width, clip.height, clip.frames)
    for tid in sorted(dense):
        if tid in prv:
            continue
        chain = [tid]
        while chain[-1] in nxt:
            chain.append(nxt[chain[-1]])
        merged: dict[int, Box] = {}
        votes: Counter = Counter()
        raw_ids: list[int] = []
        joins = []
        scores = []
        for i, cid in enumerate(chain):
            merged.update(dense[cid])
            t = by_id[cid]
            votes.update(t.meta.get("label_votes") or {t.label: 1.0})
            raw_ids.extend(t.meta.get("raw_ids", [cid]))
            if t.score is not None:
                scores.append((t.score, len(dense[cid])))
            if i:
                joins.append([span[chain[i - 1]][1], span[cid][0]])
        head = by_id[tid]
        meta = dict(head.meta)
        meta["raw_ids"] = raw_ids
        meta["label_votes"] = {k: round(v, 3) for k, v in votes.items()}
        if joins:
            meta["stitched"] = joins
        label = votes.most_common(1)[0][0] if votes else head.label
        score = sum(s * n for s, n in scores) / sum(n for _, n in scores) if scores else head.score
        out.tracks.append(track_from_dense(tid, label, merged, clip.frames, score=score, meta=meta))
    return out, links

