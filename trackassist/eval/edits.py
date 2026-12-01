"""Đếm thao tác vẽ/sửa.

Baseline (gán tay từ đầu): ``keyframe + số track tự tạo``.

Pilot (sửa bản nháp): so bản cuối với bản nháp ``pre``:
``keyframe thêm/sửa + track thêm/xoá + ID gộp/tách``.

Vì CVAT đánh số lại ID khi xuất, track của bản cuối được *liên kết* với track
nháp theo số frame trùng nhau (IoU ≥ 0,5). Một track cuối liên kết ≥ 2 track
nháp là gộp ID; một track nháp liên kết ≥ 2 track cuối là tách ID.

Keyframe được tính cả box ``outside`` (bật/tắt outside cũng là một thao tác).
Keyframe của bản cuối coi là *giữ nguyên* nếu một track nháp liên kết có
keyframe cùng frame, cùng cờ và IoU ≥ ``same_iou``.
"""

from __future__ import annotations

from collections import defaultdict

from ..schema import Clip, dense_boxes, iou


def _keyframes(track):
    return {b.f: b for b in track.boxes if b.keyframe}


def count_baseline(final: Clip) -> dict:
    kf = sum(len(_keyframes(t)) for t in final.tracks)
    return {"tracks_created": len(final.tracks), "keyframes": kf, "total": kf + len(final.tracks)}


def link_tracks(a: Clip, b: Clip, match_iou: float = 0.5, min_frames: int = 3) -> dict[tuple[int, int], int]:
    """Số frame hai track (a_id, b_id) cùng có mặt và IoU ≥ ``match_iou``,
    chỉ giữ cặp ≥ ``min_frames`` (hoặc ≥ nửa độ dài track ngắn hơn nếu track rất ngắn)."""
    n = max(a.frames, b.frames)
    da = {t.id: dense_boxes(t, n) for t in a.tracks}
    db = {t.id: dense_boxes(t, n) for t in b.tracks}
    out = {}
    for ia, ba in da.items():
        for ib, bb in db.items():
            common = ba.keys() & bb.keys()
            if not common:
                continue
            hits = sum(1 for f in common if iou(ba[f].xyxy, bb[f].xyxy) >= match_iou)
            need = min(min_frames, max(1, min(len(ba), len(bb)) // 2))
            if hits >= need:
                out[(ia, ib)] = hits
    return out


def count_pilot(pre: Clip, final: Clip, same_iou: float = 0.98, match_iou: float = 0.5, min_frames: int = 3) -> dict:
    links = link_tracks(pre, final, match_iou, min_frames)
    pre_of: dict[int, list[int]] = defaultdict(list)
    final_of: dict[int, list[int]] = defaultdict(list)
    for (p, q) in links:
        pre_of[q].append(p)
        final_of[p].append(q)

    pre_by = {t.id: t for t in pre.tracks}
    tracks_added = sum(1 for t in final.tracks if t.id not in pre_of)
    tracks_deleted = sum(1 for t in pre.tracks if t.id not in final_of)
    merges = sum(len(ps) - 1 for ps in pre_of.values() if len(ps) > 1)
    splits = sum(len(qs) - 1 for qs in final_of.values() if len(qs) > 1)

    kf_kept = kf_added = kf_changed = kf_removed = label_changes = 0
    for q in final.tracks:
        fk = _keyframes(q)
        linked = [pre_by[p] for p in pre_of.get(q.id, [])]
        ref: dict[int, list] = defaultdict(list)
        for p in linked:
            for f, b in _keyframes(p).items():
                ref[f].append(b)
        for f, b in fk.items():
            cands = ref.get(f, [])
            if any(c.outside == b.outside and c.occluded == b.occluded and (b.outside or iou(c.xyxy, b.xyxy) >= same_iou) for c in cands):
                kf_kept += 1
            elif cands:
                kf_changed += 1
            else:
                kf_added += 1
        if linked:
            lo, hi = min(fk, default=0), max(fk, default=-1)
            kf_removed += sum(1 for f in ref if lo <= f <= hi and f not in fk)
            main = max(linked, key=lambda p: links[(p.id, q.id)])
            label_changes += int(main.label != q.label)

    total = kf_added + kf_changed + tracks_added + tracks_deleted + merges + splits
    return {
        "kf_kept": kf_kept,
        "kf_added": kf_added,
        "kf_changed": kf_changed,
        "kf_removed": kf_removed,
        "tracks_added": tracks_added,
        "tracks_deleted": tracks_deleted,
        "id_merges": merges,
        "id_splits": splits,
        "label_changes": label_changes,
        "total": total,
    }
