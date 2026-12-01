import yaml

from trackassist.config import DEFAULT_CONFIG
from trackassist.eval.mot_metrics import evaluate
from trackassist.qc.rules import check_clip
from trackassist.qc.timeline import render_timeline
from trackassist.refine.filter import fill_gaps, filter_clip
from trackassist.refine.pipeline import refine
from trackassist.refine.sparsify import sparsify_track
from trackassist.refine.stitch import stitch_clip
from trackassist.schema import Box, Clip, dense_boxes, iou, track_from_dense
from trackassist.synth import make_detections, make_gt
from trackassist.track.classmap import assign_riders
from trackassist.track.run import detections_to_clip

CFG = yaml.safe_load(DEFAULT_CONFIG.read_text(encoding="utf-8"))


def _line(f0, f1, x0=0.0, vx=10.0, w=60, h=40, y=100):
    return {f: Box(f, x0 + vx * f, y, x0 + vx * f + w, y + h, score=0.8) for f in range(f0, f1 + 1)}


def test_sparsify_keeps_iou_and_reduces_keyframes():
    dense = _line(0, 39)
    # rẽ ở frame 20
    for f in range(20, 40):
        b = dense[f]
        dense[f] = Box(f, 200 - 5 * (f - 20), b.y1 + 6 * (f - 20), 260 - 5 * (f - 20), b.y2 + 6 * (f - 20))
    t = track_from_dense(1, "car", dense, 50)
    s = sparsify_track(t, 50, thr=0.7)
    kf = [b for b in s.boxes if b.keyframe and not b.outside]
    assert 2 <= len(kf) < 10
    d = dense_boxes(s, 50)
    assert sorted(d) == list(range(40))
    assert all(iou(d[f].xyxy, dense[f].xyxy) >= 0.7 for f in range(40))
    assert any(b.outside and b.f == 40 for b in s.boxes)


def test_sparsify_forces_keyframe_on_occlusion_change():
    dense = _line(0, 19)
    for f in range(8, 12):
        dense[f].occluded = True
    s = sparsify_track(track_from_dense(1, "car", dense, 20), 20)
    d = dense_boxes(s, 20)
    assert [f for f in range(20) if d[f].occluded] == list(range(8, 12))


def test_filter_drops_short_and_small():
    clip = Clip(
        "X",
        1280,
        720,
        30,
        [
            track_from_dense(1, "car", _line(0, 20), 30, score=0.8),
            track_from_dense(2, "car", _line(0, 2), 30, score=0.8),
            track_from_dense(3, "car", _line(0, 20, h=10), 30, score=0.8),
        ],
    )
    out, dropped = filter_clip(clip, min_box_height=15, min_len=5)
    assert [t.id for t in out.tracks] == [1]
    assert {d["id"] for d in dropped} == {2, 3}


def test_fill_gaps_short_only():
    dense = {**_line(0, 9), **_line(12, 20), **_line(30, 35)}
    t = fill_gaps(track_from_dense(1, "car", dense, 40), 40, max_gap=3)
    d = dense_boxes(t, 40)
    assert 10 in d and 11 in d and d[10].occluded
    assert 25 not in d
    assert t.meta["filled_gaps"] == [[10, 11]]


def test_stitch_joins_fragment_after_short_gap():
    a = track_from_dense(1, "car", _line(0, 14), 40, score=0.8, meta={"label_votes": {"car": 10}})
    b = track_from_dense(2, "car", _line(19, 39), 40, score=0.8, meta={"label_votes": {"car": 8, "truck": 3}})
    far = track_from_dense(3, "car", _line(19, 39, x0=900), 40, score=0.8)
    clip, links = stitch_clip(Clip("X", 1280, 720, 40, [a, b, far]))
    assert len(links) == 1 and links[0]["from"] == 1 and links[0]["to"] == 2
    assert len(clip.tracks) == 2
    merged = next(t for t in clip.tracks if t.id == 1)
    assert merged.meta["stitched"] == [[14, 19]]
    assert merged.meta["raw_ids"] == [1, 2]


def test_stitch_ignores_long_gap_and_other_class():
    a = track_from_dense(1, "car", _line(0, 10), 50)
    b = track_from_dense(2, "car", _line(25, 40), 50)  # khoảng 14 frame > 10
    c = track_from_dense(3, "pedestrian", _line(12, 20), 50)
    _, links = stitch_clip(Clip("X", 1280, 720, 50, [a, b, c]))
    assert links == []


def test_rider_rule():
    person = track_from_dense(1, "pedestrian", {f: Box(f, 100, 100, 140, 200) for f in range(10)}, 10)
    bike = track_from_dense(2, "bicycle", {f: Box(f, 95, 160, 150, 230) for f in range(10)}, 10)
    walker = track_from_dense(3, "pedestrian", {f: Box(f, 600, 100, 640, 200) for f in range(10)}, 10)
    clip = Clip("X", 1280, 720, 10, [person, bike, walker])
    assert assign_riders(clip) == [1]
    assert clip.tracks[0].label == "rider" and clip.tracks[2].label == "pedestrian"


def test_pipeline_on_synthetic_improves_raw():
    for seed in range(3):
        gt = make_gt(seed)
        raw = detections_to_clip(gt.clip_id, gt.width, gt.height, gt.frames, make_detections(gt, seed))
        pre, log, stages = refine(raw, CFG["refine"])
        m_raw, m_pre = evaluate(gt, raw), evaluate(gt, pre)
        assert m_pre["num_switches"] <= m_raw["num_switches"]
        assert m_pre["idf1"] >= m_raw["idf1"] - 1e-9
        assert log["n_keyframes"]["pre"] < log["n_keyframes"]["cleaned"] / 2
        # box nội suy của bản nháp bám box sau dọn dẹp (IoU ≥ ngưỡng thưa hoá)
        cleaned = {t.meta["raw_ids"][0]: t for t in stages["cleaned"].tracks}
        for t in pre.tracks:
            dc, dp = dense_boxes(cleaned[t.meta["raw_ids"][0]], gt.frames), dense_boxes(t, gt.frames)
            assert dc.keys() == dp.keys()
            assert all(iou(dc[f].xyxy, dp[f].xyxy) >= 0.7 - 1e-6 for f in dc)


def test_qc_flags_duplicate_and_stitch():
    a = track_from_dense(1, "car", _line(0, 20), 30, score=0.9, meta={"stitched": [[5, 8]]})
    b = track_from_dense(2, "car", {f: Box(f, bx.x1 + 1, bx.y1, bx.x2 + 1, bx.y2) for f, bx in _line(0, 20).items()}, 30, score=0.9)
    issues = check_clip(Clip("X", 1280, 720, 30, [a, b]), CFG["qc"])
    rules = {i.rule for i in issues}
    assert {"chong_track", "noi_id"} <= rules
    assert issues[0].severity == "cao"
    html = render_timeline(Clip("X", 1280, 720, 30, [a, b]), issues)
    assert "<svg" in html and "chong_track" in html and "prefers-color-scheme" in html


def test_qc_jump():
    dense = _line(0, 10)
    dense[6] = Box(6, 600, 400, 660, 440)
    issues = check_clip(Clip("X", 1280, 720, 11, [track_from_dense(1, "car", dense, 11, score=0.9)]), CFG["qc"])
    assert any(i.rule == "box_nhay" and i.frame_start in (5, 6) for i in issues)
