"""Ước lượng công sửa của một bản nháp khi đã biết GT (dùng để dò tham số,
KHÔNG dùng thay số đo thật của phiên pilot).

Với mỗi track GT ``g``:
- không có track nháp nào liên kết: vẽ mới = 1 + số keyframe của ``g`` sau thưa hoá;
- liên kết k > 1 track nháp: thêm k − 1 thao tác gộp ID;
- với track nháp chính: các đoạn frame mà nháp thiếu hoặc lệch (IoU < 0,7) phải
  thêm keyframe; số keyframe = số keyframe khi thưa hoá ``g`` trên các đoạn đó.
Track nháp không liên kết GT nào: 1 thao tác xoá. Track nháp liên kết > 1 GT: tách ID.
"""

from __future__ import annotations

from collections import defaultdict

from ..refine.sparsify import sparsify_dense
from ..schema import Clip, dense_boxes, iou, segments
from .edits import link_tracks


def estimate_effort(pre: Clip, gt: Clip, fix_iou: float = 0.7) -> dict:
    n = gt.frames
    links = link_tracks(gt, pre)
    pre_of: dict[int, list[int]] = defaultdict(list)
    gt_of: dict[int, list[int]] = defaultdict(list)
    for (g, p), hits in links.items():
        pre_of[g].append(p)
        gt_of[p].append(g)
    dpre = {t.id: dense_boxes(t, n) for t in pre.tracks}

    new_tracks = new_kf = merges = fix_kf = 0
    for g in gt.tracks:
        dg = dense_boxes(g, n)
        if not dg:
            continue
        ps = pre_of.get(g.id, [])
        if not ps:
            new_tracks += 1
            new_kf += len(sparsify_dense(dg, fix_iou))
            continue
        merges += len(ps) - 1
        main = max(ps, key=lambda p: links[(g.id, p)])
        dp = dpre[main]
        bad = [f for f, b in dg.items() if f not in dp or iou(b.xyxy, dp[f].xyxy) < fix_iou]
        for s, e in segments(bad):
            sub = {f: dg[f] for f in range(s, e + 1)}
            fix_kf += len(sparsify_dense(sub, fix_iou))
    deletes = sum(1 for t in pre.tracks if t.id not in gt_of)
    splits = sum(len(gs) - 1 for gs in gt_of.values() if len(gs) > 1)
    total = new_tracks + new_kf + merges + fix_kf + deletes + splits
    return {
        "est_new_tracks": new_tracks,
        "est_new_track_kf": new_kf,
        "est_fix_kf": fix_kf,
        "est_merges": merges,
        "est_splits": splits,
        "est_deletes": deletes,
        "est_total": total,
    }
