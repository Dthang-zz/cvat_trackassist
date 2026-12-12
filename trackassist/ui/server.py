"""Giao diện web cục bộ của trackassist (lệnh ``trackassist ui``).

Máy chủ FastAPI chỉ nghe ở 127.0.0.1. Nút trên trang gọi đúng các lệnh
``trackassist`` như khi gõ ở terminal (chạy trong tiến trình con), nên kết quả
và file ``run_*.json`` giống hệt nhau. Chỉ các lệnh trong ``_commands`` được chạy.
"""

from __future__ import annotations

import csv
import json
import os
import re
import shutil
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ..cli import USER_CLIP, _p, clip_dir, export_path, next_user_clip, nhap_phien, report_dir
from ..config import ROOT, is_measured_clip
from ..eval.timesheet import CONDITIONS, read_timesheet
from ..io.media import IMAGE_EXT, MAX_IMAGE_BYTES, VIDEO_EXT
from .jobs import JobRunner
from .plan import PlanError, add_session, allowed_conditions, drop_clip_rows, remove_session
from .results import cvat_changes, gt_viz_allowed, list_tasks, results
from .status import MEASURED_PREFIX, OPENABLE, _read_csv, clip_status, overview
from .timer import CLIP_RE, SessionTimer, TimerError

STATIC = Path(__file__).parent / "static"
VIZ_STAGES = ("raw", "cleaned", "pre")
UPLOAD_EXT = VIDEO_EXT | {".zip"}
UPLOAD_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")  # không cho "..": luôn nằm trong uploads/
MAX_UPLOAD = 4 * 1024**3
MAX_FOLDER_IMAGES = 2000  # một thư mục ảnh tải lên (BDD100K: 200 ảnh mỗi chuỗi)
VIZ_FILE = re.compile(r"^viz_[A-Za-z0-9_]+\.mp4$")
JOB_URL = re.compile(r"/jobs/(\d+)")
DRAFT_CONDITIONS = {"pilot", "nhap"}  # phiên mở từ bản nháp của máy


def _job_from_url(url: str | None) -> int | None:
    """cvat_tasks.json cũ chỉ có url: lấy số job từ ``.../tasks/7/jobs/9``."""
    m = JOB_URL.search(url or "")
    return int(m.group(1)) if m else None


class RunRequest(BaseModel):
    action: str
    clip: str | None = None
    condition: str | None = None
    stage: str | None = None


class AddClip(BaseModel):
    upload: str
    name: str = ""
    start: float = 0.0
    duration: float | None = None
    fps: float | None = None
    max_frames: int | None = None
    auto: bool = True


class TimerStart(BaseModel):
    clip_id: str
    dieu_kien: str


class PlanItem(BaseModel):
    clip_id: str
    dieu_kien: str


class ImportSessions(BaseModel):
    text: str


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
    if a == "viz_gt":
        if not gt_viz_allowed(cfg, clip):
            raise _bad(f"{clip}: chưa được xem GT (cần gt.json và mọi phiên trên clip đã ghi xong).")
        return f"Vẽ video GT {clip}", [["viz", clip, "--stage", "gt", "--allow-gt"]]
    if a in ("cvat_push", "cvat_pull", "sync", "viz_export"):
        cond = (req.condition or "").strip()
        if cond not in CONDITIONS | {"nhap"}:
            raise _bad("Chọn điều kiện của phiên.")
        if cond == "nhap" and is_measured_clip(clip, cfg):
            raise _bad(f"{clip} là clip đo: không đẩy dạng bản nháp tự do.")
        exp = export_path(cfg, clip, cond)
        if a == "sync":
            # Kéo bản mới nhất về (bản cũ vào _history/) rồi chấm lại đúng file đó.
            return f"Cập nhật từ CVAT: {clip} {cond}", [
                ["cvat", "pull", "--clip", clip, "--condition", cond],
                ["eval", "--export", str(exp)],
            ]
        if a == "viz_export":
            if not exp.is_file():
                raise _bad(f"Chưa có {exp.name}: bấm Cập nhật để kéo bản đã sửa về trước.")
            return f"Vẽ video bản đã sửa {clip} {cond}", [["viz", clip, "--stage", str(exp)]]
        verb = "push" if a == "cvat_push" else "pull"
        if verb == "push" and clip[:1] in MEASURED_PREFIX:
            listed = {r["clip_id"] for r in _read_csv(_p(cfg, "clips_csv"))}
            if listed and clip not in listed:
                raise _bad(
                    f"{clip} là clip đo nhưng không có trong {_p(cfg, 'clips_csv').name} của cấu hình đang chạy "
                    "(vd đang mở giao diện luyện tập). Không đẩy clip đo từ cấu hình này."
                )
        title = f"{'Đẩy' if verb == 'push' else 'Kéo về'} {clip} {cond}"
        return title, [["cvat", verb, "--clip", clip, "--condition", cond]]
    raise _bad(f"Không có thao tác {a!r}.")


