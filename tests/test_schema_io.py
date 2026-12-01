import json
import zipfile

import pytest

from trackassist.io.bdd import candidate_windows, video_to_clip
from trackassist.io.cvat_xml import read_cvat_xml, to_xml, write_cvat_xml
from trackassist.io.mot import read_mot, write_mot
from trackassist.schema import Box, Clip, Track, dense_boxes, iou, load_clip, save_clip, segments, track_from_dense


def test_iou_basic():
    assert iou((0, 0, 10, 10), (0, 0, 10, 10)) == pytest.approx(1.0)
    assert iou((0, 0, 10, 10), (5, 0, 15, 10)) == pytest.approx(50 / 150)
    assert iou((0, 0, 10, 10), (20, 20, 30, 30)) == 0.0


def test_dense_boxes_interpolates_and_respects_outside():
    t = Track(1, "car", [Box(0, 0, 0, 10, 10), Box(4, 40, 0, 50, 10), Box(5, 40, 0, 50, 10, outside=True), Box(8, 0, 0, 10, 10)])
    d = dense_boxes(t, 10)
    assert d[2].x1 == pytest.approx(20) and not d[2].keyframe
    assert 5 not in d and 6 not in d and 7 not in d
    # box cuối không outside → CVAT giữ tới hết clip
    assert sorted(d) == [0, 1, 2, 3, 4, 8, 9]


def test_track_from_dense_closes_segments():
    dense = {f: Box(f, f, 0, f + 10, 10) for f in [0, 1, 2, 6, 7]}
    t = track_from_dense(3, "car", dense, n_frames=10)
    outside = [b.f for b in t.boxes if b.outside]
    assert outside == [3, 8]
    assert sorted(dense_boxes(t, 10)) == [0, 1, 2, 6, 7]
    assert segments([0, 1, 2, 6, 7]) == [(0, 2), (6, 7)]


def test_json_roundtrip(tmp_path):
    clip = Clip("C01", 1280, 720, 5, [track_from_dense(1, "car", {0: Box(0, 1, 2, 30, 40, score=0.9)}, 5, score=0.9)])
    save_clip(clip, tmp_path / "c.json")
    back = load_clip(tmp_path / "c.json")
    assert back.to_dict() == clip.to_dict()


def test_mot_roundtrip_shifts_frames(tmp_path):
    dense = {f: Box(f, 10 + f, 20, 60 + f, 120, occluded=(f == 2)) for f in range(4)}
    clip = Clip("C01", 1280, 720, 6, [track_from_dense(7, "pedestrian", dense, 6)])
    path = write_mot(clip, tmp_path / "gt" / "gt.txt")
    first = path.read_text().splitlines()[0].split(",")
    assert first[0] == "1" and first[1] == "7"  # MOT đếm frame từ 1
    back = read_mot(path, "C01", 1280, 720, 6)
    d = dense_boxes(back.tracks[0], 6)
    assert sorted(d) == [0, 1, 2, 3]
    assert back.tracks[0].label == "pedestrian"
    assert d[2].occluded and not d[1].occluded
    assert d[3].x1 == pytest.approx(13)


def test_cvat_xml_writes_only_keyframes_and_roundtrips(tmp_path):
    t = Track(
        1,
        "car",
        [
            Box(0, 0, 0, 10, 10),
            Box(2, 20, 0, 30, 10, keyframe=False),
            Box(4, 40, 0, 50, 10, occluded=True),
            Box(5, 40, 0, 50, 10, outside=True),
        ],
    )
    clip = Clip("C01", 1280, 720, 8, [t])
    xml = to_xml(clip)
    assert xml.count("<box ") == 3
    path = write_cvat_xml(clip, tmp_path / "pre.xml")
    back = read_cvat_xml(path)
    assert back.frames == 8 and back.width == 1280
    boxes = back.tracks[0].sorted_boxes()
    assert [b.f for b in boxes] == [0, 4, 5]
    assert boxes[1].occluded and boxes[2].outside
    # đọc được cả ZIP như CVAT xuất
    zp = tmp_path / "C01_pilot_TV2.zip"
    with zipfile.ZipFile(zp, "w") as zf:
        zf.write(path, "annotations.xml")
    assert read_cvat_xml(zp).tracks[0].label == "car"


def test_cvat_xml_rejects_unknown_label():
    clip = Clip("C01", 10, 10, 2, [Track(1, "train", [Box(0, 0, 0, 5, 5)])])
    with pytest.raises(ValueError):
        to_xml(clip)


def _bdd_frames(n=60):
    frames = []
    for i in range(n):
        labels = [
            {"id": "100", "category": "car", "attributes": {"occluded": i == 3}, "box2d": {"x1": 10 + i, "y1": 10, "x2": 110 + i, "y2": 80}},
            {"id": "200", "category": "train", "attributes": {}, "box2d": {"x1": 500, "y1": 100, "x2": 700, "y2": 300}},
            {"id": "300", "category": "pedestrian", "attributes": {}, "box2d": {"x1": 300, "y1": 300, "x2": 305, "y2": 310}},
            {"id": "400", "category": "pedestrian", "attributes": {"crowd": True}, "box2d": {"x1": 0, "y1": 0, "x2": 50, "y2": 100}},
        ]
        if 10 <= i < 30:
            labels.append({"id": "500", "category": "bus", "attributes": {}, "box2d": {"x1": 800, "y1": 200, "x2": 1000, "y2": 400}})
        frames.append({"name": f"vid-{i + 1:07d}.jpg", "videoName": "vid", "frameIndex": i, "labels": labels})
    return frames


def test_bdd_clip_ignores_train_crowd_and_small(tmp_path):
    bc = video_to_clip(_bdd_frames(), "C01", 5, 54, min_height=15, data_root=tmp_path)
    assert bc.clip.frames == 50
    assert sorted(t.label for t in bc.clip.tracks) == ["bus", "car"]
    assert len(bc.ignore[0]) == 3  # train + người nhỏ + crowd
    bus = next(t for t in bc.clip.tracks if t.label == "bus")
    assert sorted(dense_boxes(bus, 50)) == list(range(5, 25))
    assert bc.image_paths[0].name == "vid-0000006.jpg"
    assert set(bc.source_ids.values()) == {"100", "500"}


def test_bdd_candidate_windows():
    frames = _bdd_frames()
    assert candidate_windows(frames, 50, 10, min_tracks=2, max_tracks=20)
    assert not candidate_windows(frames, 50, 10, min_tracks=8)


def test_bdd_window_too_short():
    with pytest.raises(ValueError):
        video_to_clip(_bdd_frames(20), "C01", 0, 49)


def test_json_has_spec_fields(tmp_path):
    clip = Clip("C01", 1280, 720, 3, [track_from_dense(3, "car", {0: Box(0, 412, 300, 520, 380)}, 3, score=0.81)])
    d = json.loads(json.dumps(clip.to_dict()))
    box = d["tracks"][0]["boxes"][0]
    assert set(box) >= {"f", "x1", "y1", "x2", "y2", "keyframe", "outside", "occluded"}
