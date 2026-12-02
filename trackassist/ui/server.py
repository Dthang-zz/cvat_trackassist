"""Giao diện web cục bộ của trackassist (lệnh ``trackassist ui``).

Máy chủ FastAPI chỉ nghe ở 127.0.0.1. Nút trên trang gọi đúng các lệnh
``trackassist`` như khi gõ ở terminal (chạy trong tiến trình con), nên kết quả
và file ``run_*.json`` giống hệt nhau. Chỉ các lệnh trong ``_commands`` được chạy.
"""

from __future__ import annotations

import csv
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ..cli import _p, clip_dir
from ..config import ROOT
from ..eval.timesheet import CONDITIONS, read_timesheet
from .jobs import JobRunner
from .status import OPENABLE, clip_status, overview
from .timer import CLIP_RE, PERSON_RE, SessionTimer, TimerError

STATIC = Path(__file__).parent / "static"
VIZ_STAGES = ("raw", "cleaned", "pre")


class RunRequest(BaseModel):
    action: str
    clip: str | None = None
    condition: str | None = None
    person: str | None = None
    stage: str | None = None


class TimerStart(BaseModel):
    clip_id: str
    nguoi: str
    dieu_kien: str


class TimerStop(BaseModel):
    xong: bool
    ghi_chu: str = ""


def _bad(msg: str) -> HTTPException:
    return HTTPException(status_code=400, detail=msg)


def _commands(req: RunRequest, cfg: dict) -> tuple[str, list[list[str]]]:
    a, clip = req.action, (req.clip or "").strip()
    if a in ("stats", "eval", "report"):
        names = {"stats": "Thống kê nhãn BDD100K", "eval": "Đánh giá mọi file export", "report": "Lập báo cáo"}
        return names[a], [[a]]
    if not CLIP_RE.match(clip):
        raise _bad("Chọn một clip (mã dạng C01, T01).")
    if a == "prepare":
        return f"Chuẩn bị {clip}", [["prepare", "--clip", clip]]
    if a in ("track", "refine", "qc"):
        return f"{a} {clip}", [[a, clip]]
    if a == "rest":
        st = clip_status(cfg, clip, None, [], [], [])["steps"]
        todo = [s["key"] for s in st]
        first = next((i for i, s in enumerate(st) if s["state"] != "done"), None)
        if first is None:
            raise _bad(f"{clip} đã chạy đủ các bước. Bấm vào từng bước nếu muốn chạy lại.")
        cmds = [["prepare", "--clip", clip] if k == "prepare" else [k, clip] for k in todo[first:]]
        return f"Chạy tiếp {clip}: " + " → ".join(c[0] for c in cmds), cmds
    if a == "viz":
        stage = req.stage or "pre"
        if stage not in VIZ_STAGES:
            raise _bad(f"Bước vẽ phải là một trong {', '.join(VIZ_STAGES)}.")
        return f"Vẽ video {stage} {clip}", [["viz", clip, "--stage", stage]]
    if a == "eval_machine":
        return f"Đo các bước của tool trên {clip}", [["eval", "--machine", "--clip", clip]]
    if a in ("cvat_push", "cvat_pull"):
        cond, person = (req.condition or "").strip(), (req.person or "").strip()
        if cond not in CONDITIONS:
            raise _bad("Chọn điều kiện của phiên.")
        if not PERSON_RE.match(person):
            raise _bad("Chọn người làm phiên.")
        verb = "push" if a == "cvat_push" else "pull"
        title = f"{'Đẩy' if verb == 'push' else 'Kéo về'} {clip} {cond} {person}"
        return title, [["cvat", verb, "--clip", clip, "--condition", cond, "--person", person]]
    raise _bad(f"Không có thao tác {a!r}.")


