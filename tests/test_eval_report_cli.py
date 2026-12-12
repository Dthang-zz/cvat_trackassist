import csv
import zipfile
from types import SimpleNamespace

import pytest
import yaml

from trackassist.cli import c00_calibration_status, cmd_cvat, main
from trackassist.cvat import client as cvat_client
from trackassist.eval.edits import count_baseline, count_pilot
from trackassist.eval.effort import estimate_effort
from trackassist.eval.mot_metrics import evaluate
from trackassist.eval.timesheet import read_timesheet
from trackassist.io.cvat_xml import write_cvat_xml
from trackassist.refine.sparsify import sparsify_track
from trackassist.report.build import build_report
from trackassist.schema import Box, Clip, save_clip, track_from_dense


def _line(f0, f1, x0=0.0, vx=10.0, y=100):
    return {f: Box(f, x0 + vx * f, y, x0 + vx * f + 60, y + 40) for f in range(f0, f1 + 1)}


def _gt():
    return Clip(
        "C01",
        1280,
        720,
        30,
        [track_from_dense(1, "car", _line(0, 29), 30), track_from_dense(2, "pedestrian", _line(0, 29, x0=50, vx=12, y=400), 30)],
    )


def test_evaluate_perfect_and_switch():
    gt = _gt()
    m = evaluate(gt, gt)
    assert m["mota"] == pytest.approx(1.0) and m["idf1"] == pytest.approx(1.0) and m["num_switches"] == 0
    # đổi ID giữa chừng
    d1, d2 = _line(0, 29), _line(0, 29, x0=50, vx=12, y=400)
    a = {**{f: d1[f] for f in range(15)}, **{f: d2[f] for f in range(15, 30)}}
    b = {**{f: d2[f] for f in range(15)}, **{f: d1[f] for f in range(15, 30)}}
    hyp = Clip("C01", 1280, 720, 30, [track_from_dense(1, "car", a, 30), track_from_dense(2, "car", b, 30)])
    m2 = evaluate(gt, hyp)
    assert m2["num_switches"] >= 2 and m2["idf1"] < 0.8
    assert m2["label_acc"] < 1.0


def test_evaluate_ignores_small_gt_and_ignore_regions():
    gt = Clip("C01", 1280, 720, 5, [track_from_dense(1, "car", {f: Box(f, 0, 0, 30, 10) for f in range(5)}, 5)])
    hyp = Clip(
        "C01",
        1280,
        720,
        5,
        [
            track_from_dense(1, "car", {f: Box(f, 0, 0, 30, 10) for f in range(5)}, 5),
            track_from_dense(2, "car", {f: Box(f, 500, 500, 560, 560) for f in range(5)}, 5),
        ],
    )
    m = evaluate(gt, hyp, ignore={f: [(500, 500, 560, 560)] for f in range(5)})
    assert m["num_false_positives"] == 0 and m["num_objects"] == 0


def test_count_pilot_identity_is_zero():
    pre = Clip("C01", 1280, 720, 30, [sparsify_track(t, 30) for t in _gt().tracks])
    final = pre.copy()
    for i, t in enumerate(final.tracks):  # CVAT đánh số lại ID khi xuất
        t.id = 100 + i
    r = count_pilot(pre, final)
    assert r["total"] == 0 and r["kf_removed"] == 0 and r["kf_kept"] > 0


def test_count_pilot_crossing_tracks_identity_is_zero():
    # Hai xe chạy ngược chiều, cắt nhau ở frame ~30 (IoU ≥ 0,5 trong vài frame).
    # Lỗi cũ: mỗi track cuối bị liên kết với cả hai track nháp → báo khống gộp/tách ID.
    n = 50
    a = track_from_dense(1, "car", {f: Box(f, 100 + 10 * f, 400, 220 + 10 * f, 480) for f in range(n)}, n)
    b = track_from_dense(2, "car", {f: Box(f, 700 - 10 * f, 400, 820 - 10 * f, 480) for f in range(n)}, n)
    pre = Clip("C01", 1280, 720, n, [sparsify_track(t, n) for t in (a, b)])
    final = pre.copy()
    for i, t in enumerate(final.tracks):
        t.id = 100 + i
    r = count_pilot(pre, final)
    assert r["id_merges"] == 0 and r["id_splits"] == 0
    assert r["total"] == 0 and r["kf_removed"] == 0


