"""Lệnh ``trackassist <...>``. Chạy ``trackassist -h`` hoặc ``trackassist <lệnh> -h``."""

from __future__ import annotations

import argparse
import csv
import hashlib
import itertools
import json
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path
from statistics import mean

import yaml

from .config import ROOT, load_config, load_dotenv, set_dotted, write_run_json
from .config import is_measured_clip
from .schema import Clip, load_clip, save_clip

# Một phiên = một clip + một điều kiện: exports/<clip>_<dieu_kien>.zip
EXPORT_NAME = re.compile(r"^(?P<clip>[A-Z]\d{2})_(?P<cond>baseline|pilot|doi_chung|hieu_chuan)$")
# Bản kéo về của task "nhap" (dữ liệu tự thêm, clip tune/khói/luyện tập): runs/<clip>/cvat.zip
NHAP_EXPORT = re.compile(r"^cvat$")
CLIP_ID = re.compile(r"^[A-Z]\d{2}$")
# Clip được xem GT bất cứ lúc nào: tune (T), khói (S), luyện tập (P). Clip khác chỉ khi mọi phiên đã xong.
GT_OPEN_PREFIX = ("T", "S", "P")


# ------------------------------------------------------------------ tiện ích


def _p(cfg: dict, key: str) -> Path:
    p = Path(cfg["paths"][key])
    return p if p.is_absolute() else ROOT / p


def report_dir(cfg: dict) -> Path:
    """Thư mục report/results.md, .html (cấu hình luyện tập ghi ra chỗ khác)."""
    p = Path(cfg["paths"].get("report", "report"))
    return p if p.is_absolute() else ROOT / p


def clip_dir(cfg: dict, clip_id: str) -> Path:
    return _p(cfg, "runs") / clip_id


def c00_calibration_status(exports_dir: Path, timesheet_path: Path) -> tuple[bool, str]:
    """Require one completed, timed human C00 session per assigned annotator."""
    import zipfile

    from .eval.timesheet import read_timesheet

    people = ("TV1", "TV2", "TV3")
    missing_exports = []
    for person in people:
        export = exports_dir / f"C00_hieu_chuan_{person}.zip"
        if not export.is_file() or export.stat().st_size == 0 or not zipfile.is_zipfile(export):
            missing_exports.append(person)
    sessions, _ = read_timesheet(timesheet_path) if timesheet_path.is_file() else ([], [])
    by_person = {
        person: [
            session
            for session in sessions
            if session.clip_id == "C00" and session.nguoi == person and session.dieu_kien == "hieu_chuan"
        ]
        for person in people
    }
    missing_times = [
        person for person, person_sessions in by_person.items()
        if len(person_sessions) != 1 or not person_sessions[0].xong
    ]
    if not missing_exports and not missing_times:
        return True, "đủ 3/3 export C00 và timesheet hoàn tất"
    details = []
    if missing_exports:
        details.append("thiếu hoặc hỏng export ZIP: " + ", ".join(missing_exports))
    if missing_times:
        details.append("thiếu/trùng phiên C00 có xong=1: " + ", ".join(missing_times))
    return False, "; ".join(details)


def read_clips_csv(cfg: dict) -> list[dict]:
    path = _p(cfg, "clips_csv")
    if not path.is_file():
        raise SystemExit(f"Chưa có {path}")
    return [r for r in csv.DictReader(path.open(encoding="utf-8-sig")) if r.get("clip_id", "").strip()]


def data_root() -> Path:
    root = os.environ.get("DATA_ROOT")
    if not root:
        raise SystemExit("Chưa đặt DATA_ROOT (khai báo trong file .env, xem .env.example).")
    return Path(root)


def _need(path: Path, hint: str) -> Path:
    if not path.is_file():
        raise SystemExit(f"Thiếu {path}. {hint}")
    return path


