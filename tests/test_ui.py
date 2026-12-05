import json
import os
import time
from datetime import datetime, timedelta

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from trackassist.config import ROOT, load_config  # noqa: E402
from trackassist.eval.timesheet import read_timesheet  # noqa: E402
from trackassist.schema import Box, Clip, save_clip, track_from_dense  # noqa: E402
from trackassist.ui.jobs import JobRunner  # noqa: E402
from trackassist.ui.server import AddClip, RunRequest, _add_commands, _commands, create_app  # noqa: E402
from trackassist.ui.timer import SessionTimer, TimerError  # noqa: E402


class FakeClock:
    def __init__(self):
        self.t = datetime(2026, 12, 8, 14, 0, 0)

    def __call__(self):
        return self.t

    def add(self, **kw):
        self.t += timedelta(**kw)


def _timer(tmp_path, clk):
    return SessionTimer(tmp_path / "logs" / ".timer.json", tmp_path / "logs" / "timesheet.csv", now=clk)


def test_timer_counts_work_minus_pauses_and_survives_restart(tmp_path):
    clk = FakeClock()
    t = _timer(tmp_path, clk)
    t.start("C01", "TV1", "baseline")
    clk.add(minutes=20)
    t.pause()
    clk.add(minutes=5)
    t.resume()
    clk.add(minutes=22)
    st = t.state()
    assert st["work_seconds"] == 42 * 60 and st["pause_seconds"] == 5 * 60 and not st["paused"]

    t2 = _timer(tmp_path, clk)  # như khởi động lại máy chủ
    assert t2.state()["active"]
    row = t2.stop(True)
    assert row["phut_lam"] == 42.0 and not t2.state()["active"]
    sessions, problems = read_timesheet(tmp_path / "logs" / "timesheet.csv")
    assert problems == []
    assert [(s.clip_id, s.nguoi, s.dieu_kien, s.minutes, s.xong) for s in sessions] == [("C01", "TV1", "baseline", 42.0, True)]
    with pytest.raises(TimerError, match="đã có phiên"):
        t2.start("C01", "TV1", "baseline")


def test_timer_stop_while_paused_and_unfinished_needs_note(tmp_path):
    clk = FakeClock()
    t = _timer(tmp_path, clk)
    t.start("C05", "TV1", "baseline")
    clk.add(minutes=60)
    t.pause()
    clk.add(minutes=3)
    with pytest.raises(TimerError, match="ghi chú"):
        t.stop(False, "  ")
    row = t.stop(False, "còn track 7–9 ở frame 30–49")
    assert row["xong"] == "0" and row["phut_nghi"] == "3.00" and row["phut_lam"] == 60.0
    sessions, _ = read_timesheet(tmp_path / "logs" / "timesheet.csv")
    assert sessions[0].minutes == 60.0 and sessions[0].xong is False


def test_timer_rejects_bad_input(tmp_path):
    t = _timer(tmp_path, FakeClock())
    for args in (("C1", "TV1", "pilot"), ("C01", "", "pilot"), ("C01", "TV1", "sai")):
        with pytest.raises(TimerError):
            t.start(*args)
    with pytest.raises(TimerError):
        t.pause()


def _cfg(tmp_path):
    cfg = load_config()
    cfg["paths"] = {
        "runs": str(tmp_path / "runs"),
        "exports": str(tmp_path / "exports"),
        "results": str(tmp_path / "results"),
        "clips_csv": str(tmp_path / "clips.csv"),
        "phan_cong": str(tmp_path / "phan_cong.csv"),
        "timesheet": str(tmp_path / "logs" / "timesheet.csv"),
        "uploads": str(tmp_path / "uploads"),
    }
    (tmp_path / "clips.csv").write_text(
        "clip_id,video_id,frame_start,frame_end,n_tracks_gt,time_of_day,scene,ghi_chu\nC01,b1c66a42-6f7d68ca,0,49,12,day,city,\n",
        encoding="utf-8",
    )
    (tmp_path / "phan_cong.csv").write_text("clip_id,dieu_kien,nguoi\nC01,baseline,TV1\nC01,pilot,TV2\n", encoding="utf-8")
    out = tmp_path / "runs" / "C01"
    (out / "images").mkdir(parents=True)
    for f in range(3):
        (out / "images" / f"{f:06d}.jpg").write_bytes(b"x")
    clip = Clip("C01", 1280, 720, 3, [track_from_dense(1, "car", {f: Box(f, 10, 10, 50, 50) for f in range(3)}, 3)])
    save_clip(clip, out / "gt.json")
    save_clip(clip, out / "raw.json")
    save_clip(clip, out / "pre.json")
    old = time.time() - 100
    os.utime(out / "pre.json", (old, old))  # pre.json cũ hơn raw.json → bước Dọn dẹp thành "cũ"
    return cfg


