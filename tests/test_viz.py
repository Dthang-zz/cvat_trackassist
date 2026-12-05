import pytest
import yaml

from trackassist.cli import main
from trackassist.qc.viz import track_color
from trackassist.schema import Box, Clip, save_clip, track_from_dense


def _cfg(tmp_path):
    p = tmp_path / "cfg.yaml"
    p.write_text(yaml.safe_dump({"paths": {"runs": str(tmp_path / "runs")}}), encoding="utf-8")
    return str(p)


def test_track_color_stable_and_distinct():
    assert track_color(3) == track_color(3)
    assert len({track_color(i) for i in range(1, 11)}) == 10


def test_viz_writes_video(tmp_path):
    cv2 = pytest.importorskip("cv2")
    np = pytest.importorskip("numpy")
    out = tmp_path / "runs" / "T01"
    (out / "images").mkdir(parents=True)
    for f in range(6):
        cv2.imwrite(str(out / "images" / f"{f:06d}.jpg"), np.full((72, 128, 3), 40, np.uint8))
    dense = {f: Box(f, 10 + 5 * f, 10, 40 + 5 * f, 50) for f in range(6)}
    save_clip(Clip("T01", 128, 72, 6, [track_from_dense(1, "car", dense, 6)]), out / "raw.json")
    assert main(["--config", _cfg(tmp_path), "viz", "T01", "--stage", "raw"]) == 0
    cap = cv2.VideoCapture(str(out / "viz_raw.mp4"))
    assert int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) == 6
    cap.release()


def test_viz_blocks_gt_of_measured_clip(tmp_path):
    with pytest.raises(SystemExit, match="allow-gt"):
        main(["--config", _cfg(tmp_path), "viz", "C01", "--stage", "gt"])
