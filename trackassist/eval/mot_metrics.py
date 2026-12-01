"""MOTA, IDF1, IDSW... so với GT bằng py-motmetrics.

- So khớp theo IoU ≥ ``iou_thr`` (mặc định 0,5), không phân biệt lớp; độ đúng
  lớp báo riêng (``label_acc``) trên các cặp đã khớp.
- GT thấp hơn ``min_height`` px chuyển thành vùng bỏ qua (theo guideline).
- Box dự đoán trùng vùng bỏ qua (IoU ≥ 0,5) mà không khớp GT nào thì bị bỏ,
  không tính FP.
"""

from __future__ import annotations

import motmetrics as mm
import numpy as np

from ..schema import Clip, dense_boxes, iou

METRICS = [
    "mota",
    "idf1",
    "num_switches",
    "num_false_positives",
    "num_misses",
    "num_fragmentations",
    "motp",
    "num_objects",
    "num_predictions",
    "num_unique_objects",
    "mostly_tracked",
]


def iou_distance(gt_boxes, hyp_boxes, iou_thr: float) -> np.ndarray:
    """Ma trận 1 − IoU, NaN khi IoU < ``iou_thr`` (không được ghép).

    Tự tính thay cho ``mm.distances.iou_matrix`` vì motmetrics 1.4.0 còn gọi
    ``np.asfarray`` (đã bỏ ở NumPy 2).
    """
    d = np.full((len(gt_boxes), len(hyp_boxes)), np.nan)
    for i, g in enumerate(gt_boxes):
        for j, h in enumerate(hyp_boxes):
            v = iou(g.xyxy, h.xyxy)
            if v >= iou_thr:
                d[i, j] = 1.0 - v
    return d


def evaluate(
    gt: Clip,
    hyp: Clip,
    ignore: dict[int, list] | None = None,
    iou_thr: float = 0.5,
    min_height: float = 15.0,
) -> dict:
    ignore = ignore or {}
    n = gt.frames
    gt_dense = {t.id: dense_boxes(t, n) for t in gt.tracks}
    gt_label = {t.id: t.label for t in gt.tracks}
    hyp_dense = {t.id: dense_boxes(t, n) for t in hyp.tracks}
    hyp_label = {t.id: t.label for t in hyp.tracks}

    acc = mm.MOTAccumulator(auto_id=True)
    for f in range(n):
        ign = list(ignore.get(f, []))
        g_ids, g_boxes = [], []
        for tid, d in gt_dense.items():
            if f in d:
                if d[f].h < min_height:
                    ign.append(d[f].xyxy)
                else:
                    g_ids.append(tid)
                    g_boxes.append(d[f])
        h_ids, h_boxes = [], []
        for tid, d in hyp_dense.items():
            if f not in d:
                continue
            b = d[f]
            if ign and max(iou(b.xyxy, r) for r in ign) >= 0.5 and not any(iou(b.xyxy, g.xyxy) >= iou_thr for g in g_boxes):
                continue
            h_ids.append(tid)
            h_boxes.append(b)
        dist = iou_distance(g_boxes, h_boxes, iou_thr)
        acc.update(g_ids, h_ids, dist)

    mh = mm.metrics.create()
    summary = mh.compute(acc, metrics=METRICS, name="clip")
    out = {k: float(summary[k].iloc[0]) for k in METRICS}
    for k in list(out):
        if k.startswith("num_") or k == "mostly_tracked":
            out[k] = int(out[k])
    ev = acc.mot_events
    matches = ev[ev["Type"].isin(["MATCH", "SWITCH"])]
    if len(matches):
        same = sum(gt_label.get(o) == hyp_label.get(h) for o, h in zip(matches["OId"], matches["HId"]))
        out["label_acc"] = round(same / len(matches), 4)
    else:
        out["label_acc"] = float("nan")
    out["n_gt_tracks"] = len(gt.tracks)
    out["n_hyp_tracks"] = len(hyp.tracks)
    return out
