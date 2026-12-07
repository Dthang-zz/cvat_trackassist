"""Đồng bộ CVAT → tool (kéo lại nhiều lần, phát hiện thay đổi) và tab Kết quả."""

import csv
import json
import zipfile
from datetime import datetime, timedelta, timezone

import pytest
import yaml

from trackassist.cli import main
from trackassist.config import load_config
from trackassist.cvat.client import replace_with_history
from trackassist.io.cvat_xml import write_cvat_xml
from trackassist.refine.sparsify import sparsify_track
from trackassist.schema import Box, Clip, save_clip, track_from_dense
from trackassist.ui.results import cvat_changes, results

TARGETS = {"time_reduction": 0.3, "edit_reduction": 0.5, "quality_drop": 0.02}


def _line(f0, f1, x0=0.0, vx=10.0, y=100):
    return {f: Box(f, x0 + vx * f, y, x0 + vx * f + 60, y + 40) for f in range(f0, f1 + 1)}


def _clip(cid="C01", n=30):
    return Clip(cid, 1280, 720, n, [track_from_dense(1, "car", _line(0, n - 1), n), track_from_dense(2, "pedestrian", _line(0, n - 1, x0=50, vx=12, y=400), n)])


def _zip(clip: Clip, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    xml = write_cvat_xml(clip, path.with_suffix(".xml"))
    with zipfile.ZipFile(path, "w") as zf:
        zf.write(xml, "annotations.xml")
    xml.unlink()
    return path


def _write(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    fields = []
    for r in rows:
        fields += [k for k in r if k not in fields]
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)


def _cfg(tmp_path):
    """Một clip đo C01 (3 frame, có GT và bản nháp), phân công baseline TV1 / pilot TV2."""
    cfg = load_config()
    cfg["paths"] = {
        "runs": str(tmp_path / "runs"),
        "exports": str(tmp_path / "exports"),
        "results": str(tmp_path / "results"),
        "report": str(tmp_path / "report"),
        "clips_csv": str(tmp_path / "clips.csv"),
        "phan_cong": str(tmp_path / "phan_cong.csv"),
        "timesheet": str(tmp_path / "logs" / "timesheet.csv"),
        "uploads": str(tmp_path / "uploads"),
    }
    (tmp_path / "clips.csv").write_text("clip_id,video_id,frame_start,frame_end\nC01,v,0,2\n", encoding="utf-8")
    (tmp_path / "phan_cong.csv").write_text("clip_id,dieu_kien,nguoi\nC01,baseline,TV1\nC01,pilot,TV2\n", encoding="utf-8")
    out = tmp_path / "runs" / "C01"
    (out / "images").mkdir(parents=True)
    for f in range(3):
        (out / "images" / f"{f:06d}.jpg").write_bytes(b"x")
    clip = Clip("C01", 1280, 720, 3, [track_from_dense(1, "car", {f: Box(f, 10, 10, 50, 50) for f in range(3)}, 3)])
    for name in ("gt.json", "raw.json", "pre.json"):
        save_clip(clip, out / name)
    return cfg


# ------------------------------------------------------------------ kéo về nhiều lần


def test_replace_with_history_keeps_previous_pull(tmp_path):
    dst = tmp_path / "exports" / "C01_pilot_TV1.zip"
    dst.parent.mkdir()
    (tmp_path / "a.zip").write_bytes(b"lan1")
    assert replace_with_history(tmp_path / "a.zip", dst) is None
    (tmp_path / "b.zip").write_bytes(b"lan2")
    old = replace_with_history(tmp_path / "b.zip", dst)
    assert dst.read_bytes() == b"lan2"
    assert old.parent.name == "_history" and old.read_bytes() == b"lan1"
    assert old.name.startswith("C01_pilot_TV1_")
    # _history/ không bị `eval` quét (chỉ quét exports/*.zip)
    assert sorted(p.name for p in (tmp_path / "exports").glob("*.zip")) == ["C01_pilot_TV1.zip"]


# ------------------------------------------------------------------ eval: không GT, bản nháp, file hỏng


def test_eval_handles_no_gt_nhap_exports_and_bad_files(tmp_path):
    cfg_path = tmp_path / "cfg.yaml"
    paths = {k: str(tmp_path / k) for k in ("runs", "exports", "results")}
    cfg_path.write_text(yaml.safe_dump({"paths": {**paths, "timesheet": str(tmp_path / "ts.csv")}}), encoding="utf-8")
    runs = tmp_path / "runs"
    # C01 có GT; U01 không có GT, chỉ có bản nháp
    gt = _clip("C01")
    save_clip(gt, runs / "C01" / "gt.json")
    pre = Clip("C01", 1280, 720, 30, [sparsify_track(t, 30) for t in gt.tracks])
    save_clip(pre, runs / "C01" / "pre.json")
    _zip(pre, tmp_path / "exports" / "C01_pilot_TV1.zip")
    upre = Clip("U01", 1280, 720, 30, [sparsify_track(t, 30) for t in _clip("U01").tracks])
    save_clip(upre, runs / "U01" / "pre.json")
    edited = Clip("U01", 1280, 720, 30, upre.tracks[:1])  # người sửa xoá 1 track
    _zip(edited, runs / "U01" / "cvat_TV2.zip")
    # file hỏng: sai số frame so với GT → bị bỏ qua, không chặn file khác
    _zip(_clip("C02", 10), tmp_path / "exports" / "C02_baseline_TV3.zip")
    save_clip(_clip("C02"), runs / "C02" / "gt.json")

    with pytest.raises(SystemExit, match="1 file không chấm được"):
        main(["--config", str(cfg_path), "eval"])
    main_rows = list(csv.DictReader((tmp_path / "results" / "sessions.csv").open(encoding="utf-8-sig")))
    assert [(r["clip_id"], r["dieu_kien"]) for r in main_rows] == [("C01", "pilot")]
    assert float(main_rows[0]["mota"]) == pytest.approx(1.0) and main_rows[0]["kf_kept_ratio"] == "1.0"
    assert main_rows[0]["co_gt"] == "1" and main_rows[0]["danh_gia_luc"]
    nhap = list(csv.DictReader((tmp_path / "results" / "nhap_sessions.csv").open(encoding="utf-8-sig")))
    assert [(r["clip_id"], r["dieu_kien"], r["nguoi"]) for r in nhap] == [("U01", "nhap", "TV2")]
    assert nhap[0]["co_gt"] == "0" and not nhap[0].get("mota")
    assert nhap[0]["edits_tracks_deleted"] == "1" and float(nhap[0]["kf_kept_ratio"]) == pytest.approx(0.5, abs=0.15)

    # Chấm lại một file: giữ nguyên dòng của file khác
    assert main(["--config", str(cfg_path), "eval", "--export", str(runs / "U01" / "cvat_TV2.zip")]) == 0
    assert len(list(csv.DictReader((tmp_path / "results" / "sessions.csv").open(encoding="utf-8-sig")))) == 1


# ------------------------------------------------------------------ phát hiện thay đổi trên CVAT


def _task_file(cfg_root, clip, tasks):
    p = cfg_root / "runs" / clip / "cvat_tasks.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(tasks), encoding="utf-8")


def test_cvat_changes_states(tmp_path):
    cfg = _cfg(tmp_path)
    now = datetime(2026, 12, 8, 10, 0, tzinfo=timezone.utc)
    t0 = "2026-12-08T09:00:00.000000+00:00"  # dạng cvat-sdk
    _task_file(
        tmp_path,
        "C01",
        {
            "N1-02A_C01_baseline_TV1": {"task_id": 1, "condition": "baseline", "person": "TV1", "pushed_updated": t0},
            "N1-02A_C01_pilot_TV2": {"task_id": 2, "condition": "pilot", "person": "TV2", "pushed_updated": t0, "pulled_updated": t0},
            "N1-02A_C01_doi_chung_TV3": {"task_id": 3, "condition": "doi_chung", "person": "TV3", "pulled_updated": t0},
            "N1-02A_C01_hieu_chuan_TV1": {"task_id": 4, "condition": "hieu_chuan", "person": "TV1"},
            "N1-02A_C01_hieu_chuan_TV2": {"task_id": 5, "condition": "hieu_chuan", "person": "TV2", "pushed_updated": t0},
        },
    )
    updates = {
        1: "2026-12-08T09:00:00.000000Z",  # cùng thời điểm, dạng REST "Z": chưa ai lưu
        2: "2026-12-08T09:59:30.000000Z",  # vừa lưu 30 giây trước: có thay đổi nhưng chưa đứng yên đủ lâu
        3: "2026-12-08T09:00:00Z",  # đúng bản đã kéo
        4: "2026-12-08T09:30:00Z",  # đã lưu, chưa kéo lần nào
    }
    st = {t["name"]: t for t in cvat_changes(cfg, updates, None, now)}
    assert st["N1-02A_C01_baseline_TV1"]["state"] == "chua_sua"
    assert st["N1-02A_C01_pilot_TV2"]["state"] == "co_thay_doi" and not st["N1-02A_C01_pilot_TV2"]["auto_ok"]
    assert st["N1-02A_C01_doi_chung_TV3"]["state"] == "moi_nhat"
    assert st["N1-02A_C01_hieu_chuan_TV1"]["state"] == "chua_keo" and st["N1-02A_C01_hieu_chuan_TV1"]["auto_ok"]
    assert st["N1-02A_C01_hieu_chuan_TV2"]["state"] == "khong_thay"
    # Phiên đang bấm giờ: không tự kéo về
    timer = {"active": True, "clip_id": "C01", "dieu_kien": "hieu_chuan", "nguoi": "TV1"}
    st = {t["name"]: t for t in cvat_changes(cfg, updates, timer, now)}
    assert st["N1-02A_C01_hieu_chuan_TV1"]["dang_bam_gio"] and not st["N1-02A_C01_hieu_chuan_TV1"]["auto_ok"]
    assert st["N1-02A_C01_pilot_TV2"]["idle_seconds"] == 30


# ------------------------------------------------------------------ bảng kết quả


def _session_row(cond, person, mota, edits, **kw):
    return {"clip_id": "C01", "nguoi": person, "dieu_kien": cond, "export": f"C01_{cond}_{person}.zip", "mota": mota, "idf1": mota,
            "num_switches": 1, "num_false_positives": 2, "num_misses": 3, "edits_total": edits, "co_gt": 1,
            "danh_gia_luc": "2099-01-01T00:00:00", **kw}


def test_results_hide_quality_until_session_logged_and_compare_pairs(tmp_path):
    cfg = _cfg(tmp_path)
    _write(tmp_path / "results" / "sessions.csv", [_session_row("baseline", "TV1", 0.8, 100), _session_row("pilot", "TV2", 0.79, 40, kf_kept_ratio=0.6)])
    ts = tmp_path / "logs" / "timesheet.csv"
    ts.parent.mkdir(parents=True)
    ts.write_text("clip_id,nguoi,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\nC01,TV1,baseline,2026-12-08 14:00,2026-12-08 14:40,0,1,\n", encoding="utf-8")

    res = results(cfg, TARGETS)
    by = {r["dieu_kien"]: r for r in res["rows"]}
    assert by["baseline"]["quality"]["mota"] == 0.8 and by["baseline"]["minutes"] == 40
    # Phiên sửa nháp chưa có dòng timesheet: ẩn điểm so với GT
    assert by["pilot"]["an_chat_luong"] and by["pilot"]["quality"] is None
    assert by["pilot"]["kf_kept_ratio"] == 0.6 and by["pilot"]["edits_total"] == 40
    assert res["pairs"] == 0 and res["checks"] == []
    assert not by["baseline"]["gt_viz"]  # C01: chưa xong mọi phiên → chưa xem GT

    with ts.open("a", encoding="utf-8") as fh:
        fh.write("C01,TV2,pilot,2026-12-08 15:00,2026-12-08 15:20,0,1,\n")
    res = results(cfg, TARGETS)
    p = next(r for r in res["rows"] if r["dieu_kien"] == "pilot")
    assert p["quality"]["mota"] == 0.79 and p["draft"] is not None
    assert p["vs_baseline"] == {"minutes_pct": -0.5, "edits_total_pct": -0.6, "mota_delta": -0.01, "idf1_delta": -0.01, "num_switches_delta": 0.0}
    assert res["pairs"] == 1 and all(c["ok"] for c in res["checks"])
    assert p["gt_viz"]  # mọi phiên trong phân công đã ghi xong

    # Đang bấm giờ một phiên → ẩn điểm của phiên đó
    timer = {"active": True, "clip_id": "C01", "dieu_kien": "pilot", "nguoi": "TV2"}
    p = next(r for r in results(cfg, TARGETS, timer)["rows"] if r["dieu_kien"] == "pilot")
    assert p["dang_bam_gio"] and p["quality"] is None


def test_results_lists_pushed_tasks_and_stale_evaluations(tmp_path):
    cfg = _cfg(tmp_path)
    _task_file(tmp_path, "C01", {"N1-02A_C01_pilot_TV2": {"task_id": 9, "url": "http://x/tasks/9/jobs/9", "condition": "pilot", "person": "TV2"}})
    _task_file(tmp_path, "U01", {"N1-02A_U01_nhap_TV1": {"task_id": 8, "condition": "nhap", "person": "TV1"}})
    res = results(cfg, TARGETS)
    rows = {r["key"]: r for r in res["rows"]}
    assert set(rows) == {"C01|baseline|TV1", "C01|pilot|TV2"}  # phiên trong phân công cũng có dòng
    assert rows["C01|baseline|TV1"]["chua_lam"]
    row = rows["C01|pilot|TV2"]
    assert not row["co_danh_gia"] and not row["chua_lam"] and row["task"]["url"].endswith("/9")
    assert [r["key"] for r in res["nhap"]] == ["U01|nhap|TV1"]
    # Kéo về bằng terminal mà chưa chấm: báo cần chấm lại
    _zip(_clip(), tmp_path / "exports" / "C01_pilot_TV2.zip")
    row = next(r for r in results(cfg, TARGETS)["rows"] if r["key"] == "C01|pilot|TV2")
    assert row["export"] == "C01_pilot_TV2.zip" and row["can_cham_lai"]


# ------------------------------------------------------------------ API


class FakeRunner:
    def __init__(self):
        self.started = []

    def start(self, title, commands, clip=None):
        self.started.append((title, commands, clip))
        outer = self

        class J:
            def to_dict(self, tail=None):
                return {"id": len(outer.started), "title": title, "status": "running"}

        return J()

    def current(self):
        return None

    def recent(self, n=10):
        return []

    def get(self, job_id):
        return None


def test_api_sync_commands_gt_gate_and_timer_stop_triggers_sync(tmp_path):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient

    from trackassist.ui.server import RunRequest, _commands, create_app

    cfg = _cfg(tmp_path)
    _, cmds = _commands(RunRequest(action="sync", clip="C01", condition="pilot", person="TV2"), cfg)
    assert cmds[0] == ["cvat", "pull", "--clip", "C01", "--condition", "pilot", "--person", "TV2"]
    assert cmds[1][:2] == ["eval", "--export"] and cmds[1][2].endswith("C01_pilot_TV2.zip")
    _, cmds = _commands(RunRequest(action="sync", clip="U01", condition="nhap", person="TV1"), cfg)
    assert cmds[1][2].replace("\\", "/").endswith("runs/U01/cvat_TV1.zip")

    runner = FakeRunner()
    client = TestClient(create_app(cfg, runner=runner))
    assert client.post("/api/run", json={"action": "viz_export", "clip": "C01", "condition": "pilot", "person": "TV2"}).status_code == 400
    assert client.post("/api/run", json={"action": "viz_gt", "clip": "C01"}).status_code == 400  # C01 chưa xong mọi phiên
    (tmp_path / "runs" / "C01" / "viz_gt.mp4").write_bytes(b"x")
    (tmp_path / "runs" / "C01" / "viz_C01_pilot_TV2.mp4").write_bytes(b"x")
    assert client.get("/files/C01/viz_gt.mp4").status_code == 403
    assert client.get("/files/C01/viz_C01_pilot_TV2.mp4").status_code == 200
    assert client.get("/files/C01/viz_..%2Fgt.mp4").status_code == 404

    # Kết thúc phiên: chưa có task CVAT → báo bỏ qua; có task → tự kéo về và chấm
    client.post("/api/timer/start", json={"clip_id": "C01", "nguoi": "TV1", "dieu_kien": "baseline"})
    r = client.post("/api/timer/stop", json={"xong": True}).json()
    assert "skipped" in r["sync"] and runner.started == []
    _task_file(tmp_path, "C01", {"N1-02A_C01_pilot_TV2": {"task_id": 9, "condition": "pilot", "person": "TV2"}})
    client.post("/api/timer/start", json={"clip_id": "C01", "nguoi": "TV2", "dieu_kien": "pilot"})
    r = client.post("/api/timer/stop", json={"xong": True}).json()
    assert r["sync"]["job"]["status"] == "running"
    (title, cmds, clip), = runner.started
    assert clip == "C01" and cmds[0][:2] == ["cvat", "pull"] and cmds[1][0] == "eval"

    res = client.get("/api/results").json()
    # Phiên 0 phút bị timesheet coi là lỗi (hiện ở mục cần kiểm lại); phiên có task CVAT vẫn có dòng.
    assert {r["key"] for r in res["rows"]} == {"C01|baseline|TV1", "C01|pilot|TV2"}
    assert len(res["timesheet_problems"]) == 2
    assert client.get("/report").status_code == 404


def test_practice_config_hides_and_refuses_measured_clips(tmp_path):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient

    from trackassist.ui.server import create_app

    cfg = _cfg(tmp_path)
    # Cấu hình luyện tập: danh sách clip chỉ có P01, nhưng runs/ vẫn có C01 (clip đo) và U01
    (tmp_path / "clips.csv").write_text("clip_id,video_id,frame_start,frame_end\nP01,v,0,2\n", encoding="utf-8")
    for c in ("P01", "U01"):
        (tmp_path / "runs" / c / "images").mkdir(parents=True)
    client = TestClient(create_app(cfg, runner=FakeRunner()))
    ov = client.get("/api/overview").json()
    assert [c["clip_id"] for c in ov["clips"]] == ["P01", "U01"] and ov["ui_build"]
    r = client.post("/api/run", json={"action": "cvat_push", "clip": "C01", "condition": "pilot", "person": "TV1"})
    assert r.status_code == 400 and "clip đo" in r.json()["detail"]
    r = client.post("/api/run", json={"action": "cvat_push", "clip": "P01", "condition": "pilot", "person": "TV1"})
    assert r.status_code == 200