def _write_csv(path: Path, rows: list[dict]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    fields: list[str] = []
    for r in rows:
        fields += [k for k in r if k not in fields]
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    return path


# ------------------------------------------------------------------ lệnh


def cmd_prepare(args, cfg):
    from .io.bdd import label_path, load_video, save_ignore, video_to_clip
    from .io.mot import write_mot

    root = data_root()
    rows = read_clips_csv(cfg)
    if args.clip:
        unknown = sorted(set(args.clip) - {r["clip_id"].strip() for r in rows})
        if unknown:
            raise SystemExit(f"Không có {', '.join(unknown)} trong {_p(cfg, 'clips_csv')}.")
        rows = [r for r in rows if r["clip_id"].strip() in args.clip]
    for r in rows:
        cid = r["clip_id"].strip()
        frames = load_video(label_path(root, r["video_id"].strip(), cfg["data"]["split"]))
        bc = video_to_clip(
            frames, cid, int(r["frame_start"]), int(r["frame_end"]), cfg["data"]["min_box_height"], root, cfg["data"]["split"]
        )
        out = clip_dir(cfg, cid)
        img_dir = out / "images"
        img_dir.mkdir(parents=True, exist_ok=True)
        for i, src in enumerate(bc.image_paths):
            dst = img_dir / f"{i:06d}.jpg"
            if not dst.exists():
                shutil.copy2(src, dst)
        save_clip(bc.clip, out / "gt.json")
        write_mot(bc.clip, out / "gt" / "gt.txt")
        save_ignore(bc.ignore, out / "ignore.json")
        (out / "gt_source_ids.json").write_text(json.dumps(bc.source_ids), encoding="utf-8")
        print(f"{cid}: {len(bc.clip.tracks)} track GT, {bc.clip.frames} frame → {out}")


def cmd_doctor(args, cfg):
    """Kiểm tra đầu vào và artefact cần có trước khi chạy thí nghiệm thật."""
    from .io.bdd import image_dir, label_path, load_video

    rows = read_clips_csv(cfg)
    ids = args.clip or [r["clip_id"].strip() for r in rows if r["clip_id"].strip()]
    by_id = {r["clip_id"].strip(): r for r in rows}
    unknown = sorted(set(ids) - set(by_id))
    checks: list[tuple[str, bool, str]] = []
    if unknown:
        checks.append(("Danh sách clip", False, f"Không có trong clips.csv: {', '.join(unknown)}"))
    else:
        checks.append(("Danh sách clip", True, f"{len(ids)} clip được kiểm tra"))

    root_value = os.environ.get("DATA_ROOT", "").strip()
    root = Path(root_value).expanduser() if root_value else None
    labels_dir = root / "labels" / "box_track_20" / cfg["data"]["split"] if root else None
    images_root = root / "images" / "track" / cfg["data"]["split"] if root else None
    checks.append(("DATA_ROOT", bool(root and root.is_dir()), str(root) if root else "chưa khai báo; tạo .env từ .env.example"))
    checks.append(("Thư mục nhãn MOT", bool(labels_dir and labels_dir.is_dir()), str(labels_dir or "không xác định")))
    checks.append(("Thư mục ảnh MOT", bool(images_root and images_root.is_dir()), str(images_root or "không xác định")))

    missing: list[str] = []
    if root and labels_dir and images_root and labels_dir.is_dir() and images_root.is_dir() and not unknown:
        for cid in ids:
            row = by_id[cid]
            vid = row["video_id"].strip()
            lp = label_path(root, vid, cfg["data"]["split"])
            ip = image_dir(root, vid, cfg["data"]["split"])
            if not lp.is_file():
                missing.append(f"{cid}: thiếu nhãn {lp}")
                continue
            try:
                frames = load_video(lp)
                start, end = int(row["frame_start"]), int(row["frame_end"])
                window = [f for f in frames if start <= int(f.get("frameIndex", -1)) <= end]
                if len(window) != end - start + 1:
                    missing.append(f"{cid}: cần {end-start+1} frame nhãn, thấy {len(window)}")
                    continue
                absent = [str(ip / f["name"]) for f in window if not (ip / f["name"]).is_file()]
                if absent:
                    sample = ", ".join(absent[:3]) + (" …" if len(absent) > 3 else "")
                    missing.append(f"{cid}: thiếu {len(absent)}/{len(window)} ảnh, ví dụ: {sample}")
            except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
                missing.append(f"{cid}: không đọc được nhãn ({exc})")
    else:
        missing.append("Chưa thể kiểm tra clip vì DATA_ROOT hoặc thư mục con không sẵn sàng.")
    checks.append(("Ảnh và nhãn theo clip", not missing, "; ".join(missing) if missing else f"đủ {len(ids)} clip"))

    def prepared(cid: str) -> bool:
        out = clip_dir(cfg, cid)
        return (out / "gt.json").is_file() and (out / "images").is_dir()

    checks.append(("Clip hiệu chuẩn C00 đã prepare", prepared("C00"), "cần gt.json và images/"))
    checks.append(("Clip tune T01/T02 đã prepare", all(prepared(cid) for cid in ("T01", "T02")), "cần gt.json và images/ cho cả hai clip"))
    eval_clips = [f"C{i:02d}" for i in range(1, 7)]
    checks.append(("Tập đánh giá C01–C06 đã prepare", all(prepared(cid) for cid in eval_clips), "cần gt.json và images/ cho cả sáu clip"))
    final_cfg = ROOT / "configs" / "final.yaml"
    try:
        final_data = yaml.safe_load(final_cfg.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError):
        final_data = {}
    checks.append(("Cấu hình pilot final.yaml", bool(final_data), "đã có cấu hình" if final_data else "chưa chốt; không tự chọn tham số thay nhóm"))
    guide = ROOT / "guideline" / "GUIDELINE_TRACK.md"
    guide_v1 = guide.is_file() and "v1" in guide.read_text(encoding="utf-8-sig").splitlines()[0]
    checks.append(("Bộ quy tắc guideline v1", guide_v1, "chưa ghi nhận" if not guide_v1 else "đã khóa quy tắc; kết quả người gán C00 được kiểm tra riêng"))

    export_dir = _p(cfg, "exports")
    exports = list(export_dir.glob("*.zip")) if export_dir.is_dir() else []
    checks.append(("Phiên thí nghiệm hiện có", True, f"{len(exports)} export CVAT; timesheet: {_p(cfg, 'timesheet')}"))
    c00_ready, c00_detail = c00_calibration_status(export_dir, _p(cfg, "timesheet"))
    checks.append(("Hiệu chuẩn C00 với người gán", c00_ready, c00_detail))
    cvat_auth = bool(os.environ.get("CVAT_TOKEN")) or bool(os.environ.get("CVAT_USER") and os.environ.get("CVAT_PASSWORD"))
    cvat_ready = bool(os.environ.get("CVAT_HOST") and cvat_auth)
    checks.append(("Thông tin đăng nhập CVAT", cvat_ready, "đã khai báo" if cvat_ready else "cần CVAT_HOST và CVAT_TOKEN (PAT), hoặc CVAT_USER/CVAT_PASSWORD trong .env"))
    failed = 0
    for name, ok, detail in checks:
        print(f"{'OK' if ok else 'CHƯA ĐẠT'}  {name}: {detail}")
        failed += not ok
    if failed:
        print(f"\nCòn {failed} điều kiện chưa đạt. Chạy lại `trackassist doctor` sau khi bổ sung dữ liệu/artefact.")
        raise SystemExit(1)
    else:
        print("\nĐiều kiện đầu vào đã sẵn sàng để tiếp tục quy trình.")


def cmd_stats(args, cfg):
    from .io.bdd import candidate_windows, load_video, window_stats

    root = data_root()
    label_dir = root / "labels" / "box_track_20" / cfg["data"]["split"]
    files = sorted(label_dir.glob("*.json"))
    if not files:
        raise SystemExit(f"Không có file nhãn trong {label_dir}")
    stats, cands = [], []
    h = cfg["data"]["min_box_height"]
    for p in files:
        frames = load_video(p)
        s = window_stats(frames, 0, len(frames), h)
        stats.append({"video_id": p.stem, "n_frames": len(frames), **s})
        for c in candidate_windows(frames, args.length, args.step, args.min_tracks, args.max_tracks, h):
            cands.append({"video_id": p.stem, **c})
    out = _p(cfg, "results")
    _write_csv(out / "stats_val.csv", stats)
    _write_csv(out / "candidate_windows.csv", cands)
    print(f"{len(files)} video → {out / 'stats_val.csv'}; {len(cands)} cửa sổ đạt tiêu chí → {out / 'candidate_windows.csv'}")
    print("Lưu ý: nhãn MOT không có giờ trong ngày; điền time_of_day/scene trong clips.csv sau khi xem ảnh.")


def cmd_track(args, cfg):
    from .track.run import run_tracker

    for cid in args.clip:
        started = datetime.now()
        out = clip_dir(cfg, cid)
        raw = run_tracker(out / "images", cid, cfg, out)
        save_clip(raw, out / "raw.json")
        write_run_json(out / "run_track.json", "track", {k: cfg[k] for k in ("detector", "tracker")}, started)
        print(f"{cid}: {len(raw.tracks)} track thô → {out / 'raw.json'}")


def cmd_refine(args, cfg):
    from .io.cvat_xml import write_cvat_xml
    from .refine.pipeline import refine

    for cid in args.clip:
        started = datetime.now()
        out = clip_dir(cfg, cid)
        raw = load_clip(_need(out / "raw.json", "Chạy `trackassist track` trước."))
        pre, log, stages = refine(raw, cfg["refine"])
        for name, st in stages.items():
            save_clip(st, out / "stages" / f"{name}.json")
        save_clip(pre, out / "pre.json")
        write_cvat_xml(pre, out / "pre.xml", task_name=cid)
        (out / "refine_log.json").write_text(json.dumps(log, ensure_ascii=False, indent=1), encoding="utf-8")
        write_run_json(out / "run_refine.json", "refine", cfg["refine"], started)
        print(f"{cid}: track {log['n_tracks']} · keyframe {log['n_keyframes']} → {out / 'pre.xml'}")


def cmd_qc(args, cfg):
    from .qc.rules import check_clip, write_review_csv
    from .qc.timeline import write_timeline

    for cid in args.clip:
        out = clip_dir(cfg, cid)
        pre = load_clip(_need(out / "pre.json", "Chạy `trackassist refine` trước."))
        issues = check_clip(pre, cfg["qc"])
        write_review_csv(issues, out / "review.csv")
        write_timeline(pre, issues, out / "timeline.html", title=f"Bản nháp {cid}")
        print(f"{cid}: {len(issues)} chỗ cần xem → {out / 'review.csv'}, {out / 'timeline.html'}")


VIZ_STAGES = {"gt": "gt.json", "raw": "raw.json", "cleaned": "stages/cleaned.json", "pre": "pre.json"}


def cmd_viz(args, cfg):
    from .io.cvat_xml import read_cvat_xml
    from .qc.viz import render_video

    out = clip_dir(cfg, args.clip)
    # Thiết kế thí nghiệm: không xem GT của clip hiệu chuẩn/đo/đối chứng trước khi xong phiên.
    if args.stage == "gt" and is_measured_clip(args.clip, cfg) and not args.allow_gt:
        raise SystemExit(
            f"{args.clip} là clip hiệu chuẩn/đo/đối chứng: không xem GT trước khi mọi phiên trên clip này xong. "
            "Đã xong thì thêm --allow-gt."
        )
    if args.stage in VIZ_STAGES:
        src, name = out / VIZ_STAGES[args.stage], args.stage
    else:
        src = Path(args.stage)
        name = src.stem
    _need(src, "Chạy bước tạo ra file này trước.")
    clip = read_cvat_xml(src, args.clip) if src.suffix.lower() in (".zip", ".xml") else load_clip(src)
    images = sorted((out / "images").glob("*.jpg"))
    if not images:
        raise SystemExit(f"Không có ảnh trong {out / 'images'}. Chạy `trackassist prepare` trước.")
    dst = render_video(clip, images, out / f"viz_{name}.mp4", fps=args.fps, title=f"{args.clip} {name}")
    print(f"{args.clip}: {len(clip.tracks)} track → {dst}")


USER_CLIP = re.compile(r"^U\d{2}$")
# "nhap": bản nháp cho dữ liệu tự thêm (U..), clip khói (S..) hay clip tune (T..). Không phải điều kiện đo.
DRAFT_CONDITIONS = ("pilot", "nhap")


def next_user_clip(cfg: dict) -> str:
    runs = _p(cfg, "runs")
    used = {d.name for d in runs.iterdir()} if runs.is_dir() else set()
    for i in range(1, 100):
        cid = f"U{i:02d}"
        if cid not in used:
            return cid
    raise SystemExit("Đã dùng hết mã U01–U99. Xoá bớt dữ liệu tự thêm trong runs/.")


def cmd_import(args, cfg):
    from .io.media import IMAGE_EXT, VIDEO_EXT, extract_images, extract_video

    src = Path(args.source)
    if not src.exists():
        raise SystemExit(f"Không thấy {src}")
    cid = args.clip or next_user_clip(cfg)
    if not USER_CLIP.match(cid):
        raise SystemExit("Dữ liệu tự thêm dùng mã U01–U99 để không lẫn với clip đo (C/K) và clip tune (T).")
    out = clip_dir(cfg, cid)
    if out.exists() and any(out.iterdir()):
        raise SystemExit(f"{cid} đã có trong {out.parent}. Chọn mã khác hoặc xoá thư mục cũ.")
    im = cfg.get("import", {})
    max_width = args.max_width if args.max_width is not None else im.get("max_width", 1280)
    max_frames = args.max_frames or im.get("max_frames", 300)
    started = datetime.now()
    try:
        if src.suffix.lower() in VIDEO_EXT:
            info = extract_video(
                src,
                out / "images",
                start_s=args.start,
                duration_s=args.duration or im.get("duration_s", 10),
                fps=args.fps or im.get("fps", 5),
                max_width=max_width,
                max_frames=max_frames,
            )
        elif src.is_dir() or src.suffix.lower() == ".zip":
            info = extract_images(src, out / "images", max_frames=max_frames, every=args.every, max_width=max_width)
        else:
            exts = ", ".join(sorted(VIDEO_EXT | {".zip"}))
            raise SystemExit(f"{src.name}: chỉ nhận video ({exts}) hoặc thư mục ảnh ({', '.join(sorted(IMAGE_EXT))}).")
    except BaseException:
        shutil.rmtree(out, ignore_errors=True)
        raise
    # File tải qua web được lưu thành "<ngày-giờ>_<tên gốc>": chỉ giữ tên gốc để hiển thị.
    shown = re.sub(r"^\d{8}-\d{6}(?:-\d+)?_", "", src.name)
    info.update({"clip_id": cid, "name": args.name or Path(shown).stem, "source": shown, "added": started.isoformat(timespec="seconds")})
    if "uploads" in cfg["paths"] and src.resolve().parent == _p(cfg, "uploads").resolve():
        info["upload"] = src.name  # tải lên qua web: xoá clip thì xoá luôn file này
    (out / "source.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{cid}: {info['frames']} ảnh {info['width']}×{info['height']} từ {src.name} → {out / 'images'}")


def _save_cvat_task(out: Path, name: str, info: dict, condition: str, update: bool = False) -> None:
    """Ghi task vào ``runs/<clip>/cvat_tasks.json``. ``update``: chỉ cập nhật các khoá trong ``info``."""
    path = out / "cvat_tasks.json"
    tasks = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    if update and name in tasks:
        tasks[name].update(info)
    else:
        tasks[name] = {**info, "condition": condition, "created": datetime.now().isoformat(timespec="seconds")}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(tasks, ensure_ascii=False, indent=1), encoding="utf-8")


