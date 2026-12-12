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
    t.start("C01", "baseline")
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
    assert [(s.clip_id, s.dieu_kien, s.minutes, s.xong) for s in sessions] == [("C01", "baseline", 42.0, True)]
    with pytest.raises(TimerError, match="đã có phiên"):
        t2.start("C01", "baseline")


def test_timer_stop_while_paused_and_unfinished_needs_note(tmp_path):
    clk = FakeClock()
    t = _timer(tmp_path, clk)
    t.start("C05", "baseline")
    clk.add(minutes=60)
    t.pause()
    clk.add(minutes=3)
    with pytest.raises(TimerError, match="ghi chú"):
        t.stop(False, "  ")
    row = t.stop(False, "còn track 7–9 ở frame 30–49")
    assert row["xong"] == "0" and row["phut_nghi"] == "3.00" and row["phut_lam"] == 60.0
    sessions, _ = read_timesheet(tmp_path / "logs" / "timesheet.csv")
    assert sessions[0].minutes == 60.0 and sessions[0].xong is False


def test_timer_reopen_adds_up_minutes_and_keeps_one_row(tmp_path):
    clk = FakeClock()
    t = _timer(tmp_path, clk)
    ts = tmp_path / "logs" / "timesheet.csv"
    t.start("P01", "pilot")
    clk.add(minutes=10)
    t.pause()
    clk.add(minutes=2)
    t.resume()
    clk.add(minutes=5)
    assert t.stop(True, "lần đầu")["phut_lam"] == 15.0
    with pytest.raises(TimerError, match="Sửa tay file"):
        t.start("P01", "pilot")

    clk.add(hours=3)  # nghỉ giữa hai lần: không tính
    st = t.reopen("P01", "pilot")
    assert st["lan"] == 2 and st["work_seconds"] == 15 * 60
    assert read_timesheet(ts)[0] == []  # dòng cũ được lấy ra trong lúc làm tiếp
    clk.add(minutes=4)
    row = t.stop(False, "còn track 9")
    assert row["phut_lam"] == 19.0 and row["lan"] == 2 and row["ghi_chu"] == "lần đầu; còn track 9 [lần 2]"
    sessions, problems = read_timesheet(ts)
    assert problems == [] and [(s.minutes, s.xong) for s in sessions] == [(19.0, False)]

    clk.add(minutes=30)
    assert t.reopen("P01", "pilot")["lan"] == 3
    clk.add(minutes=7)
    t.cancel()  # bỏ lần 3: phiên giữ nguyên như sau lần 2
    sessions, _ = read_timesheet(ts)
    assert [(s.minutes, s.ghi_chu) for s in sessions] == [(19.0, "lần đầu; còn track 9 [lần 2]")]

    t.start("C01", "pilot")
    clk.add(minutes=3)
    t.stop(True)
    with pytest.raises(TimerError, match="clip đo"):
        t.reopen("C01", "pilot")
    with pytest.raises(TimerError, match="chưa có phiên"):
        t.reopen("P02", "pilot")


def test_timer_rejects_bad_input(tmp_path):
    t = _timer(tmp_path, FakeClock())
    for args in (("C1", "pilot"), ("C01", "sai"), ("", "pilot")):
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
    (tmp_path / "phan_cong.csv").write_text("clip_id,dieu_kien\nC01,baseline\nC01,pilot\n", encoding="utf-8")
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


def _tasks(out, tasks):
    out.mkdir(parents=True, exist_ok=True)
    (out / "cvat_tasks.json").write_text(json.dumps(tasks), encoding="utf-8")


