"""Bộ sinh dữ liệu mô phỏng: chạy được, tất định theo seed, chặn clip đo, báo cáo có dòng cảnh báo."""

import random
from pathlib import Path

import pytest

from trackassist.config import ROOT, load_config
from trackassist.eval.edits import count_pilot
from trackassist.mo_phong import check_safe, run, sim_baseline, sim_pilot
from trackassist.report.build import build_report
from trackassist.schema import Box, Clip, save_clip, track_from_dense


def _line(f0, f1, x0=0.0, vx=10.0, y=100):
    return {f: Box(f, x0 + vx * f, y, x0 + vx * f + 60, y + 40) for f in range(f0, f1 + 1)}


def _gt(cid="P09"):
    return Clip(cid, 1280, 720, 30, [
        track_from_dense(1, "car", _line(0, 29), 30),
        track_from_dense(2, "pedestrian", _line(5, 25, x0=50, vx=12, y=400), 30),
    ])


def _cfg():
    return load_config(ROOT / "configs" / "mo_phong.yaml")


def test_pilot_keeps_good_draft_and_deletes_fake():
    cfg = _cfg()
    P = cfg["mo_phong"]
    gt = _gt()
    fake = track_from_dense(9, "car", _line(0, 10, x0=900, vx=0, y=600), 30)
    pre = Clip("P09", 1280, 720, 30, [gt.tracks[0], fake])  # track 1 đúng, track 9 giả, thiếu track 2
    final = sim_pilot(pre, gt, P, random.Random(1), 15)
    ed = count_pilot(pre, final)
    assert ed["tracks_deleted"] == 1 and ed["tracks_added"] == 1
    assert ed["kf_kept"] >= 2 and ed["kf_changed"] == 0


def test_seed_is_deterministic():
    P = _cfg()["mo_phong"]
    a = sim_baseline(_gt(), P, random.Random("7-P09-baseline"), 15)
    b = sim_baseline(_gt(), P, random.Random("7-P09-baseline"), 15)
    assert a.to_dict() == b.to_dict()


def test_refuses_measured_clips_and_real_paths(tmp_path):
    cfg = _cfg()
    real_ex, real_ts = tmp_path / "exports", tmp_path / "timesheet.csv"
    with pytest.raises(SystemExit):
        check_safe(cfg, ["C01"], tmp_path / "ex_ao", tmp_path / "ts_ao.csv", real_ex, real_ts)
    with pytest.raises(SystemExit):
        check_safe(cfg, ["P09"], real_ex, tmp_path / "ts_ao.csv", real_ex, real_ts)
    check_safe(cfg, ["P09", "S09"], tmp_path / "ex_ao", tmp_path / "ts_ao.csv", real_ex, real_ts)


def test_run_and_report_marked(tmp_path):
    cfg = _cfg()
    runs = tmp_path / "runs"
    gt = _gt()
    save_clip(gt, runs / "P09" / "gt.json")
    save_clip(Clip("P09", 1280, 720, 30, [gt.tracks[0]]), runs / "P09" / "pre.json")
    rows = run(cfg, [("P09", "baseline"), ("P09", "pilot")], runs, tmp_path / "ex", tmp_path / "ts.csv")
    assert [r["dieu_kien"] for r in rows] == ["baseline", "pilot"]
    assert all(Path(r["_export"]).is_file() for r in rows)
    assert "MÔ PHỎNG" in (tmp_path / "ts.csv").read_text(encoding="utf-8-sig")
    # sessions.csv tối thiểu để report ghép cặp
    (tmp_path / "s.csv").write_text(
        "clip_id,dieu_kien,edits_total,num_switches,mota,idf1\nP09,baseline,10,0,0.9,0.9\nP09,pilot,5,0,0.9,0.9\n",
        encoding="utf-8",
    )
    res = build_report(tmp_path / "s.csv", tmp_path / "ts.csv", tmp_path / "r", tmp_path / "rep", cfg["targets"], mo_phong=True)
    assert res["pairs"] == 1
    assert "DỮ LIỆU MÔ PHỎNG" in (tmp_path / "rep" / "results.md").read_text(encoding="utf-8")
    assert "DỮ LIỆU MÔ PHỎNG" in (tmp_path / "rep" / "results.html").read_text(encoding="utf-8")


def test_refuses_clips_of_current_design(tmp_path):
    """Clip trong clips/phan_cong.csv (thiết kế đo hiện hành) không được mô phỏng."""
    from trackassist.config import measured_clips

    design = sorted(measured_clips())
    if design:
        with pytest.raises(SystemExit):
            check_safe(_cfg(), design[:1], tmp_path / "ex", tmp_path / "ts.csv", tmp_path / "e", tmp_path / "t.csv")