def export_path(cfg: dict, clip: str, condition: str) -> Path:
    """Nơi `cvat pull` lưu bản kéo về: exports/ cho phiên đo, runs/<clip>/ cho bản nháp tự do."""
    if condition == "nhap":
        return clip_dir(cfg, clip) / "cvat.zip"  # không vào exports/: không dùng để đo
    return _p(cfg, "exports") / f"{clip}_{condition}.zip"


def cmd_cvat(args, cfg):
    if args.condition == "nhap" and is_measured_clip(args.clip, cfg):
        raise SystemExit(f"{args.clip} là clip đo: dùng điều kiện baseline/pilot/doi_chung/hieu_chuan, không dùng 'nhap'.")
    eval_clips = {f"C{i:02d}" for i in range(1, 7)}
    if args.action == "push" and args.clip in eval_clips and args.condition in {"baseline", "pilot"}:
        ready, detail = c00_calibration_status(_p(cfg, "exports"), _p(cfg, "timesheet"))
        if not ready:
            print(f"CẢNH BÁO: C00 chưa có đủ kết quả trong CVAT local này ({detail}). Tiếp tục theo yêu cầu chạy thí nghiệm local với guideline v1 kỹ thuật chưa qua hiệu chuẩn.")
    from .cvat import client

    name = client.task_name(args.clip, args.condition)
    out = clip_dir(cfg, args.clip)
    if args.action == "push":
        images = sorted((out / "images").glob("*.jpg"))
        if not images:
            raise SystemExit(f"Không có ảnh trong {out / 'images'}. Chạy `trackassist prepare` (hoặc `import`) trước.")
        xml = None
        if args.condition in DRAFT_CONDITIONS:
            xml = _need(out / "pre.xml", "Chạy `trackassist refine` trước.")
        info = client.push(images, name, xml, image_quality=cfg["cvat"]["image_quality"])
        _save_cvat_task(out, name, info, args.condition)
        print(f"Đã tạo {name}: {info['url']}")
    elif args.action == "pull":
        dst = export_path(cfg, args.clip, args.condition)
        res = client.pull(name, dst)
        info = {
            "pulled_at": datetime.now().isoformat(timespec="seconds"),
            "pulled_updated": res["updated"],
            "export": str(dst),
        }
        if res.get("task_id") is not None:
            info["task_id"] = res["task_id"]
        _save_cvat_task(out, name, info, args.condition, update=True)
        print(f"Đã xuất {name} → {dst}")
        if res["previous"]:
            print(f"Bản kéo về trước được giữ ở {res['previous']}")
    elif args.action == "roundtrip":
        # W1-08: đẩy bản nháp lên, kéo về ngay, so keyframe/cờ.
        from .eval.edits import count_pilot
        from .io.cvat_xml import read_cvat_xml

        name = client.task_name(args.clip, "roundtrip")
        images = sorted((out / "images").glob("*.jpg"))
        src = args.xml or out / "pre.xml"
        client.push(images, name, _need(Path(src), "Cần file XML để thử."))
        dst = out / "roundtrip.zip"
        client.pull(name, dst)
        sent, back = read_cvat_xml(Path(src)), read_cvat_xml(dst)
        diff = count_pilot(sent, back)
        ok = diff["total"] == 0 and diff["kf_removed"] == 0 and diff["label_changes"] == 0
        print(json.dumps(diff, ensure_ascii=False))
        print("KHỚP: CVAT giữ nguyên keyframe, cờ và nhãn." if ok else "LỆCH: xem các số khác 0 ở trên.")