def test_overview_reports_step_states_and_plan(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    ov = client.get("/api/overview").json()
    (c,) = ov["clips"]
    assert {s["key"]: s["state"] for s in c["steps"]} == {"prepare": "done", "track": "done", "refine": "stale", "qc": "missing"}
    (tmp_path / "runs" / "C01" / "review.csv").write_text("clip_id,severity\n", encoding="utf-8")
    steps = client.get("/api/overview").json()["clips"][0]["steps"]
    assert steps[3]["state"] == "stale"  # QC mới hơn pre.json nhưng pre.json đã cũ
    assert c["steps"][0]["detail"] == "3 ảnh, 1 track GT"
    assert c["plan"] == [{"dieu_kien": "baseline", "nguoi": "TV1"}, {"dieu_kien": "pilot", "nguoi": "TV2"}]
    assert ov["people"] == ["TV1", "TV2"]


def test_run_commands_are_whitelisted(tmp_path):
    cfg = _cfg(tmp_path)
    title, cmds = _commands(RunRequest(action="rest", clip="C01"), cfg)
    assert cmds == [["refine", "C01"], ["qc", "C01"]]
    assert _commands(RunRequest(action="cvat_push", clip="C01", condition="pilot", person="TV2"), cfg)[1] == [
        ["cvat", "push", "--clip", "C01", "--condition", "pilot", "--person", "TV2"]
    ]
    client = TestClient(create_app(cfg))
    for body in ({"action": "rm"}, {"action": "track", "clip": "C01;del"}, {"action": "cvat_push", "clip": "C01", "condition": "x", "person": "TV1"}):
        r = client.post("/api/run", json=body)
        assert r.status_code == 400, body


def test_timer_api_and_plan_warning(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    r = client.post("/api/timer/start", json={"clip_id": "C01", "nguoi": "TV2", "dieu_kien": "baseline"})
    assert r.status_code == 200 and "warning" in r.json()  # TV2 không gán tay C01
    assert client.post("/api/timer/start", json={"clip_id": "C01", "nguoi": "TV1", "dieu_kien": "baseline"}).status_code == 400
    assert client.post("/api/timer/stop", json={"xong": False, "ghi_chu": ""}).status_code == 400
    assert client.post("/api/timer/cancel").json()["active"] is False
    r = client.post("/api/timer/start", json={"clip_id": "C01", "nguoi": "TV1", "dieu_kien": "baseline"})
    assert r.status_code == 200 and "warning" not in r.json()
    assert client.post("/api/timer/stop", json={"xong": True}).status_code == 200
    rows = client.get("/api/timesheet").json()["rows"]
    assert [(x["clip_id"], x["nguoi"], x["dieu_kien"], x["xong"]) for x in rows] == [("C01", "TV1", "baseline", "1")]


def test_files_only_whitelisted(tmp_path):
    cfg = _cfg(tmp_path)
    client = TestClient(create_app(cfg))
    assert client.get("/files/C01/timeline.html").status_code == 404
    (tmp_path / "runs" / "C01" / "timeline.html").write_text("<p>ok</p>", encoding="utf-8")
    r = client.get("/files/C01/timeline.html")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    assert client.get("/files/C01/gt.json").status_code == 404
    assert client.get("/files/C01/..%2F..%2Fclips.csv").status_code == 404
    assert client.get("/").status_code == 200


def test_job_runner_runs_cli_and_refuses_second_job(tmp_path):
    cfg_path = tmp_path / "cfg.yaml"
    cfg_path.write_text(json.dumps({"paths": {"runs": str(tmp_path / "runs")}}), encoding="utf-8")
    runner = JobRunner(ROOT, str(cfg_path))
    job = runner.start("demo", [["demo"]])
    with pytest.raises(RuntimeError, match="Đang chạy"):
        runner.start("demo 2", [["demo"]])
    deadline = time.time() + 120
    while job.status == "running" and time.time() < deadline:
        time.sleep(0.2)
    assert job.status == "ok", job.to_dict()["log"]
    assert "GT:" in job.to_dict()["log"]
    assert (tmp_path / "runs" / "demo" / "pre.xml").is_file()


def test_user_clip_status_and_cvat_links(tmp_path):
    cfg = _cfg(tmp_path)
    out = tmp_path / "runs" / "U01"
    (out / "images").mkdir(parents=True)
    for f in range(4):
        (out / "images" / f"{f:06d}.jpg").write_bytes(b"x")
    (out / "source.json").write_text(json.dumps({"kind": "video", "name": "Ngã tư", "source": "a.mp4", "frames": 4}), encoding="utf-8")
    (out / "cvat_tasks.json").write_text(
        json.dumps({"N1-02A_U01_nhap_TV1": {"url": "http://localhost:8080/tasks/7/jobs/9", "condition": "nhap", "person": "TV1"}}),
        encoding="utf-8",
    )
    ov = TestClient(create_app(cfg)).get("/api/overview").json()
    u = next(c for c in ov["clips"] if c["clip_id"] == "U01")
    assert u["user"] is True and u["source"]["name"] == "Ngã tư"
    assert u["steps"][0] == {"key": "prepare", "label": "Chuẩn bị", "state": "done", "detail": "4 ảnh, chưa có GT"}
    assert u["cvat"] == [{"name": "N1-02A_U01_nhap_TV1", "url": "http://localhost:8080/tasks/7/jobs/9", "condition": "nhap", "person": "TV1"}]


def test_upload_saves_file_with_safe_name(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    r = client.post("/api/upload", params={"name": "../Ngã tư 1.MP4"}, content=b"abc")
    assert r.status_code == 200, r.text
    saved = tmp_path / "uploads" / r.json()["upload"]
    assert saved.read_bytes() == b"abc" and saved.parent == tmp_path / "uploads" and saved.suffix == ".mp4"
    assert client.post("/api/upload", params={"name": "a.exe"}, content=b"x").status_code == 400
    assert client.post("/api/upload", params={"name": "a.zip"}, content=b"").status_code == 400
    assert client.post("/api/clips/add", json={"upload": "../clips.csv"}).status_code == 400


def test_add_commands_chain_import_tool_and_draft_push(tmp_path):
    path = tmp_path / "v.mp4"
    title, cmds = _add_commands(AddClip(upload="v.mp4", name="  Ngã   tư ", duration=8, fps=5, person="TV1"), "U03", path)
    assert cmds == [
        ["import", str(path), "--clip", "U03", "--start", "0", "--name", "Ngã tư", "--duration", "8", "--fps", "5"],
        ["track", "U03"],
        ["refine", "U03"],
        ["qc", "U03"],
        ["cvat", "push", "--clip", "U03", "--condition", "nhap", "--person", "TV1"],
    ]
    assert "đẩy lên CVAT" in title
    assert _add_commands(AddClip(upload="v.mp4", auto=False), "U03", path)[1] == [["import", str(path), "--clip", "U03", "--start", "0"]]
    for bad in (AddClip(upload="v.mp4", person=None), AddClip(upload="v.mp4", auto=False, duration=0), AddClip(upload="v.mp4", auto=False, fps=99)):
        with pytest.raises(Exception, match="400|Bạn là|độ dài|fps"):
            _add_commands(bad, "U03", path)


def test_draft_push_only_for_unmeasured_clips_and_delete_user_clip(tmp_path):
    cfg = _cfg(tmp_path)
    assert _commands(RunRequest(action="cvat_push", clip="U01", condition="nhap", person="TV1"), cfg)[1][0][-3:] == ["nhap", "--person", "TV1"]
    client = TestClient(create_app(cfg))
    assert client.post("/api/run", json={"action": "cvat_push", "clip": "C01", "condition": "nhap", "person": "TV1"}).status_code == 400
    (tmp_path / "runs" / "U01" / "images").mkdir(parents=True)
    assert client.delete("/api/clips/C01").status_code == 400
    assert client.delete("/api/clips/U01").status_code == 200
    assert not (tmp_path / "runs" / "U01").exists()
    assert client.delete("/api/clips/U01").status_code == 404