def test_count_pilot_add_delete_merge_edit():
    full = _line(0, 29)
    pre = Clip(
        "C01",
        1280,
        720,
        30,
        [
            track_from_dense(1, "car", {f: full[f] for f in range(0, 12)}, 30),
            track_from_dense(2, "car", {f: full[f] for f in range(15, 30)}, 30),
            track_from_dense(3, "car", {f: Box(f, 900, 600, 950, 640) for f in range(5)}, 30),  # track giả
        ],
    )
    pre.tracks = [sparsify_track(t, 30) for t in pre.tracks]
    merged = sparsify_track(track_from_dense(10, "car", full, 30), 30)
    merged.boxes.append(Box(20, 205, 100, 265, 140))  # sửa một box
    added = sparsify_track(track_from_dense(11, "pedestrian", _line(0, 29, x0=50, vx=12, y=400), 30), 30)
    final = Clip("C01", 1280, 720, 30, [merged, added])
    r = count_pilot(pre, final)
    assert r["id_merges"] == 1
    assert r["tracks_deleted"] == 1
    assert r["tracks_added"] == 1
    assert r["kf_added"] + r["kf_changed"] >= 1 + len([b for b in added.boxes if b.keyframe])
    assert r["total"] == r["kf_added"] + r["kf_changed"] + 1 + 1 + 1


def test_count_baseline():
    final = Clip("C01", 1280, 720, 30, [sparsify_track(t, 30) for t in _gt().tracks])
    r = count_baseline(final)
    assert r["tracks_created"] == 2 and r["total"] == r["keyframes"] + 2


def test_estimate_effort_perfect_draft_is_zero():
    gt = _gt()
    pre = Clip("C01", 1280, 720, 30, [sparsify_track(t, 30) for t in gt.tracks])
    assert estimate_effort(pre, gt)["est_total"] == 0
    assert estimate_effort(Clip("C01", 1280, 720, 30, []), gt)["est_new_tracks"] == 2


def test_timesheet(tmp_path):
    p = tmp_path / "t.csv"
    p.write_text(
        "clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\n"
        "C01,baseline,2026-12-08 14:00,2026-12-08 14:50,5,1,\n"
        "C01,pilot,23:50,00:10,0,1,qua nửa đêm\n"
        "C02,sai,14:00,14:10,0,1,\n"
        "C03,baseline,14:00,15:30,0,0,quá giờ\n",
        encoding="utf-8",
    )
    sessions, problems = read_timesheet(p)
    assert [s.minutes for s in sessions] == [45.0, 20.0, 90.0]
    assert any("dieu_kien" in x for x in problems) and any("vượt" in x for x in problems)
    assert sessions[2].xong is False


def test_report(tmp_path):
    sess = tmp_path / "sessions.csv"
    rows = []
    for i, clip in enumerate(["C01", "C02", "C03"]):
        rows.append({"clip_id": clip, "dieu_kien": "baseline", "edits_total": 100, "num_switches": 2, "mota": 0.8, "idf1": 0.8})
        rows.append({"clip_id": clip, "dieu_kien": "pilot", "edits_total": 30 + i, "num_switches": 1, "mota": 0.81, "idf1": 0.79})
    rows.append({"clip_id": "K01", "dieu_kien": "doi_chung", "edits_total": 90, "num_switches": 2, "mota": 0.8, "idf1": 0.8})
    with sess.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    ts = tmp_path / "ts.csv"
    lines = ["clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu"]
    for clip in ["C01", "C02", "C03"]:
        lines.append(f"{clip},baseline,14:00,14:40,0,1,")
        lines.append(f"{clip},pilot,15:00,15:20,0,1,")
    lines.append("K01,doi_chung,14:00,14:36,0,1,")
    ts.write_text("\n".join(lines) + "\n", encoding="utf-8")
    res = build_report(sess, ts, tmp_path / "results", tmp_path / "report", {"time_reduction": 0.3, "edit_reduction": 0.5, "quality_drop": 0.02})
    assert res["pairs"] == 3
    assert all(ok for _, ok in res["checks"])
    md = (tmp_path / "report" / "results.md").read_text(encoding="utf-8")
    assert "Trung vị" in md and "-10%" in md  # quen tay: 40 → 36 phút
    assert (tmp_path / "report" / "results.html").read_text(encoding="utf-8").count("<svg") == 5