def export_key(path: Path) -> tuple[str, str] | None:
    """(clip, điều kiện) của một file kéo về từ CVAT, hoặc None nếu tên không đúng mẫu."""
    path = Path(path)
    m = EXPORT_NAME.match(path.stem)
    if m:
        return m["clip"], m["cond"]
    if NHAP_EXPORT.match(path.stem) and CLIP_ID.match(path.parent.name):
        return path.parent.name, "nhap"
    return None


def _eval_export(path: Path, cfg: dict) -> dict:
    """Chấm một file export. Có GT thì tính MOTA/IDF1…; không có GT thì chỉ đếm công sửa."""
    from .eval.edits import _keyframes, count_baseline, count_pilot
    from .eval.mot_metrics import evaluate
    from .io.bdd import load_ignore
    from .io.cvat_xml import read_cvat_xml

    key = export_key(path)
    if key is None:
        raise SystemExit(
            f"{path.name}: tên file cần dạng <clip>_<dieu_kien>.zip (ví dụ C01_pilot.zip) "
            "hoặc runs/<clip>/cvat.zip"
        )
    cid, cond = key
    out = clip_dir(cfg, cid)
    final = read_cvat_xml(path, cid)
    row = {"clip_id": cid, "dieu_kien": cond, "export": path.name}
    has_gt = (out / "gt.json").is_file()
    if has_gt:
        gt = load_clip(out / "gt.json")
        if final.frames != gt.frames:
            raise SystemExit(f"{path.name}: {final.frames} frame, GT có {gt.frames}")
        met = evaluate(gt, final, load_ignore(out / "ignore.json"), cfg["eval"]["iou_thr"], cfg["data"]["min_box_height"])
        row.update({k: (round(v, 4) if isinstance(v, float) else v) for k, v in met.items()})
    elif cond != "nhap":
        print(f"{path.name}: {cid} chưa có gt.json, chỉ đếm công sửa (chạy `trackassist prepare` để có MOTA/IDF1).")
    ratio = None
    if cond in DRAFT_CONDITIONS:
        pre = load_clip(_need(out / "pre.json", "Thiếu bản nháp của clip này."))
        ed = count_pilot(pre, final, cfg["eval"]["same_keyframe_iou"])
        n_pre = sum(len(_keyframes(t)) for t in pre.tracks)
        ratio = round(ed["kf_kept"] / n_pre, 4) if n_pre else None
    else:
        ed = count_baseline(final)
    row.update({f"edits_{k}": v for k, v in ed.items()})
    # Không cần GT: tỷ lệ keyframe của bản nháp mà người sửa giữ nguyên.
    row["kf_kept_ratio"] = ratio
    row["co_gt"] = int(has_gt)
    row["danh_gia_luc"] = datetime.now().isoformat(timespec="seconds")
    return row


