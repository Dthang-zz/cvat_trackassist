"""Đẩy clip (+ bản nháp) lên CVAT local và kéo bản đã sửa về.

Dùng ``cvat-sdk`` cùng phiên bản với server (2.82 như các lab) thay cho gọi
REST tay: SDK lo phần đăng nhập, upload và chờ request nền.

<<<<<<< HEAD
Tên task: ``N1-02A_<clip>_<dieu_kien>``, ví dụ ``N1-02A_C01_pilot``.
Đăng nhập lấy từ biến môi trường / file .env: CVAT_HOST, CVAT_USER, CVAT_PASSWORD.
=======
Tên task: ``N1-02A_<clip>_<dieu_kien>_<nguoi>``, ví dụ ``N1-02A_C01_pilot_TV2``.
Đăng nhập lấy từ biến môi trường / file .env: CVAT_HOST và CVAT_TOKEN (PAT),
hoặc cặp CVAT_USER / CVAT_PASSWORD.
>>>>>>> d7b4eb8 (update UI)
"""

from __future__ import annotations

import os
import shutil
from datetime import datetime
from getpass import getpass
from pathlib import Path

from ..io.cvat_xml import COLORS
from ..schema import LABELS

IMPORT_FORMAT = "CVAT 1.1"
EXPORT_FORMAT = "CVAT for video 1.1"


def task_name(clip_id: str, condition: str) -> str:
    return f"N1-02A_{clip_id}_{condition}"


def _client(host: str | None = None):
    from cvat_sdk import make_client

    host = host or os.environ.get("CVAT_HOST", "http://localhost:8080")
    token = os.environ.get("CVAT_TOKEN", "").strip()
    if token:
        return make_client(host=host, access_token=token)
    user = os.environ.get("CVAT_USER") or input("Tên đăng nhập CVAT: ").strip()
    password = os.environ.get("CVAT_PASSWORD") or getpass("Mật khẩu CVAT: ")
    return make_client(host=host, credentials=(user, password))


def _find(client, name: str):
    found = [t for t in client.tasks.list(search=name) if t.name == name]
    if len(found) > 1:
        raise SystemExit(f"Có {len(found)} task tên {name}; đổi tên các task trùng trong CVAT rồi chạy lại.")
    return found[0] if found else None


def push(
    images: list[Path],
    name: str,
    annotations_xml: Path | None = None,
    host: str | None = None,
    image_quality: int = 95,
) -> dict:
    """Tạo task một job (đủ mọi frame), tải ảnh, rồi import bản nháp nếu có."""
    from cvat_sdk.api_client import models

    images = sorted(images)
    with _client(host) as client:
        if _find(client, name) is not None:
            raise SystemExit(f"Task {name} đã có trên CVAT. Xoá hoặc đổi tên trước khi đẩy lại.")
        task = client.tasks.create_from_data(
            spec=models.TaskWriteRequest(
                name=name,
                labels=[models.PatchedLabelRequest(name=lb, type="rectangle", color=COLORS.get(lb)) for lb in LABELS],
                segment_size=len(images),
            ),
            resources=[str(p) for p in images],
            data_params={"image_quality": image_quality, "sorting_method": "lexicographical"},
        )
        if annotations_xml is not None:
            task.import_annotations(format_name=IMPORT_FORMAT, filename=str(annotations_xml))
        jobs = task.get_jobs()
        host_url = client.api_client.configuration.host.rstrip("/")
        return {
            "task_id": task.id,
            "job_id": jobs[0].id if jobs else None,
            "url": f"{host_url}/tasks/{task.id}/jobs/{jobs[0].id}" if jobs else f"{host_url}/tasks/{task.id}",
            # Mốc "chưa ai sửa": job đổi updated_date sau mốc này nghĩa là đã có người lưu trên CVAT.
            "pushed_updated": _iso(jobs[0].updated_date) if jobs else None,
        }