def create_app(cfg: dict, config_path: str | None = None) -> FastAPI:
    app = FastAPI(title="trackassist", docs_url=None, redoc_url=None)
    runner = JobRunner(ROOT, config_path)

    @app.middleware("http")
    async def revalidate_static(request, call_next):
        # Sau khi git pull, trình duyệt phải lấy app.js/app.css mới chứ không dùng bản cũ trong cache.
        resp = await call_next(request)
        if request.url.path.startswith("/static/"):
            resp.headers["Cache-Control"] = "no-cache"
        return resp
    timesheet = _p(cfg, "timesheet")
    timer = SessionTimer(timesheet.parent / ".timer.json", timesheet)

    @app.get("/api/overview")
    def get_overview():
        data = overview(cfg)
        job = runner.current() or next(iter(runner.recent(1)), None)
        data["job"] = job.to_dict(tail=0) if job else None
        return data

    @app.post("/api/run")
    def run(req: RunRequest):
        title, cmds = _commands(req, cfg)
        try:
            job = runner.start(title, cmds, req.clip)
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return job.to_dict()

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: int):
        job = runner.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Không thấy việc này (máy chủ vừa khởi động lại?).")
        return job.to_dict()

    @app.get("/api/cvat")
    def cvat_ping():
        import requests

        host = os.environ.get("CVAT_HOST", "http://localhost:8080").rstrip("/")
        try:
            r = requests.get(f"{host}/api/server/about", timeout=2)
            r.raise_for_status()
            return {"ok": True, "host": host, "version": r.json().get("version")}
        except (requests.RequestException, ValueError) as exc:
            return {"ok": False, "host": host, "error": type(exc).__name__}

    # ------------------------------------------------------------ bấm giờ

    def _timer_call(fn, *args):
        try:
            return fn(*args)
        except TimerError as exc:
            raise _bad(str(exc)) from exc

    @app.get("/api/timer")
    def timer_state():
        return timer.state()

    @app.post("/api/timer/start")
    def timer_start(body: TimerStart):
        st = _timer_call(timer.start, body.clip_id, body.nguoi, body.dieu_kien)
        plan = {(r["clip_id"], r["dieu_kien"], r["nguoi"]) for r in overview(cfg)["plan"]}
        if plan and (st["clip_id"], st["dieu_kien"], st["nguoi"]) not in plan:
            st["warning"] = "Phiên này không có trong bảng phân công (clips/phan_cong.csv). Kiểm lại clip, người và điều kiện."
        return st

    @app.post("/api/timer/pause")
    def timer_pause():
        return _timer_call(timer.pause)

    @app.post("/api/timer/resume")
    def timer_resume():
        return _timer_call(timer.resume)

    @app.post("/api/timer/stop")
    def timer_stop(body: TimerStop):
        return _timer_call(timer.stop, body.xong, body.ghi_chu)

    @app.post("/api/timer/cancel")
    def timer_cancel():
        _timer_call(timer.cancel)
        return timer.state()

    @app.get("/api/timesheet")
    def get_timesheet():
        if not timesheet.is_file():
            return {"rows": [], "problems": []}
        with timesheet.open(encoding="utf-8-sig", newline="") as fh:
            rows = [r for r in csv.DictReader(fh) if (r.get("clip_id") or "").strip()]
        sessions, problems = read_timesheet(timesheet)
        minutes = {(s.clip_id, s.nguoi, s.dieu_kien): s.minutes for s in sessions}
        for r in rows:
            r["phut_lam"] = minutes.get((r["clip_id"].strip(), r["nguoi"].strip(), r["dieu_kien"].strip()))
        return {"rows": rows[::-1], "problems": problems}

    # ------------------------------------------------------------ file và trang

    @app.get("/files/{clip}/{name}")
    def open_file(clip: str, name: str):
        if not CLIP_RE.match(clip) or name not in OPENABLE:
            raise HTTPException(status_code=404)
        path = clip_dir(cfg, clip) / name
        if not path.is_file():
            raise HTTPException(status_code=404, detail=f"Chưa có {name} cho {clip}.")
        media = {".html": "text/html", ".mp4": "video/mp4", ".csv": "text/csv; charset=utf-8"}[path.suffix]
        return FileResponse(path, media_type=media)

    @app.get("/")
    def index():
        return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-store"})

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app