def cmd_eval(args, cfg):
    from .eval.effort import estimate_effort
    from .eval.mot_metrics import evaluate
    from .io.bdd import load_ignore

    results = _p(cfg, "results")
    if args.machine:
        rows = []
        for cid in args.clip or [r["clip_id"] for r in read_clips_csv(cfg)]:
            out = clip_dir(cfg, cid)
            if not (out / "stages").is_dir() or not (out / "gt.json").is_file():
                print(f"{cid}: bỏ qua (chưa có stages/ hoặc gt.json)")
                continue
            gt = load_clip(out / "gt.json")
            ign = load_ignore(out / "ignore.json")
            for stage in ("raw", "cleaned", "pre"):
                st = load_clip(out / "stages" / f"{stage}.json")
                met = evaluate(gt, st, ign, cfg["eval"]["iou_thr"], cfg["data"]["min_box_height"])
                kf = [sum(1 for b in t.boxes if b.keyframe and not b.outside) for t in st.tracks]
                row = {"clip_id": cid, "stage": stage, **{k: round(v, 4) if isinstance(v, float) else v for k, v in met.items()}}
                row["kf_per_track"] = round(mean(kf), 2) if kf else 0
                row.update(estimate_effort(st, gt) if stage == "pre" else {})
                rows.append(row)
        machine_path = results / "machine.csv"
        # A scoped run must not discard measurements from other clips (for
        # example T01/T02 tuning results when adding one real-world pilot).
        if args.clip and machine_path.is_file():
            selected = set(args.clip)
            with machine_path.open(encoding="utf-8-sig", newline="") as fh:
                previous = [r for r in csv.DictReader(fh) if r.get("clip_id") not in selected]
            rows = previous + rows
        _write_csv(machine_path, rows)
        print(f"{len(rows)} dòng → {machine_path}")
        return

    if args.export:
        exports = [Path(p) for p in args.export]
    else:
        exports = sorted(_p(cfg, "exports").glob("*.zip")) + sorted(_p(cfg, "runs").glob("*/cvat.zip"))
    if not exports:
        raise SystemExit("Không có file export nào.")
    # Phiên đo → results/sessions.csv (dùng cho báo cáo); bản nháp tự do → results/nhap_sessions.csv (không trộn).
    targets = {"main": results / "sessions.csv", "nhap": results / "nhap_sessions.csv"}
    tables: dict[str, dict] = {"main": {}, "nhap": {}}
    if args.export:  # chấm vài file: giữ các dòng cũ của file khác
        for k, path in targets.items():
            if path.is_file():
                tables[k] = {(r["clip_id"], r["dieu_kien"]): r for r in csv.DictReader(path.open(encoding="utf-8-sig"))}
    touched, failed = set(), []
    for p in exports:
        try:
            row = _eval_export(p, cfg)
        except SystemExit as exc:  # một file hỏng không chặn các file khác
            failed.append(f"{p.name}: {exc}")
            print(f"BỎ QUA {p.name}: {exc}")
            continue
        k = "nhap" if row["dieu_kien"] == "nhap" else "main"
        tables[k][(row["clip_id"], row["dieu_kien"])] = row
        touched.add(k)
        q = f"MOTA {float(row['mota']):.3f} · IDF1 {float(row['idf1']):.3f} · IDSW {row['num_switches']}" if row.get("mota") is not None else "không có GT"
        kept = f" · giữ {float(row['kf_kept_ratio']):.0%} keyframe nháp" if row.get("kf_kept_ratio") not in (None, "") else ""
        print(f"{p.name}: {q} · thao tác {row['edits_total']}{kept}")
    for k in touched | ({"main"} if not args.export else set()):
        rows = sorted(tables[k].values(), key=lambda r: (r["clip_id"], r["dieu_kien"]))
        if rows or targets[k].is_file():
            _write_csv(targets[k], rows)
            print(f"→ {targets[k]}")
    if failed:
        raise SystemExit(f"{len(failed)} file không chấm được:\n" + "\n".join(failed))


