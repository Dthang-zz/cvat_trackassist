import json
import zipfile

import pytest
import yaml

from trackassist.cli import main


def _cfg(tmp_path):
    p = tmp_path / "cfg.yaml"
    p.write_text(yaml.safe_dump({"paths": {"runs": str(tmp_path / "runs")}}), encoding="utf-8")
    return str(p)


def test_import_video_samples_at_fps_and_downscales(tmp_path):
    cv2 = pytest.importorskip("cv2")
    np = pytest.importorskip("numpy")
    src = tmp_path / "clip.mp4"
    w = cv2.VideoWriter(str(src), cv2.VideoWriter_fourcc(*"mp4v"), 20, (320, 180))
    for i in range(20 * 4):  # 4 giây ở 20 fps; kênh xanh lá ghi số frame
        w.write(np.full((180, 320, 3), (0, i * 3, 0), np.uint8))
    w.release()
    assert main(["--config", _cfg(tmp_path), "import", str(src), "--start", "1", "--duration", "2", "--max-width", "160", "--name", "thử"]) == 0
    out = tmp_path / "runs" / "U01"
    frames = sorted((out / "images").glob("*.jpg"))
    assert len(frames) == 10  # 2 giây × 5 ảnh/giây
    assert cv2.imread(str(frames[0])).shape == (90, 160, 3)
    green = [int(cv2.imread(str(f))[45, 80, 1]) for f in frames[:2]]
    assert abs(green[0] - 20 * 3) <= 6 and abs(green[1] - 24 * 3) <= 6  # frame 20 (giây 1,0) và 24 (giây 1,2)
    info = json.loads((out / "source.json").read_text(encoding="utf-8"))
    assert info["kind"] == "video" and info["frames"] == 10 and info["name"] == "thử" and info["source"] == "clip.mp4"


def test_import_zip_sorts_naturally_and_skips_junk(tmp_path):
    cv2 = pytest.importorskip("cv2")
    np = pytest.importorskip("numpy")
    src = tmp_path / "anh.zip"
    with zipfile.ZipFile(src, "w") as z:
        for i in (10, 2, 1):
            ok, b = cv2.imencode(".png", np.full((40, 60, 3), i * 10, np.uint8))
            z.writestr(f"x/img{i}.png", b.tobytes())
        z.writestr("__MACOSX/x/._img1.png", b"rac")
        z.writestr("ghi_chu.txt", b"khong phai anh")
    assert main(["--config", _cfg(tmp_path), "import", str(src)]) == 0
    frames = sorted((tmp_path / "runs" / "U01" / "images").glob("*.jpg"))
    assert [int(cv2.imread(str(f))[0, 0, 0]) for f in frames] == [10, 20, 100]


def test_import_refuses_measured_clip_id_and_cleans_up_on_error(tmp_path):
    pytest.importorskip("cv2")
    src = tmp_path / "rong.zip"
    with zipfile.ZipFile(src, "w") as z:
        z.writestr("a.txt", b"x")
    cfg = _cfg(tmp_path)
    with pytest.raises(SystemExit, match="U01–U99"):
        main(["--config", cfg, "import", str(src), "--clip", "C01"])
    with pytest.raises(SystemExit, match="Không thấy ảnh"):
        main(["--config", cfg, "import", str(src)])
    assert not (tmp_path / "runs" / "U01").exists()


def test_cvat_draft_condition_refused_for_measured_clips(tmp_path):
    for clip in ("C01", "K02", "C00"):
        with pytest.raises(SystemExit, match="clip đo"):
            main(["--config", _cfg(tmp_path), "cvat", "push", "--clip", clip, "--condition", "nhap", "--person", "TV1"])
