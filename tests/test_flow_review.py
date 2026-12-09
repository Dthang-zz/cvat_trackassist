"""Các lỗi luồng tìm được khi rà soát 08/12: báo cáo lẫn clip thử, xoá clip tự thêm, điều kiện theo loại clip."""

import csv
import json

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from trackassist.config import load_config  # noqa: E402
from trackassist.report.build import build_report  # noqa: E402
from trackassist.ui.plan import allowed_conditions  # noqa: E402
from trackassist.ui.server import create_app  # noqa: E402


def _write(path, rows):
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def test_report_ignores_tune_smoke_and_user_clips(tmp_path):
    rows = []
    for clip, (b, p) in {"C01": (100, 40), "U01": (100, 300), "T05": (100, 300)}.items():
        rows.append({"clip_id": clip, "dieu_kien": "baseline", "edits_total": b, "num_switches": 1, "mota": 0.8, "idf1": 0.8})
        rows.append({"clip_id": clip, "dieu_kien": "pilot", "edits_total": p, "num_switches": 1, "mota": 0.8, "idf1": 0.8})
    _write(tmp_path / "sessions.csv", rows)
    ts = tmp_path / "ts.csv"
    ts.write_text(
        "clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\n"
        + "".join(f"{c},baseline,14:00,14:40,0,1,\n{c},pilot,15:00,15:20,0,1,\n" for c in ("C01", "U01", "T05")),
        encoding="utf-8",
    )
    res = build_report(tmp_path / "sessions.csv", ts, tmp_path, tmp_path / "report", {
        "time_reduction": 0.3, "edit_reduction": 0.5, "quality_drop": 0.02,
    })
    # Chỉ C01 được ghép cặp; U01/T05 (thao tác tăng gấp 3) không kéo trung vị xuống.
    assert res["pairs"] == 1 and res["sessions"] == 2
    assert all(ok for _, ok in res["checks"])
    assert not any("U01" in p or "T05" in p for p in res["problems"])


def test_allowed_conditions_follow_experiment_design():
    assert allowed_conditions("C00") == ["hieu_chuan"]
    assert allowed_conditions("C03") == ["baseline", "pilot"]
    assert allowed_conditions("K02") == ["doi_chung"]
    assert allowed_conditions("P01") == allowed_conditions("U05") == ["baseline", "pilot"]


def _cfg(tmp_path):
    cfg = load_config()
    cfg["paths"] = {k: str(tmp_path / k) for k in ("runs", "exports", "results", "uploads")}
    cfg["paths"].update({"clips_csv": str(tmp_path / "clips.csv"), "timesheet": str(tmp_path / "logs" / "ts.csv")})
    return cfg


def test_delete_user_clip_removes_upload_and_cvat_tasks(tmp_path, monkeypatch):
    from trackassist.cvat import client

    deleted = []
    monkeypatch.setattr(client, "delete_task", lambda tid, **kw: deleted.append(tid))
    cfg = _cfg(tmp_path)
    up = tmp_path / "uploads" / "20261208-090000_chuoi"
    up.mkdir(parents=True)
    (up / "000000_a.jpg").write_bytes(b"x")
    out = tmp_path / "runs" / "U01"
    (out / "images").mkdir(parents=True)
    (out / "source.json").write_text(json.dumps({"upload": up.name}), encoding="utf-8")
    (out / "cvat_tasks.json").write_text(json.dumps({"N1-02A_U01_nhap": {"task_id": 70, "condition": "nhap"}}), encoding="utf-8")

    # Dấu vết của U01 ở các file chung: phải bị bỏ, dòng của clip khác giữ nguyên.
    cfg["paths"]["phan_cong"] = str(tmp_path / "plan.csv")
    (tmp_path / "plan.csv").write_text("clip_id,dieu_kien\nP01,pilot\nU01,pilot\n", encoding="utf-8")
    (tmp_path / "logs").mkdir()
    (tmp_path / "logs" / "ts.csv").write_text(
        "clip_id,dieu_kien,bat_dau,ket_thuc,phut_nghi,xong,ghi_chu\nU01,pilot,10:00,10:05,0,1,\nP01,pilot,11:00,11:10,0,1,\n",
        encoding="utf-8",
    )
    (tmp_path / "results").mkdir()
    (tmp_path / "results" / "sessions.csv").write_text("﻿clip_id,dieu_kien,mota\nP01,pilot,0.8\nU01,pilot,\n", encoding="utf-8")
    (tmp_path / "exports" / "_history").mkdir(parents=True)
    for f in ("U01_pilot.zip", "P01_pilot.zip", "_history/U01_pilot_20261208-000000.zip"):
        (tmp_path / "exports" / f).write_bytes(b"x")

    client_http = TestClient(create_app(cfg))
    ov = client_http.get("/api/overview").json()
    assert next(c for c in ov["clips"] if c["clip_id"] == "U01")["conds"] == ["baseline", "pilot"]
    r = client_http.delete("/api/clips/U01", params={"cvat": 1})
    assert r.status_code == 200 and r.json()["cvat_deleted"] == ["N1-02A_U01_nhap"]
    assert deleted == [70] and not out.exists() and not up.exists()
    assert (tmp_path / "plan.csv").read_text(encoding="utf-8").splitlines() == ["clip_id,dieu_kien", "P01,pilot"]
    assert [ln.split(",")[0] for ln in (tmp_path / "logs" / "ts.csv").read_text(encoding="utf-8").splitlines()] == ["clip_id", "P01"]
    sess = (tmp_path / "results" / "sessions.csv").read_text(encoding="utf-8")
    assert sess.startswith("﻿") and "U01" not in sess and "P01,pilot,0.8" in sess
    assert sorted(p.name for p in (tmp_path / "exports").rglob("*.zip")) == ["P01_pilot.zip"]
    # Không xoá được clip không phải dữ liệu tự thêm
    assert client_http.delete("/api/clips/C01").status_code == 400


def test_delete_keeps_local_clip_when_cvat_delete_fails(tmp_path, monkeypatch):
    from trackassist.cvat import client

    def boom(tid, **kw):
        raise ConnectionError("CVAT tắt")

    monkeypatch.setattr(client, "delete_task", boom)
    cfg = _cfg(tmp_path)
    out = tmp_path / "runs" / "U02"
    (out / "images").mkdir(parents=True)
    (out / "cvat_tasks.json").write_text(json.dumps({"N1-02A_U02_nhap": {"task_id": 5, "condition": "nhap"}}), encoding="utf-8")
    r = TestClient(create_app(cfg)).delete("/api/clips/U02", params={"cvat": 1})
    # Báo lỗi và GIỮ clip trên máy, để xoá lại khi CVAT bật (không để task mồ côi).
    assert r.status_code == 400 and "N1-02A_U02_nhap" in r.json()["detail"]
    assert out.exists()