def cmd_sweep(args, cfg):
    from .eval.effort import estimate_effort
    from .eval.mot_metrics import evaluate
    from .io.bdd import load_ignore
    from .refine.pipeline import refine

    grid = yaml.safe_load(Path(args.grid).read_text(encoding="utf-8"))["grid"]
    keys = list(grid)
    combos = list(itertools.product(*(grid[k] for k in keys)))
    needs_track = any(k.split(".")[0] in ("detector", "tracker") for k in keys)
    print(f"{len(combos)} tổ hợp × {len(args.clip)} clip{' (chạy lại tracker)' if needs_track else ''}")
    results = _p(cfg, "results")
    sweep_path = results / "sweep.csv"
    signature = hashlib.sha256(
        json.dumps({"clips": args.clip, "grid": grid, "config": cfg}, sort_keys=True).encode()
    ).hexdigest()[:16]
    checkpoint = results / f"sweep_{signature}.csv"
    # Keep finished combinations so an interrupted CPU/GPU sweep can resume.
    # Tracker outputs are cached per clip/config on disk rather than held in RAM.
    combo_values = {tuple(str(v) for v in combo): combo for combo in combos}
    rows_by_combo = {}
    if args.resume and checkpoint.is_file():
        for old in csv.DictReader(checkpoint.open(encoding="utf-8-sig")):
            key = tuple(str(old.get(k, "")) for k in keys)
            if key in combo_values:
                restored = dict(old)
                restored.update(dict(zip(keys, combo_values[key])))
                for metric in ("est_total", "num_switches", "mota", "idf1"):
                    if metric in restored:
                        restored[metric] = float(restored[metric])
                rows_by_combo[key] = restored
    for combo in combos:
        combo_key = tuple(str(v) for v in combo)
        if combo_key in rows_by_combo:
            continue
        c = cfg
        for k, v in zip(keys, combo):
            c = set_dotted(c, k, v)
        per_clip = []
        for cid in args.clip:
            out = clip_dir(cfg, cid)
            gt = load_clip(_need(out / "gt.json", "Chạy `trackassist prepare` trước."))
            if needs_track:
                track_cfg = {k: c[k] for k in ("detector", "tracker")}
                tkey = hashlib.sha256(json.dumps(track_cfg, sort_keys=True).encode()).hexdigest()[:16]
                raw_path = out / "sweep" / f"raw_{tkey}.json"
                if not raw_path.is_file():
                    from .track.run import run_tracker
                    raw = run_tracker(out / "images", cid, c, out / "sweep")
                    save_clip(raw, raw_path)
                raw = load_clip(raw_path)
            else:
                raw = load_clip(_need(out / "raw.json", "Chạy `trackassist track` trước."))
            pre, _, _ = refine(raw, c["refine"])
            met = evaluate(gt, pre, load_ignore(out / "ignore.json"), c["eval"]["iou_thr"], c["data"]["min_box_height"])
            eff = estimate_effort(pre, gt)
            per_clip.append({**met, **eff})
        row = {k: v for k, v in zip(keys, combo)}
        for m in ("est_total", "num_switches", "mota", "idf1"):
            row[m] = round(mean(r[m] for r in per_clip), 4)
        rows_by_combo[combo_key] = row
        _write_csv(checkpoint, list(rows_by_combo.values()))
        print(f"Hoàn tất {len(rows_by_combo)}/{len(combos)} tổ hợp")
    rows = list(rows_by_combo.values())
    rows.sort(key=lambda r: (r["est_total"], -r["idf1"]))
    _write_csv(results / "sweep.csv", rows)
    checkpoint.unlink(missing_ok=True)
    best = {}
    for k in keys:
        node = best
        parts = k.split(".")
        for p in parts[:-1]:
            node = node.setdefault(p, {})
        node[parts[-1]] = rows[0][k]
    (results / "sweep_best.yaml").write_text(
        "# Tổ hợp có công sửa ước lượng thấp nhất. Duyệt rồi chép vào configs/final.yaml.\n" + yaml.safe_dump(best, sort_keys=False),
        encoding="utf-8",
    )
    print(f"Tốt nhất: {rows[0]} → {results / 'sweep.csv'}, {results / 'sweep_best.yaml'}")


