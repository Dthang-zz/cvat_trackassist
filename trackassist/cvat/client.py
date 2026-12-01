"""Đẩy clip (+ bản nháp) lên CVAT local và kéo bản đã sửa về.

Dùng ``cvat-sdk`` cùng phiên bản với server (2.82 như các lab) thay cho gọi
REST tay: SDK lo phần đăng nhập, upload và chờ request nền.

Tên task: ``N1-02A_<clip>_<dieu_kien>_<nguoi>``, ví dụ ``N1-02A_C01_pilot_TV2``.
Đăng nhập lấy từ biến môi trường / file .env: CVAT_HOST, CVAT_USER, CVAT_PASSWORD.
"""

from __future__ import annotations

import os
from getpass import getpass
from pathlib import Path

from ..io.cvat_xml import COLORS
from ..schema import LABELS

IMPORT_FORMAT = "CVAT 1.1"
EXPORT_FORMAT = "CVAT for video 1.1"


def task_name(clip_id: str, condition: str, person: str) -> str:
    return f"N1-02A_{clip_id}_{condition}_{person}"


def _client(host: str | None = None):
    from cvat_sdk import make_client

    host = host or os.environ.get("CVAT_HOST", "http://localhost:8080")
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
        }


def pull(name: str, out_zip: Path, host: str | None = None) -> Path:
    """Xuất ``CVAT for video 1.1`` (không kèm ảnh) của task ``name``."""
    out_zip = Path(out_zip)
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with _client(host) as client:
        task = _find(client, name)
        if task is None:
            raise SystemExit(f"Không thấy task {name} trên CVAT.")
        task.export_dataset(format_name=EXPORT_FORMAT, filename=str(out_zip), include_images=False)
    return out_zip