def test_cvat_job_maps_job_to_session_and_guards_measured_clips(tmp_path):
    cfg = _cfg(tmp_path)
    cfg["ui"] = {"extension_thu": True}  # thử nhánh chặn; mặc định từ 09/12 là False
    review = "clip_id,track_id,label,frame_start,frame_end,rule,severity,message\n"
    _tasks(tmp_path / "runs" / "C01", {
        "N1-02A_C01_pilot": {"task_id": 5, "job_id": 6, "url": "http://localhost:8080/tasks/5/jobs/6", "condition": "pilot"},
    })
    (tmp_path / "runs" / "C01" / "review.csv").write_text(review + 'C01,1,car,0,2,box_nhay,cao,"lệch, đổi ID"\n', encoding="utf-8")
    p01 = tmp_path / "runs" / "P01"
    _tasks(p01, {
        "N1-02A_P01_pilot": {"task_id": 7, "job_id": 8, "condition": "pilot"},
        # bản ghi cũ không có job_id: lấy từ url
        "N1-02A_P01_baseline": {"url": "http://localhost:8080/tasks/9/jobs/10", "condition": "baseline"},
    })
    (p01 / "review.csv").write_text(review + "P01,3,car,4,9,khuat_dai,vua,track vắng\n", encoding="utf-8")
    _tasks(tmp_path / "runs" / "U01", {"N1-02A_U01_nhap": {"job_id": 11, "condition": "nhap"}})
    client = TestClient(create_app(cfg))

    c01 = client.get("/api/cvat/job/6").json()
    assert (c01["clip_id"], c01["condition"], c01["measured"]) == ("C01", "pilot", True)
    assert c01["extension_allowed"] is False and c01["can_time"] is False and c01["review"] is None

    p = client.get("/api/cvat/job/8").json()
    assert p["task_name"] == "N1-02A_P01_pilot" and p["extension_allowed"] and p["can_time"]
    assert [(r["track_id"], r["frame_start"], r["rule"]) for r in p["review"]] == [("3", "4", "khuat_dai")]

    b = client.get("/api/cvat/job/10").json()
    assert (b["clip_id"], b["condition"], b["can_time"], b["review"]) == ("P01", "baseline", True, None)
    u = client.get("/api/cvat/job/11").json()
    assert u["can_time"] is False and u["review"] is None  # chưa có review.csv, nhap không bấm giờ
    assert client.get("/api/cvat/job/99").status_code == 404

    cfg["ui"] = {"extension_thu": False}  # mặc định từ 09/12
    c01 = TestClient(create_app(cfg)).get("/api/cvat/job/6").json()
    assert c01["extension_allowed"] and c01["can_time"] and c01["review"][0]["message"] == "lệch, đổi ID"


def test_cvat_job_result_and_sync_follow_result_tab_rules(tmp_path):
    cfg = _cfg(tmp_path)
    cfg["ui"] = {"extension_thu": True}  # thử nhánh chặn; mặc định từ 09/12 là False
    _tasks(tmp_path / "runs" / "P01", {
        "N1-02A_P01_pilot": {"task_id": 7, "job_id": 8, "condition": "pilot"},
        "N1-02A_P01_baseline": {"task_id": 9, "job_id": 9, "condition": "baseline"},
    })
    _tasks(tmp_path / "runs" / "C01", {"N1-02A_C01_pilot": {"task_id": 5, "job_id": 6, "condition": "pilot"}})
    res = tmp_path / "results"
    res.mkdir()
    head = "clip_id,dieu_kien,mota,idf1,num_switches,num_false_positives,num_misses,motp,edits_kf_added,edits_total,kf_kept_ratio,co_gt,danh_gia_luc\n"
    (res / "sessions.csv").write_text(
        head
        + "P01,pilot,0.7,0.6,1,3,4,0.2,5,12,0.8,1,2026-12-08T10:00:00\n"
        + "C01,pilot,0.5,0.5,2,1,1,0.3,2,9,0.7,1,2026-12-08T10:00:00\n",
        encoding="utf-8",
    )
    logs = tmp_path / "logs"
    logs.mkdir()
    (logs / "timesheet.csv").write_text(
        "clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\n"
        "P01,pilot,2026-12-08 09:00:00,2026-12-08 09:20:00,0,1,\n"
        "C01,pilot,2026-12-08 09:00:00,2026-12-08 09:30:00,0,1,\n",
        encoding="utf-8",
    )
    runner = _NoRun()
    client = TestClient(create_app(cfg, runner=runner))

    r = client.get("/api/cvat/job/8/result").json()["row"]
    assert (r["minutes"], r["edits_total"], r["kf_kept_ratio"], r["xong"]) == (20.0, 12.0, 0.8, True)
    assert r["quality"]["mota"] == 0.7 and r["quality"]["iou_mean"] == 0.8 and r["edits"]["kf_added"] == 5.0
    b = client.get("/api/cvat/job/9/result").json()["row"]
    assert b["co_danh_gia"] is False and b["quality"] is None

    assert client.post("/api/cvat/job/8/sync").status_code == 200
    assert runner.started[-1][0][:2] == ["cvat", "pull"]
    client.post("/api/timer/start", json={"clip_id": "P01", "dieu_kien": "baseline"})
    # Bấm giờ làm P01 vào bảng phân công nên P01 thành clip đo: khi cờ thử extension bật thì bị chặn hẳn.
    assert client.post("/api/cvat/job/9/sync").status_code == 403
    cfg.setdefault("ui", {})["extension_thu"] = False
    r = client.post("/api/cvat/job/9/sync")
    assert r.status_code == 400 and "đang bấm giờ" in r.json()["detail"]
    hidden = client.get("/api/cvat/job/9/result").json()["row"]
    assert hidden["dang_bam_gio"] is True
    cfg["ui"]["extension_thu"] = True

    assert client.get("/api/cvat/job/6/result").status_code == 403  # clip đo, extension_thu bật
    assert client.post("/api/cvat/job/6/sync").status_code == 403
    cfg["ui"] = {"extension_thu": False}
    c = TestClient(create_app(cfg, runner=runner)).get("/api/cvat/job/6/result").json()["row"]
    # C01 baseline (trong phân công) chưa làm: chưa được thấy điểm của phiên sửa nháp
    assert c["quality"] is None and c["an_chat_luong"] and c["an_ly_do"] == "cho_phien_khac" and c["edits_total"] == 9.0