def _add_commands(req: AddClip, cid: str, path: Path) -> tuple[str, list[list[str]]]:
    """Lệnh cho nút Thêm dữ liệu: import, rồi (nếu bật) track → refine → qc → đẩy bản nháp lên CVAT."""
    if req.start < 0 or (req.duration is not None and not 0 < req.duration <= 600):
        raise _bad("Giây bắt đầu không âm, độ dài từ 0 đến 600 giây.")
    if req.fps is not None and not 0 < req.fps <= 30:
        raise _bad("fps từ 0 đến 30.")
    if req.max_frames is not None and not 0 < req.max_frames <= 600:
        raise _bad("Số ảnh tối đa từ 1 đến 600.")
    cmd = ["import", str(path), "--clip", cid, "--start", f"{req.start:g}"]
    if req.name.strip():
        cmd += ["--name", " ".join(req.name.split())[:80]]
    if req.duration:
        cmd += ["--duration", f"{req.duration:g}"]
    if req.fps:
        cmd += ["--fps", f"{req.fps:g}"]
    if req.max_frames:
        cmd += ["--max-frames", str(req.max_frames)]
    cmds = [cmd]
    title = f"Thêm {cid}"
    if req.auto:
        cmds += [["track", cid], ["refine", cid], ["qc", cid], ["cvat", "push", "--clip", cid, "--condition", "nhap"]]
        title += " rồi đẩy lên CVAT"
    return title, cmds