def test_cli_eval_end_to_end(tmp_path, capsys):
    cfg = {
        "paths": {
            "runs": str(tmp_path / "runs"),
            "exports": str(tmp_path / "exports"),
            "results": str(tmp_path / "results"),
            "clips_csv": str(tmp_path / "clips.csv"),
            "timesheet": str(tmp_path / "ts.csv"),
        }
    }
    cfg_path = tmp_path / "cfg.yaml"
    cfg_path.write_text(yaml.safe_dump(cfg), encoding="utf-8")
    gt = _gt()
    save_clip(gt, tmp_path / "runs" / "C01" / "gt.json")
    pre = Clip("C01", 1280, 720, 30, [sparsify_track(t, 30) for t in gt.tracks])
    save_clip(pre, tmp_path / "runs" / "C01" / "pre.json")
    (tmp_path / "exports").mkdir()
    for name in ("C01_pilot", "C01_baseline"):
        xml = write_cvat_xml(pre, tmp_path / f"{name}.xml")
        with zipfile.ZipFile(tmp_path / "exports" / f"{name}.zip", "w") as zf:
            zf.write(xml, "annotations.xml")
    assert main(["--config", str(cfg_path), "eval"]) == 0
    rows = list(csv.DictReader((tmp_path / "results" / "sessions.csv").open(encoding="utf-8-sig")))
    by = {r["dieu_kien"]: r for r in rows}
    assert by["pilot"]["edits_total"] == "0"
    assert int(by["baseline"]["edits_total"]) > 0
    assert float(by["pilot"]["mota"]) == pytest.approx(1.0)


def test_cli_demo(tmp_path):
    cfg_path = tmp_path / "cfg.yaml"
    cfg_path.write_text(yaml.safe_dump({"paths": {"runs": str(tmp_path / "runs")}}), encoding="utf-8")
    assert main(["--config", str(cfg_path), "demo"]) == 0
    assert (tmp_path / "runs" / "demo" / "timeline.html").is_file()
    assert (tmp_path / "runs" / "demo" / "pre.xml").is_file()



def test_report_baseline_only_lists_sessions(tmp_path):
    # W2-07: khi mới có phiên baseline, báo cáo vẫn phải có bảng từng phiên.
    sess = tmp_path / "sessions.csv"
    rows = [
        {"clip_id": c, "dieu_kien": "baseline", "edits_total": n, "num_switches": 2, "mota": 0.8, "idf1": 0.75}
        for c, n in (("C01", 100), ("C05", 120))
    ]
    with sess.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    ts = tmp_path / "ts.csv"
    ts.write_text(
        "clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\n"
        "C01,baseline,14:00,14:40,0,1,\n"
        "C05,baseline,15:00,15:50,0,1,\n"
        "C02,baseline,15:00,15:30,0,1,\n",
        encoding="utf-8",
    )
    res = build_report(sess, ts, tmp_path / "results", tmp_path / "report", {"time_reduction": 0.3, "edit_reduction": 0.5, "quality_drop": 0.02})
    assert res["pairs"] == 0 and res["sessions"] == 2
    md = (tmp_path / "report" / "results.md").read_text(encoding="utf-8")
    assert "## Từng phiên" in md
<<<<<<< HEAD
    assert "| C01 | baseline | có | 40 | 100 | 2 | 0.800 | 0.750 |" in md
    assert "| **Trung vị baseline** | n = 2 | | 45 | 110 |" in md
    assert any(p.startswith("C02 baseline: có dòng timesheet") for p in res["problems"])
=======
    assert "| C01 | TV1 | baseline | có | 40 | 100 | 2 | 0.800 | 0.750 |" in md
    assert "| **Trung vị baseline** | n = 2 | | | 45 | 110 |" in md
    assert any(p.startswith("C02 TV2 baseline: có dòng timesheet") for p in res["problems"])