def nhap_phien(cfg: dict, text: str) -> dict:
    """Thêm các phiên trong CSV của extension vào timesheet (và bảng phân công).

    Chỉ nhận dòng ``read_timesheet`` đọc được; phiên đã có trong timesheet thì bỏ qua, không ghi đè.
    """
    import csv
    import io
    import tempfile

    from .eval.timesheet import COLUMNS, read_timesheet
    from .ui.plan import add_session, allowed_conditions
    from .ui.timer import CLIP_RE, SessionTimer

    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    missing = [c for c in COLUMNS if c not in (reader.fieldnames or [])]
    if missing:
        raise ValueError(f"File không đúng dạng timesheet, thiếu cột: {', '.join(missing)}. Dùng nút Xuất timesheet N1-02A trong extension.")
    ts = _p(cfg, "timesheet")
    have = {(s.clip_id, s.dieu_kien) for s in read_timesheet(ts)[0]} if ts.is_file() else set()
    out = {"added": [], "skipped": [], "problems": []}
    for row in reader:
        clip, cond = (row["clip_id"] or "").strip(), (row["dieu_kien"] or "").strip()
        name = f"{clip} {cond}"
        with tempfile.TemporaryDirectory() as tmp:  # kiểm từng dòng bằng đúng hàm mà báo cáo dùng
            one = Path(tmp) / "mot_dong.csv"
            with one.open("w", encoding="utf-8", newline="") as fh:
                w = csv.DictWriter(fh, fieldnames=COLUMNS, extrasaction="ignore")
                w.writeheader()
                w.writerow(row)
            ok, problems = read_timesheet(one)
        problems = [p.split(": ", 1)[-1] for p in problems]
        if not ok or not CLIP_RE.match(clip) or cond not in allowed_conditions(clip):
            out["problems"].append(f"{name}: {'; '.join(problems) or 'phiên không hợp lệ'}")
        elif (clip, cond) in have:
            out["skipped"].append(name)
        else:
            SessionTimer(ts.parent / ".timer.json", ts)._append(row)
            have.add((clip, cond))
            out["added"].append(name)
            out["problems"] += [f"{name}: {p}" for p in problems]  # vd quá 60 phút: vẫn ghi, nhưng nhắc
            if "phan_cong" in cfg["paths"]:
                add_session(_p(cfg, "phan_cong"), clip, cond)
    return out