def _iso(value) -> str | None:
    if value is None:
        return None
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def replace_with_history(tmp: Path, dst: Path) -> Path | None:
    """Thay ``dst`` bằng ``tmp``; bản cũ (nếu có) chuyển vào ``_history/`` cạnh đó.

    Trả về đường dẫn bản cũ trong lịch sử, hoặc None nếu trước đó chưa có file.
    """
    tmp, dst = Path(tmp), Path(dst)
    old = None
    if dst.exists():
        hist = dst.parent / "_history"
        hist.mkdir(parents=True, exist_ok=True)
        stamp = datetime.fromtimestamp(dst.stat().st_mtime).strftime("%Y%m%d-%H%M%S")
        old = hist / f"{dst.stem}_{stamp}{dst.suffix}"
        n = 1
        while old.exists():
            n += 1
            old = hist / f"{dst.stem}_{stamp}-{n}{dst.suffix}"
        shutil.move(str(dst), str(old))
    os.replace(tmp, dst)
    return old


def pull(name: str, out_zip: Path, host: str | None = None) -> dict:
    """Xuất ``CVAT for video 1.1`` (không kèm ảnh) của task ``name`` vào ``out_zip``.

    Kéo lại nhiều lần được: bản trước được giữ trong ``_history/``. Trả về đường dẫn,
    ``updated_date`` của job lúc kéo (để biết sau này CVAT có thay đổi mới không) và bản cũ.
    """
    out_zip = Path(out_zip)
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_zip.with_name(f".{out_zip.stem}.{os.getpid()}.tmp.zip")
    tmp.unlink(missing_ok=True)
    with _client(host) as client:
        task = _find(client, name)
        if task is None:
            raise SystemExit(f"Không thấy task {name} trên CVAT.")
        jobs = task.get_jobs()
        updated = _iso(jobs[0].updated_date) if jobs else None
        try:
            task.export_dataset(format_name=EXPORT_FORMAT, filename=str(tmp), include_images=False)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    old = replace_with_history(tmp, out_zip)
    return {"path": out_zip, "updated": updated, "previous": old, "task_id": task.id, "job_id": jobs[0].id if jobs else None}


def _rest(host: str | None) -> tuple[str, tuple[str, str]]:
    host = (host or os.environ.get("CVAT_HOST", "http://localhost:8080")).rstrip("/")
    user, password = os.environ.get("CVAT_USER"), os.environ.get("CVAT_PASSWORD")
    if not (user and password):
        raise RuntimeError("Thiếu CVAT_USER/CVAT_PASSWORD trong .env.")
    return host, (user, password)


def delete_task(task_id: int, host: str | None = None, timeout: float = 10.0) -> None:
    """Xoá một task trên CVAT (dùng khi xoá dữ liệu tự thêm). Task đã không còn thì bỏ qua."""
    import requests

    host, auth = _rest(host)
    r = requests.delete(f"{host}/api/tasks/{task_id}", auth=auth, timeout=timeout)
    if r.status_code not in (204, 404):
        r.raise_for_status()


def job_updates(host: str | None = None, timeout: float = 3.0) -> dict[int, str]:
    """``{task_id: updated_date}`` của job (task một job) trên CVAT, qua REST cho nhanh.

    Dùng cho giao diện web hỏi định kỳ "có ai vừa lưu trên CVAT không"; không cần cvat-sdk.
    """
    import requests

    host, (user, password) = _rest(host)
    out: dict[int, str] = {}
    url, params = f"{host}/api/jobs", {"page_size": 500}
    while url:
        r = requests.get(url, params=params, auth=(user, password), timeout=timeout)
        r.raise_for_status()
        data = r.json()
        for j in data.get("results", []):
            tid, upd = j.get("task_id"), j.get("updated_date")
            if tid is not None and upd and (tid not in out or upd > out[tid]):
                out[tid] = upd
        url, params = data.get("next"), None
    return out