def test_report_excludes_unfinished_pair_from_summary(tmp_path):
    sess = tmp_path / "sessions.csv"
    rows = [
        {"clip_id": "C01", "nguoi": "TV1", "dieu_kien": "baseline", "edits_total": 100, "num_switches": 2, "mota": 0.8, "idf1": 0.8},
        {"clip_id": "C01", "nguoi": "TV2", "dieu_kien": "pilot", "edits_total": 20, "num_switches": 1, "mota": 0.79, "idf1": 0.79},
    ]
    with sess.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    ts = tmp_path / "ts.csv"
    ts.write_text(
        "clip_id,nguoi,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\n"
        "C01,TV1,baseline,14:00,14:30,0,1,\n"
        "C01,TV2,pilot,15:00,15:10,0,0,task còn dở\n",
        encoding="utf-8",
    )

    res = build_report(sess, ts, tmp_path / "results", tmp_path / "report", {"time_reduction": 0.3, "edit_reduction": 0.5, "quality_drop": 0.02})

    assert res["pairs"] == 0
    assert not any("Thời gian/chuỗi" in name for name, _ in res["checks"])
    md = (tmp_path / "report" / "results.md").read_text(encoding="utf-8")
    assert "0 cặp clip có đủ hai phiên hoàn thành" in md
    assert "| C01 | TV2 | pilot | chưa | 10 | 20 | 1 | 0.790 | 0.790 |" in md


def test_doctor_requires_three_completed_c00_sessions(tmp_path):
    exports = tmp_path / "exports"
    exports.mkdir()
    timesheet = tmp_path / "timesheet.csv"
    timesheet.write_text(
        "clip_id,nguoi,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\n"
        "C00,TV1,hieu_chuan,14:00,14:30,0,1,\n"
        "C00,TV2,hieu_chuan,14:00,14:30,0,1,\n"
        "C00,TV3,hieu_chuan,14:00,14:30,0,0,unfinished\n",
        encoding="utf-8",
    )
    for person in ("TV1", "TV2", "TV3"):
        with zipfile.ZipFile(exports / f"C00_hieu_chuan_{person}.zip", "w") as archive:
            archive.writestr("annotations.xml", "<annotations />")

    ready, detail = c00_calibration_status(exports, timesheet)
    assert not ready
    assert "TV3" in detail

    timesheet.write_text(timesheet.read_text(encoding="utf-8").replace(",0,unfinished", ",1,done"), encoding="utf-8")
    ready, detail = c00_calibration_status(exports, timesheet)
    assert ready
    assert "3/3" in detail

    with timesheet.open("a", encoding="utf-8") as fh:
        fh.write("C00,TV1,hieu_chuan,14:00,14:30,0,0,duplicate\n")
    ready, detail = c00_calibration_status(exports, timesheet)
    assert not ready
    assert "TV1" in detail


def test_cvat_push_can_start_local_measurement_with_c00_warning(tmp_path, monkeypatch, capsys):
    runs = tmp_path / "runs"
    images = runs / "C01" / "images"
    images.mkdir(parents=True)
    (images / "000000.jpg").write_bytes(b"image")
    (runs / "C01" / "pre.xml").write_text("<annotations />", encoding="utf-8")
    cfg = {
        "paths": {
            "runs": str(runs),
            "exports": str(tmp_path / "exports"),
            "timesheet": str(tmp_path / "timesheet.csv"),
        },
        "cvat": {"image_quality": 95},
    }
    monkeypatch.setattr(
        cvat_client,
        "push",
        lambda images, name, annotations_xml=None, image_quality=95: {"task_id": 1, "job_id": 2, "url": f"http://localhost/{name}"},
    )

    for condition in ("baseline", "pilot"):
        args = SimpleNamespace(action="push", clip="C01", condition=condition, person="TV1", xml=None)
        cmd_cvat(args, cfg)
        output = capsys.readouterr().out
        assert "CẢNH BÁO" in output
        assert "Đã tạo" in output
>>>>>>> d7b4eb8 (update UI)