def cmd_nhap_phien(args, cfg):
    try:
        res = nhap_phien(cfg, Path(args.file).read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
    print(f"Đã thêm {len(res['added'])} phiên vào {_p(cfg, 'timesheet')}: {', '.join(res['added']) or 'không có'}")
    if res["skipped"]:
        print(f"Bỏ qua vì timesheet đã có: {', '.join(res['skipped'])}")
    for p in res["problems"]:
        print(f"  [kiểm lại] {p}")


def cmd_report(args, cfg):
    from .report.build import build_report

    res = build_report(
        _p(cfg, "results") / "sessions.csv", _p(cfg, "timesheet"), _p(cfg, "results"), report_dir(cfg), cfg["targets"],
        mo_phong=bool(cfg.get("mo_phong", {}).get("enabled")),
    )
    rep = report_dir(cfg)
    print(f"{res['sessions']} phiên, {res['pairs']} cặp baseline–pilot → {rep / 'results.md'}, {rep / 'results.html'}")
    for name, ok in res["checks"]:
        print(f"  {'Đạt' if ok else 'Chưa đạt'}: {name}")
    for p in res["problems"]:
        print(f"  [kiểm lại] {p}")


def cmd_ui(args, cfg):
    import threading
    import webbrowser

    try:
        import uvicorn

        from .ui.server import create_app
    except ImportError as exc:
        raise SystemExit("Chưa cài fastapi/uvicorn: pip install -r requirements.txt") from exc
    config_path = str(Path(args.config).resolve()) if args.config else None
    app = create_app(cfg, config_path)
    url = f"http://{args.host}:{args.port}"
    print(f"Giao diện trackassist: {url}  (Ctrl+C để dừng)")
    if not args.no_browser:
        threading.Timer(1.0, webbrowser.open, [url]).start()
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


def cmd_demo(args, cfg):
    """Chạy toàn luồng trên dữ liệu tổng hợp (không cần ảnh, CVAT hay ultralytics)."""
    from .eval.edits import count_baseline
    from .eval.effort import estimate_effort
    from .eval.mot_metrics import evaluate
    from .io.cvat_xml import write_cvat_xml
    from .qc.rules import check_clip, write_review_csv
    from .qc.timeline import write_timeline
    from .refine.pipeline import refine
    from .synth import make_detections, make_gt
    from .track.run import detections_to_clip

    out = _p(cfg, "runs") / "demo"
    gt = make_gt(args.seed)
    raw = detections_to_clip(gt.clip_id, gt.width, gt.height, gt.frames, make_detections(gt, args.seed))
    pre, log, stages = refine(raw, cfg["refine"])
    save_clip(gt, out / "gt.json")
    save_clip(pre, out / "pre.json")
    write_cvat_xml(pre, out / "pre.xml")
    issues = check_clip(pre, cfg["qc"])
    write_review_csv(issues, out / "review.csv")
    write_timeline(pre, issues, out / "timeline.html", title="Bản nháp demo (dữ liệu tổng hợp)")
    print(f"GT: {len(gt.tracks)} track · tracker thô: {len(raw.tracks)} track")
    print(f"{'bước':8} {'track':>5} {'keyframe':>8} {'MOTA':>6} {'IDF1':>6} {'IDSW':>5}")
    for name, st in stages.items():
        m = evaluate(gt, st)
        kf = sum(1 for t in st.tracks for b in t.boxes if b.keyframe and not b.outside)
        print(f"{name:8} {len(st.tracks):>5} {kf:>8} {m['mota']:>6.3f} {m['idf1']:>6.3f} {m['num_switches']:>5}")
    from .refine.sparsify import sparsify_track

    manual = Clip(gt.clip_id, gt.width, gt.height, gt.frames, [sparsify_track(t, gt.frames) for t in gt.tracks])
    print(f"Thao tác nếu gán tay (GT thưa hoá): {count_baseline(manual)['total']}")
    print(f"Công sửa bản nháp ước lượng (heuristic dùng khi dò tham số): {estimate_effort(pre, gt)['est_total']}")
    print(f"{len(issues)} chỗ cần xem → {out / 'timeline.html'}")


# ------------------------------------------------------------------ parser


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="trackassist", description="Track nháp YOLO + ByteTrack → CVAT → đo công sửa (đề N1-02A).")
    ap.add_argument("--config", help="file YAML ghi đè configs/default.yaml (ví dụ configs/final.yaml)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("doctor", help="kiểm tra dữ liệu và trạng thái sẵn sàng thí nghiệm")
    p.add_argument("--clip", nargs="*", help="clip cần kiểm tra; mặc định toàn bộ clips.csv")
    p.set_defaults(func=cmd_doctor)

    p = sub.add_parser("prepare", help="cắt clip từ BDD100K theo clips/clips.csv, đổi GT sang MOT")
    p.add_argument("--clip", nargs="*", help="chỉ chuẩn bị các clip này")
    p.set_defaults(func=cmd_prepare)

    p = sub.add_parser("stats", help="thống kê nhãn val và liệt kê cửa sổ 50 frame đạt tiêu chí")
    p.add_argument("--length", type=int, default=50)
    p.add_argument("--step", type=int, default=10)
    p.add_argument("--min-tracks", type=int, default=8)
    p.add_argument("--max-tracks", type=int, default=20)
    p.set_defaults(func=cmd_stats)

    for name, func, hlp in (
        ("track", cmd_track, "chạy YOLO + tracker, ra raw.json"),
        ("refine", cmd_refine, "dọn dẹp, nối ID, thưa hoá keyframe, ra pre.json + pre.xml"),
        ("qc", cmd_qc, "danh sách chỗ nghi ngờ (review.csv) + timeline.html"),
    ):
        p = sub.add_parser(name, help=hlp)
        p.add_argument("clip", nargs="+", help="mã clip, ví dụ C01 T01")
        p.set_defaults(func=func)

    p = sub.add_parser("import", help="thêm video hoặc bộ ảnh của mình thành clip U01, U02… (không có GT)")
    p.add_argument("source", help="file video (.mp4…), file .zip ảnh hoặc thư mục ảnh")
    p.add_argument("--clip", help="mã U01–U99; bỏ trống = mã trống đầu tiên")
    p.add_argument("--name", help="tên hiển thị")
    p.add_argument("--start", type=float, default=0.0, help="video: giây bắt đầu")
    p.add_argument("--duration", type=float, help="video: số giây lấy (mặc định theo config)")
    p.add_argument("--fps", type=float, help="video: số ảnh mỗi giây (mặc định 5 như BDD100K)")
    p.add_argument("--every", type=int, default=1, help="ảnh: cứ N ảnh lấy 1")
    p.add_argument("--max-frames", type=int, help="giới hạn số ảnh")
    p.add_argument("--max-width", type=int, help="thu nhỏ ảnh rộng hơn số px này (0 = giữ nguyên)")
    p.set_defaults(func=cmd_import)

    p = sub.add_parser("viz", help="vẽ track lên ảnh thành video mp4 (xem lỗi ID bằng mắt)")
    p.add_argument("clip", help="mã clip, ví dụ T01")
    p.add_argument("--stage", default="raw", help="gt | raw | cleaned | pre, hoặc đường dẫn file .json / export .zip")
    p.add_argument("--fps", type=float, default=5.0)
    p.add_argument("--allow-gt", action="store_true", help="cho xem GT của clip C/K (chỉ khi mọi phiên trên clip đã xong)")
    p.set_defaults(func=cmd_viz)

    p = sub.add_parser("cvat", help="đẩy clip/bản nháp lên CVAT, kéo bản đã sửa về")
    p.add_argument("action", choices=["push", "pull", "roundtrip"])
    p.add_argument("--clip", required=True)
    p.add_argument(
        "--condition",
        choices=["baseline", "pilot", "doi_chung", "hieu_chuan", "nhap"],
        default="pilot",
        help="nhap = bản nháp cho dữ liệu tự thêm/clip thử, không dùng cho clip đo C/K",
    )
    p.add_argument("--xml", help="roundtrip: file XML để thử (mặc định pre.xml của clip)")
    p.set_defaults(func=cmd_cvat)

    p = sub.add_parser("eval", help="MOTA/IDF1/IDSW + đếm thao tác cho file export; --machine cho các bước của tool")
    p.add_argument("--export", nargs="*", help="file export; bỏ trống = mọi file trong exports/")
    p.add_argument("--machine", action="store_true", help="đo raw/cleaned/pre so với GT (không cần người)")
    p.add_argument("--clip", nargs="*")
    p.set_defaults(func=cmd_eval)

    p = sub.add_parser("sweep", help="dò tham số trên clip tune")
    p.add_argument("--clip", nargs="+", default=["T01", "T02"])
    p.add_argument("--grid", default=str(ROOT / "configs" / "sweep.yaml"))
    p.add_argument("--resume", action="store_true", help="tiếp tục từ các tổ hợp đã ghi trong results/sweep.csv")
    p.set_defaults(func=cmd_sweep)

    p = sub.add_parser("report", help="bảng + biểu đồ baseline vs pilot")
    p.set_defaults(func=cmd_report)

    p = sub.add_parser("nhap-phien", help="thêm các phiên extension đã đo (CSV) vào timesheet")
    p.add_argument("file", help="file timesheet_extension_*.csv xuất từ trang Lịch sử của extension")
    p.set_defaults(func=cmd_nhap_phien)

    p = sub.add_parser("ui", help="mở giao diện web: bảng clip, bấm giờ phiên")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true", help="không tự mở trình duyệt")
    p.set_defaults(func=cmd_ui)

    p = sub.add_parser("demo", help="chạy thử toàn luồng trên dữ liệu tổng hợp")
    p.add_argument("--seed", type=int, default=0)
    p.set_defaults(func=cmd_demo)
    return ap


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    load_dotenv()
    args = build_parser().parse_args(argv)
    cfg = load_config(args.config)
    args.func(args, cfg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
