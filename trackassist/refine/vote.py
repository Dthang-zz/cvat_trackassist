"""Chọn một lớp cho cả track theo phiếu có trọng số (tổng độ tin cậy).

``purity`` = tỉ lệ phiếu của lớp thắng; QC cảnh báo track có purity thấp
(tracker để một ID nhảy giữa hai lớp, ví dụ car ↔ truck).
"""

from __future__ import annotations

from ..schema import Clip


def vote_labels(clip: Clip) -> Clip:
    for t in clip.tracks:
        votes = t.meta.get("label_votes")
        if not votes:
            continue
        total = sum(votes.values())
        label, best = max(votes.items(), key=lambda kv: kv[1])
        t.label = label
        t.meta["label_purity"] = round(best / total, 3) if total else 1.0
    return clip