def create_app(cfg: dict, config_path: str | None = None, runner: JobRunner | None = None) -> FastAPI:
    app = FastAPI(title="trackassist", docs_url=None, redoc_url=None)
    runner = runner or JobRunner(ROOT, config_path)

    @app.middleware("http")
    async def revalidate_static(request, call_next):
        # Sau khi git pull, trình duyệt phải lấy app.js/app.css mới chứ không dùng bản cũ trong cache.
        resp = await call_next(request)
        if request.url.path.startswith("/static/"):
            resp.headers["Cache-Control"] = "no-cache"
        return resp
    timesheet = _p(cfg, "timesheet")
    timer = SessionTimer(timesheet.parent / ".timer.json", timesheet, measured=lambda c: is_measured_clip(c, cfg))

    def ui_build() -> str:
        # Đổi khi file giao diện đổi: trang đang mở so với số này để biết cần tải lại.
        return str(int(max(p.stat().st_mtime for p in STATIC.iterdir() if p.is_file())))

    @app.get("/api/overview")
    def get_overview():
        data = overview(cfg)
        data["ui_build"] = ui_build()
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

    uploads = _p(cfg, "uploads")

    def _safe_stem(name: str) -> str:
        return re.sub(r"[^A-Za-z0-9._-]+", "_", Path(name).stem).strip("._")[:60] or "file"

    def _new_upload_path(stem: str, ext: str = "") -> Path:
        uploads.mkdir(parents=True, exist_ok=True)
        dst = uploads / f"{time.strftime('%Y%m%d-%H%M%S')}_{stem}{ext}"
        n = 1
        while dst.exists():
            n += 1
            dst = uploads / f"{time.strftime('%Y%m%d-%H%M%S')}-{n}_{stem}{ext}"
        return dst

    async def _save_stream(request: Request, dst: Path, limit: int, too_big: str) -> int:
        size = 0
        try:
            with dst.open("wb") as fh:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > limit:
                        raise _bad(too_big)
                    fh.write(chunk)
            if size == 0:
                raise _bad("File rỗng.")
        except BaseException:
            dst.unlink(missing_ok=True)
            raise
        return size

    @app.post("/api/upload")
    async def upload(request: Request, name: str, folder: str | None = None, index: int | None = None):
        ext = Path(name).suffix.lower()
        if folder is not None:
            # Một ảnh trong thư mục ảnh (vd một chuỗi BDD100K). Tên lưu bắt đầu bằng số thứ tự
            # trình duyệt gửi kèm, để `import` xếp ảnh đúng thứ tự đã chọn.
            if ext not in IMAGE_EXT:
                raise _bad(f"Thư mục ảnh chỉ nhận {', '.join(sorted(IMAGE_EXT))}.")
            if index is None or not 0 <= index < MAX_FOLDER_IMAGES:
                raise _bad(f"Mỗi lần thêm tối đa {MAX_FOLDER_IMAGES} ảnh.")
            box = uploads / folder
            if not UPLOAD_NAME.match(folder) or not box.is_dir():
                raise _bad("Không thấy thư mục tải lên. Chọn lại ảnh rồi thử lại.")
            dst = box / f"{index:06d}_{_safe_stem(name)}{ext}"
            size = await _save_stream(request, dst, MAX_IMAGE_BYTES, "Ảnh lớn hơn 50 MB.")
            return {"upload": folder, "file": dst.name, "size": size}
        if ext not in UPLOAD_EXT:
            raise _bad(f"Chỉ nhận video ({', '.join(sorted(VIDEO_EXT))}), file .zip ảnh hoặc ảnh .jpg/.png.")
        dst = _new_upload_path(_safe_stem(name), ext)
        size = await _save_stream(request, dst, MAX_UPLOAD, "File lớn hơn 4 GB.")
        return {"upload": dst.name, "size": size}

    @app.post("/api/upload/folder")
    def upload_folder(name: str = "anh"):
        """Tạo thư mục rỗng để nhận từng ảnh (POST /api/upload?folder=...)."""
        dst = _new_upload_path(_safe_stem(name))
        dst.mkdir()
        return {"upload": dst.name}

    @app.post("/api/clips/add")
    def add_clip(req: AddClip):
        src = uploads / req.upload
        if not UPLOAD_NAME.match(req.upload) or not (src.is_file() or src.is_dir()):
            raise _bad("Không thấy file đã tải lên. Chọn lại file rồi thử lại.")
        if src.is_dir() and not any(p.suffix.lower() in IMAGE_EXT for p in src.iterdir()):
            raise _bad("Thư mục tải lên chưa có ảnh nào.")
        try:
            cid = next_user_clip(cfg)
        except SystemExit as exc:
            raise _bad(str(exc)) from exc
        title, cmds = _add_commands(req, cid, uploads / req.upload)
        try:
            job = runner.start(title, cmds, cid)
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {**job.to_dict(), "clip_id": cid}

    @app.delete("/api/clips/{clip}")
    def delete_clip(clip: str, cvat: bool = False):
        if not USER_CLIP.match(clip):
            raise _bad("Chỉ xoá được dữ liệu tự thêm (U01–U99).")
        cur = runner.current()
        if cur is not None and cur.clip == clip:
            raise HTTPException(status_code=409, detail=f"{clip} đang chạy. Đợi việc xong rồi xoá.")
        out = clip_dir(cfg, clip)
        if not out.is_dir():
            raise HTTPException(status_code=404, detail=f"Không có {clip}.")
        st = timer.state()
        if st.get("active") and st["clip_id"] == clip:
            raise HTTPException(status_code=409, detail=f"Đang bấm giờ một phiên của {clip}. Kết thúc hoặc bỏ phiên đó trước.")
        removed_tasks, left = [], []
        if cvat:
            from ..cvat import client

            tasks = json.loads((out / "cvat_tasks.json").read_text(encoding="utf-8")) if (out / "cvat_tasks.json").is_file() else {}
            for name, t in tasks.items():
                try:
                    client.delete_task(int(t["task_id"]))
                    removed_tasks.append(name)
                except Exception as exc:  # CVAT tắt…: vẫn xoá trên máy, báo lại task còn sót
                    left.append(f"{name} ({type(exc).__name__})")
            if left:
                raise _bad("Không xoá được task CVAT: " + ", ".join(left) + ". Bật CVAT rồi thử lại.")
        src = json.loads((out / "source.json").read_text(encoding="utf-8")) if (out / "source.json").is_file() else {}
        shutil.rmtree(out)
        up = src.get("upload")
        if up and UPLOAD_NAME.match(up) and (uploads / up).exists():
            shutil.rmtree(uploads / up) if (uploads / up).is_dir() else (uploads / up).unlink()
        # Mã U.. sẽ được dùng lại: bỏ mọi dấu vết của clip cũ (bản kéo về, dòng kết quả, timesheet, phân công).
        exp = _p(cfg, "exports")
        for f in [*exp.glob(f"{clip}_*.zip"), *(exp / "_history").glob(f"{clip}_*.zip")]:
            f.unlink()
        res = _p(cfg, "results")
        for f in [res / "sessions.csv", res / "nhap_sessions.csv", timesheet] + ([_p(cfg, "phan_cong")] if "phan_cong" in cfg["paths"] else []):
            drop_clip_rows(f, clip)
        return {"deleted": clip, "cvat_deleted": removed_tasks}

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

    # ------------------------------------------------------------ extension trình duyệt

    def _job_task(job_id: int) -> dict:
        """Task do tool đẩy có job này, kèm ``allowed`` (extension được làm việc trên phiên này không)."""
        for t in list_tasks(cfg):
            if (t.get("job_id") or _job_from_url(t.get("url"))) == job_id:
                measured = is_measured_clip(t["clip_id"], cfg)
                allowed = not (measured and cfg.get("ui", {}).get("extension_thu", True))
                return {**t, "measured": measured, "allowed": allowed}
        raise HTTPException(
            status_code=404,
            detail=f"Job {job_id} không do tool này đẩy lên (không có trong cvat_tasks.json của cấu hình đang chạy).",
        )

    def _allowed_task(job_id: int) -> dict:
        t = _job_task(job_id)
        if not t["allowed"]:
            raise HTTPException(status_code=403, detail=f"{t['clip_id']} là clip đo: extension tạm tắt (ui.extension_thu).")
        return t

    @app.get("/api/cvat/job/{job_id}")
    def cvat_job(job_id: int):
        """Job CVAT đang mở là phiên nào, kèm chỗ QC nếu là bản nháp. Extension hỏi khi mở trang job.

        Chỉ đọc ``runs/*/cvat_tasks.json`` do tool ghi khi đẩy task, không gọi CVAT.
        """
        t = _job_task(job_id)
        clip, cond, allowed = t["clip_id"], t["condition"], t["allowed"]
        out = {
            "clip_id": clip,
            "condition": cond,
            "task_name": t["name"],
            "task_id": t.get("task_id"),
            "job_id": job_id,
            "measured": t["measured"],
            "extension_allowed": allowed,
            # Bản nháp tự do (nhap) của clip tự thêm không phải phiên đo: không bấm giờ.
            "can_time": allowed and cond in CONDITIONS and cond in allowed_conditions(clip),
            "review": None,
        }
        # Chỗ QC chỉ dành cho người sửa bản nháp; phiên gán tay không có bản nháp để soát.
        review = clip_dir(cfg, clip) / "review.csv"
        if allowed and cond in DRAFT_CONDITIONS and review.is_file():
            out["review"] = _read_csv(review)
        return out

    @app.get("/api/cvat/job/{job_id}/result")
    def cvat_job_result(job_id: int):
        """Dòng kết quả của đúng phiên này, như một dòng của tab Kết quả (cùng luật ẩn điểm)."""
        t = _allowed_task(job_id)
        clip, key = t["clip_id"], f"{t['clip_id']}|{t['condition']}"
        data = results(cfg, cfg["targets"], timer.state())
        row = next((r for r in data["rows"] + data["nhap"] if r["key"] == key), None)
        if row is not None and is_measured_clip(clip, cfg):
            # Như tab Kết quả: clip đo chưa xong mọi phiên thì chưa so các phiên với nhau.
            if any(x["clip_id"] == clip and x["key"] != key and not x["xong"] for x in data["rows"]):
                row["vs_baseline"] = None
                if row["co_gt"]:
                    row.update(quality=None, draft=None, an_chat_luong=True, an_ly_do="cho_phien_khac")
        return {"row": row, "targets": data["targets"]}

    @app.post("/api/cvat/job/{job_id}/sync")
    def cvat_job_sync(job_id: int):
        """Kéo bản mới nhất của phiên này về và chấm (nút Kéo về và chấm của extension)."""
        t = _allowed_task(job_id)
        st = timer.state()
        if st.get("active") and (st["clip_id"], st["dieu_kien"]) == (t["clip_id"], t["condition"]):
            raise _bad("Phiên này đang bấm giờ: bấm Kết thúc, tool sẽ tự kéo về và chấm.")
        res = _start_sync(t["clip_id"], t["condition"])
        if "skipped" in res:
            raise HTTPException(status_code=409, detail=res["skipped"])
        return res["job"]

    # ------------------------------------------------------------ bấm giờ

    def _timer_call(fn, *args):
        try:
            return fn(*args)
        except TimerError as exc:
            raise _bad(str(exc)) from exc

    @app.get("/api/timer")
    def timer_state():
        return timer.state()

    # ---------------------------------------------------------------- bảng phân công (tạo/bỏ phiên)

    def _plan_path() -> Path:
        if "phan_cong" not in cfg["paths"]:
            raise _bad("Cấu hình không có paths.phan_cong: không lưu được phiên.")
        return _p(cfg, "phan_cong")

    def _check_session(clip: str, cond: str) -> tuple[str, str]:
        clip, cond = clip.strip().upper(), cond.strip()
        if cond not in CONDITIONS:
            raise _bad(f"Điều kiện phải là một trong {', '.join(sorted(CONDITIONS))}.")
        # Chỉ clip đang hiện trên giao diện (clip đo C/K ngoài cấu hình đang dùng thì không).
        if clip not in {c["clip_id"] for c in overview(cfg)["clips"]}:
            raise _bad(f"Không có clip {clip} trong cấu hình đang dùng.")
        _check_cond(clip, cond)
        return clip, cond

    def _check_cond(clip: str, cond: str) -> None:
        ok = allowed_conditions(clip)
        if cond not in ok:
            names = {"hieu_chuan": "hiệu chuẩn", "baseline": "gán tay", "pilot": "sửa nháp", "doi_chung": "đối chứng"}
            raise _bad(f"{clip} chỉ có phiên {' / '.join(names[c] for c in ok)} (theo thiết kế thí nghiệm).")

    @app.post("/api/plan")
    def plan_add(item: PlanItem):
        clip, cond = _check_session(item.clip_id, item.dieu_kien)
        if not add_session(_plan_path(), clip, cond):
            raise _bad(f"Đã có phiên {clip} {cond}.")
        return {"clip_id": clip, "dieu_kien": cond}

    @app.post("/api/plan/remove")
    def plan_remove(item: PlanItem):
        clip, cond = item.clip_id.strip().upper(), item.dieu_kien.strip()
        st = timer.state()
        if st.get("active") and (st["clip_id"], st["dieu_kien"]) == (clip, cond):
            raise _bad("Phiên này đang bấm giờ.")
        ts = _p(cfg, "timesheet")
        if ts.is_file() and any((s.clip_id, s.dieu_kien) == (clip, cond) for s in read_timesheet(ts)[0]):
            raise _bad(f"{clip} {cond} đã có dòng timesheet: không bỏ được (sửa tay file nếu cần).")
        try:
            remove_session(_plan_path(), clip, cond)
        except PlanError as exc:
            raise _bad(str(exc)) from exc
        return {"removed": [clip, cond]}

    @app.post("/api/timer/start")
    def timer_start(body: TimerStart):
        known = {c["clip_id"] for c in overview(cfg)["clips"]}
        _check_cond(body.clip_id.strip().upper(), body.dieu_kien.strip())
        st = _timer_call(timer.start, body.clip_id, body.dieu_kien)
        # Phiên chưa có trong bảng phân công: tự thêm vào để hiện ở tab Clip và tab Kết quả.
        if "phan_cong" in cfg["paths"] and st["clip_id"] in known:
            if add_session(_p(cfg, "phan_cong"), st["clip_id"], st["dieu_kien"]):
                st["plan_added"] = True
        elif st["clip_id"] not in known:
            st["warning"] = f"Không thấy clip {st['clip_id']} trên giao diện. Kiểm lại mã clip."
        return st

    @app.post("/api/timer/reopen")
    def timer_reopen(body: TimerStart):
        """Sửa tiếp phiên đã ghi (không cho clip đo C/K): đồng hồ chạy tiếp, phút làm cộng dồn."""
        _check_cond(body.clip_id.strip().upper(), body.dieu_kien.strip())
        return _timer_call(timer.reopen, body.clip_id.strip().upper(), body.dieu_kien)

    @app.post("/api/timer/pause")
    def timer_pause():
        return _timer_call(timer.pause)

    @app.post("/api/timer/resume")
    def timer_resume():
        return _timer_call(timer.resume)

    def _start_sync(clip: str, cond: str) -> dict:
        """Kéo bản mới nhất của một phiên về và chấm lại. Trả về việc đã chạy, hoặc lý do bỏ qua."""
        if not any(t["clip_id"] == clip and t["condition"] == cond for t in list_tasks(cfg)):
            return {"skipped": f"Chưa có task CVAT của {clip} {cond} (chưa đẩy từ tool này)."}
        title, cmds = _commands(RunRequest(action="sync", clip=clip, condition=cond), cfg)
        try:
            return {"job": runner.start(title, cmds, clip).to_dict(tail=0)}
        except RuntimeError as exc:
            return {"skipped": f"{exc} Bấm Cập nhật ở tab Kết quả sau."}

    @app.post("/api/timer/stop")
    def timer_stop(body: TimerStop):
        row = _timer_call(timer.stop, body.xong, body.ghi_chu)
        # Kết thúc phiên = thời điểm tự nhiên để kéo bản đã sửa về và chấm luôn.
        return {**row, "sync": _start_sync(row["clip_id"], row["dieu_kien"])}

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
        minutes = {(s.clip_id, s.dieu_kien): s.minutes for s in sessions}
        for r in rows:
            r.pop("nguoi", None)  # file cũ
            r["phut_lam"] = minutes.get((r["clip_id"].strip(), r["dieu_kien"].strip()))
        return {"rows": rows[::-1], "problems": problems}

    @app.post("/api/timesheet/import")
    def import_timesheet(body: ImportSessions):
        """Nhập CSV xuất từ trang Lịch sử của extension."""
        try:
            return nhap_phien(cfg, body.text)
        except ValueError as exc:
            raise _bad(str(exc)) from exc

    # ------------------------------------------------------------ kết quả, đồng bộ CVAT

    @app.get("/api/results")
    def get_results():
        return results(cfg, cfg["targets"], timer.state())

    @app.get("/api/cvat/changes")
    def get_cvat_changes():
        from ..cvat import client

        if not list_tasks(cfg):
            return {"ok": True, "tasks": []}
        try:
            updates = client.job_updates()
        except Exception as exc:  # CVAT tắt, sai mật khẩu…: giao diện chỉ báo, không lỗi
            return {"ok": False, "error": f"{type(exc).__name__}: {exc}"[:200], "tasks": []}
        return {"ok": True, "tasks": cvat_changes(cfg, updates, timer.state())}

    @app.get("/report")
    def open_report():
        path = report_dir(cfg) / "results.html"
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Chưa có báo cáo: bấm Lập báo cáo trước.")
        return FileResponse(path, media_type="text/html")

    # ------------------------------------------------------------ file và trang

    @app.get("/files/{clip}/{name}")
    def open_file(clip: str, name: str):
        if not CLIP_RE.match(clip) or not (name in OPENABLE or VIZ_FILE.match(name)):
            raise HTTPException(status_code=404)
        if name == "viz_gt.mp4" and not gt_viz_allowed(cfg, clip):
            raise HTTPException(status_code=403, detail=f"{clip}: chưa được xem GT.")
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