def test_overview_reports_step_states_and_plan(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    ov = client.get("/api/overview").json()
    (c,) = ov["clips"]
    assert {s["key"]: s["state"] for s in c["steps"]} == {"prepare": "done", "track": "done", "refine": "stale", "qc": "missing"}
    (tmp_path / "runs" / "C01" / "review.csv").write_text("clip_id,severity\n", encoding="utf-8")
    steps = client.get("/api/overview").json()["clips"][0]["steps"]
    assert steps[3]["state"] == "stale"  # QC mới hơn pre.json nhưng pre.json đã cũ
    assert c["steps"][0]["detail"] == "3 ảnh, 1 track GT"
    assert c["plan"] == [{"dieu_kien": "baseline"}, {"dieu_kien": "pilot"}]
    assert ov["plan"] == [{"clip_id": "C01", "dieu_kien": "baseline"}, {"clip_id": "C01", "dieu_kien": "pilot"}]
    assert "people" not in ov


def test_run_commands_are_whitelisted(tmp_path):
    cfg = _cfg(tmp_path)
    title, cmds = _commands(RunRequest(action="rest", clip="C01"), cfg)
    assert cmds == [["refine", "C01"], ["qc", "C01"]]
    assert _commands(RunRequest(action="cvat_push", clip="C01", condition="pilot"), cfg)[1] == [
        ["cvat", "push", "--clip", "C01", "--condition", "pilot"]
    ]
    client = TestClient(create_app(cfg))
    for body in ({"action": "rm"}, {"action": "track", "clip": "C01;del"}, {"action": "cvat_push", "clip": "C01", "condition": "x"}):
        r = client.post("/api/run", json=body)
        assert r.status_code == 400, body


def test_timer_api_adds_missing_session_to_plan(tmp_path):
    cfg = _cfg(tmp_path)
    (tmp_path / "phan_cong.csv").write_text("clip_id,dieu_kien\nC01,baseline\n", encoding="utf-8")
    client = TestClient(create_app(cfg))
    # C01 là clip đo: chỉ có gán tay / sửa nháp, không có đối chứng (đối chứng là K..)
    r = client.post("/api/timer/start", json={"clip_id": "C01", "dieu_kien": "doi_chung"})
    assert r.status_code == 400 and "C01 chỉ có phiên" in r.json()["detail"]
    r = client.post("/api/timer/start", json={"clip_id": "C01", "dieu_kien": "pilot"})
    assert r.status_code == 200 and r.json()["plan_added"] and "warning" not in r.json()
    assert (tmp_path / "phan_cong.csv").read_text(encoding="utf-8").splitlines()[-1] == "C01,pilot"
    assert client.post("/api/timer/start", json={"clip_id": "C01", "dieu_kien": "baseline"}).status_code == 400
    assert client.post("/api/timer/stop", json={"xong": False, "ghi_chu": ""}).status_code == 400
    assert client.post("/api/timer/cancel").json()["active"] is False
    r = client.post("/api/timer/start", json={"clip_id": "C01", "dieu_kien": "baseline"})
    assert r.status_code == 200 and "warning" not in r.json() and "plan_added" not in r.json()
    assert client.post("/api/timer/stop", json={"xong": True}).status_code == 200
    rows = client.get("/api/timesheet").json()["rows"]
    assert [(x["clip_id"], x["dieu_kien"], x["xong"]) for x in rows] == [("C01", "baseline", "1")]
    assert "nguoi" not in rows[0]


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
    assert (job.to_dict()["step_no"], job.to_dict()["n_steps"]) == (1, 1)
    assert (tmp_path / "runs" / "demo" / "pre.xml").is_file()


def test_user_clip_status_and_cvat_links(tmp_path):
    cfg = _cfg(tmp_path)
    out = tmp_path / "runs" / "U01"
    (out / "images").mkdir(parents=True)
    for f in range(4):
        (out / "images" / f"{f:06d}.jpg").write_bytes(b"x")
    (out / "source.json").write_text(json.dumps({"kind": "video", "name": "Ngã tư", "source": "a.mp4", "frames": 4}), encoding="utf-8")
    (out / "cvat_tasks.json").write_text(
        json.dumps({"N1-02A_U01_nhap": {"url": "http://localhost:8080/tasks/7/jobs/9", "condition": "nhap"}}),
        encoding="utf-8",
    )
    ov = TestClient(create_app(cfg)).get("/api/overview").json()
    u = next(c for c in ov["clips"] if c["clip_id"] == "U01")
    assert u["user"] is True and u["source"]["name"] == "Ngã tư"
    assert u["steps"][0] == {"key": "prepare", "label": "Chuẩn bị", "state": "done", "detail": "4 ảnh, chưa có GT"}
    assert u["cvat"] == [{"name": "N1-02A_U01_nhap", "url": "http://localhost:8080/tasks/7/jobs/9", "condition": "nhap"}]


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
    title, cmds = _add_commands(AddClip(upload="v.mp4", name="  Ngã   tư ", duration=8, fps=5), "U03", path)
    assert cmds == [
        ["import", str(path), "--clip", "U03", "--start", "0", "--name", "Ngã tư", "--duration", "8", "--fps", "5"],
        ["track", "U03"],
        ["refine", "U03"],
        ["qc", "U03"],
        ["cvat", "push", "--clip", "U03", "--condition", "nhap"],
    ]
    assert "đẩy lên CVAT" in title
    assert _add_commands(AddClip(upload="v.mp4", auto=False), "U03", path)[1] == [["import", str(path), "--clip", "U03", "--start", "0"]]
    for bad in (AddClip(upload="v.mp4", auto=False, duration=0), AddClip(upload="v.mp4", auto=False, fps=99)):
        with pytest.raises(Exception, match="400|Bạn là|độ dài|fps"):
            _add_commands(bad, "U03", path)


def test_draft_push_only_for_unmeasured_clips_and_delete_user_clip(tmp_path):
    cfg = _cfg(tmp_path)
    assert _commands(RunRequest(action="cvat_push", clip="U01", condition="nhap"), cfg)[1][0][-2:] == ["--condition", "nhap"]
    client = TestClient(create_app(cfg))
    assert client.post("/api/run", json={"action": "cvat_push", "clip": "C01", "condition": "nhap"}).status_code == 400
    (tmp_path / "runs" / "U01" / "images").mkdir(parents=True)
    assert client.delete("/api/clips/C01").status_code == 400
    assert client.delete("/api/clips/U01").status_code == 200
    assert not (tmp_path / "runs" / "U01").exists()
    assert client.delete("/api/clips/U01").status_code == 404


class _NoRun:
    def __init__(self):
        self.started = []

    def start(self, title, commands, clip=None):
        self.started.append(commands)

        class J:
            def to_dict(self, tail=None):
                return {"id": 1, "title": title, "status": "running"}

        return J()

    def current(self):
        return None


def test_upload_photo_folder_keeps_order_and_adds_clip(tmp_path):
    cv2 = pytest.importorskip("cv2")
    import numpy as np

    from trackassist.io.media import extract_images

    runner = _NoRun()
    client = TestClient(create_app(_cfg(tmp_path), runner=runner))
    box = client.post("/api/upload/folder", params={"name": "b1c66a42-6f7d68ca"}).json()["upload"]
    assert (tmp_path / "uploads" / box).is_dir()
    # Trình duyệt gửi kèm số thứ tự: ảnh "-0000010" đứng sau "-0000002" dù gửi trước.
    for i, (name, val) in enumerate([("b1c66a42-6f7d68ca-0000002.jpg", 50), ("b1c66a42-6f7d68ca-0000010.jpg", 200)]):
        ok, buf = cv2.imencode(".jpg", np.full((8, 16, 3), val, np.uint8))
        r = client.post("/api/upload", params={"name": name, "folder": box, "index": i}, content=buf.tobytes())
        assert r.status_code == 200, r.text
    info = extract_images(tmp_path / "uploads" / box, tmp_path / "out")
    assert info["frames"] == 2 and (info["width"], info["height"]) == (16, 8)
    assert cv2.imread(str(tmp_path / "out" / "000000.jpg")).mean() < 100  # ảnh index 0 lên trước

    r = client.post("/api/clips/add", json={"upload": box, "auto": False, "max_frames": 200})
    assert r.status_code == 200, r.text
    assert runner.started[0][0][:2] == ["import", str(tmp_path / "uploads" / box)]
    # Chặn: không phải ảnh, thiếu số thứ tự, thư mục lạ, tên ".." (ra ngoài uploads/)
    jpg = {"name": "a.jpg", "folder": box}
    assert client.post("/api/upload", params={"name": "a.mp4", "folder": box, "index": 3}, content=b"x").status_code == 400
    assert client.post("/api/upload", params=jpg, content=b"x").status_code == 400
    assert client.post("/api/upload", params={**jpg, "folder": "khong-co", "index": 3}, content=b"x").status_code == 400
    assert client.post("/api/upload", params={**jpg, "folder": "..", "index": 3}, content=b"x").status_code == 400
    assert client.post("/api/clips/add", json={"upload": ".."}).status_code == 400
    empty = client.post("/api/upload/folder", params={"name": "rong"}).json()["upload"]
    assert client.post("/api/clips/add", json={"upload": empty}).status_code == 400


def test_plan_add_and_remove_sessions(tmp_path):
    cfg = _cfg(tmp_path)
    plan = tmp_path / "phan_cong.csv"
    plan.write_text("clip_id,dieu_kien,nguoi\nC01,baseline,TV1\n", encoding="utf-8")  # file cũ còn cột nguoi
    (tmp_path / "runs" / "U02" / "images").mkdir(parents=True)  # clip tự thêm
    client = TestClient(create_app(cfg))
    assert client.post("/api/plan", json={"clip_id": "u02", "dieu_kien": "pilot"}).status_code == 200
    assert client.post("/api/plan", json={"clip_id": "U02", "dieu_kien": "pilot"}).status_code == 400  # đã có
    assert client.post("/api/plan", json={"clip_id": "C09", "dieu_kien": "pilot"}).status_code == 400  # không có clip
    assert client.post("/api/plan", json={"clip_id": "U02", "dieu_kien": "sai"}).status_code == 400
    assert client.post("/api/plan", json={"clip_id": "U02", "dieu_kien": "hieu_chuan"}).status_code == 400  # chỉ C00
    assert plan.read_text(encoding="utf-8").splitlines() == ["clip_id,dieu_kien,nguoi", "C01,baseline,TV1", "U02,pilot,"]
    ov = client.get("/api/overview").json()
    assert {"clip_id": "U02", "dieu_kien": "pilot"} in ov["plan"]
    assert next(c for c in ov["clips"] if c["clip_id"] == "U02")["plan"] == [{"dieu_kien": "pilot"}]
    # Phiên đã bấm giờ xong thì không bỏ được; phiên chưa làm thì bỏ được.
    client.post("/api/timer/start", json={"clip_id": "C01", "dieu_kien": "baseline"})
    assert client.post("/api/plan/remove", json={"clip_id": "C01", "dieu_kien": "baseline"}).status_code == 400  # đang bấm giờ
    client.post("/api/timer/cancel")
    assert client.post("/api/plan/remove", json={"clip_id": "U02", "dieu_kien": "pilot"}).status_code == 200
    assert client.post("/api/plan/remove", json={"clip_id": "U02", "dieu_kien": "pilot"}).status_code == 400
    assert plan.read_text(encoding="utf-8").splitlines() == ["clip_id,dieu_kien,nguoi", "C01,baseline,TV1"]


def test_clip_in_phan_cong_is_measured(tmp_path):
    """Thiết kế đo lấy theo bảng phân công: P01 trong phan_cong thì không xem GT, không Sửa tiếp."""
    from trackassist.config import is_measured_clip
    from trackassist.ui.timer import SessionTimer, TimerError

    cfg = _cfg(tmp_path)
    (tmp_path / "phan_cong.csv").write_text("clip_id,dieu_kien\nP01,baseline\nP01,pilot\n", encoding="utf-8")
    assert is_measured_clip("P01", cfg) and is_measured_clip("C05", cfg) and not is_measured_clip("U01", cfg)
    ts = tmp_path / "ts.csv"
    ts.write_text("clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\nP01,pilot,2026-12-08 09:00:00,2026-12-08 09:20:00,0,1,\n", encoding="utf-8")
    t = SessionTimer(tmp_path / ".timer.json", ts, measured=lambda c: is_measured_clip(c, cfg))
    with pytest.raises(TimerError):
        t.reopen("P01", "pilot")


def test_default_config_lets_extension_time_measured_clips():
    """Từ 09/12/2026 extension bấm giờ được cả trên clip đo (ui.extension_thu: false)."""
    assert load_config()["ui"]["extension_thu"] is False


EXT_CSV = """\ufeffclip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu
C01,baseline,2026-12-13 08:00:00,2026-12-13 08:30:00,2.50,1,"xong, ok"
C01,pilot,2026-12-13 09:00:00,2026-12-13 09:12:00,0.00,1,
C01,doi_chung,2026-12-13 10:00:00,2026-12-13 10:12:00,0.00,1,
C02,baseline,2026-12-13 11:00:00,2026-12-13 11:00:00,0.00,1,
"""


def test_import_extension_sessions_skips_known_and_bad_rows(tmp_path):
    cfg = _cfg(tmp_path)
    client = TestClient(create_app(cfg))
    r = client.post("/api/timesheet/import", json={"text": EXT_CSV}).json()
    assert r["added"] == ["C01 baseline", "C01 pilot"] and r["skipped"] == []
    assert len(r["problems"]) == 2  # C01 không có đối chứng; C02 dài 0 phút
    sessions, problems = read_timesheet(tmp_path / "logs" / "timesheet.csv")
    assert problems == [] and [(s.dieu_kien, s.minutes, s.ghi_chu) for s in sessions] == [("baseline", 27.5, "xong, ok"), ("pilot", 12.0, "")]
    again = client.post("/api/timesheet/import", json={"text": EXT_CSV}).json()
    assert again["added"] == [] and again["skipped"] == ["C01 baseline", "C01 pilot"]
    assert len(read_timesheet(tmp_path / "logs" / "timesheet.csv")[0]) == 2
    assert client.post("/api/timesheet/import", json={"text": "a,b\n1,2\n"}).status_code == 400
