"""Sinh dữ liệu đối chiếu cho test JS: kết quả do code Python của repo tính.

    python extension/tests/tao_mau.py            # dữ liệu tổng hợp -> extension/tests/fixtures/mau.json
    python extension/tests/tao_mau.py --that F   # thêm clip thật trong runs/ -> file F (không lên git)
"""

import argparse
import copy
import json
import math
import random
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = next(p for p in [*HERE.parents, Path.cwd()] if (p / "trackassist" / "schema.py").is_file())
sys.path.insert(0, str(ROOT))

from trackassist.config import load_config  # noqa: E402
from trackassist.eval.edits import count_baseline, count_pilot  # noqa: E402
from trackassist.eval.mot_metrics import evaluate  # noqa: E402
from trackassist.io.bdd import load_ignore  # noqa: E402
from trackassist.io.cvat_xml import read_cvat_xml  # noqa: E402
from trackassist.qc.rules import check_clip  # noqa: E402
from trackassist.refine.pipeline import refine  # noqa: E402
from trackassist.schema import load_clip  # noqa: E402
from trackassist.synth import make_detections, make_gt  # noqa: E402
from trackassist.track.run import detections_to_clip  # noqa: E402

CFG = load_config(None)
FINAL = load_config(ROOT / "configs" / "final.yaml")


def human_edit(pre, seed):
    """Bản nháp sau khi "người" sửa: dời box, thêm/bỏ keyframe, xoá track, đổi nhãn, tách ID."""
    rng = random.Random(seed)
    c = copy.deepcopy(pre)
    if c.tracks:
        c.tracks.pop(rng.randrange(len(c.tracks)))
    for t in c.tracks:
        for b in t.boxes:
            if rng.random() < 0.2:
                b.x1 += 4
                b.y2 -= 3
            if rng.random() < 0.05:
                b.occluded = not b.occluded
        if len(t.boxes) > 4 and rng.random() < 0.4:
            t.boxes.pop(rng.randrange(1, len(t.boxes) - 1))
        if rng.random() < 0.2:
            t.label = "truck"
    long = [t for t in c.tracks if len(t.boxes) > 6]
    if long:
        t = long[0]
        new = copy.deepcopy(t)
        new.id = c.next_id()
        mid = len(t.boxes) // 2
        new.boxes, t.boxes = t.sorted_boxes()[mid:], t.sorted_boxes()[:mid]
        t.boxes[-1].outside = True
        c.tracks.append(new)
    return c


def byte_track(dets, width, height):
    """Track do ByteTrack của ultralytics trả về, theo từng frame: [id, lớp, điểm, box]."""
    from ultralytics.engine.results import Boxes
    from ultralytics.trackers.byte_tracker import BYTETracker
    from ultralytics.utils import IterableSimpleNamespace

    tracker = BYTETracker(IterableSimpleNamespace(**CFG["tracker"]))
    out = []
    for fr in dets:
        rows = np.array([[*b, s, cls] for _, cls, s, b in fr], dtype=np.float32).reshape(-1, 6)
        rows = tracker.update(Boxes(rows, (height, width)))
        out.append([[int(r[4]), int(r[6]), float(r[5]), [float(v) for v in r[:4]]] for r in rows])
    return out


def clean(d):
    return {k: (None if isinstance(v, float) and math.isnan(v) else v) for k, v in d.items()}


def case(name, gt, pre, final, ignore=None):
    out = {"name": name, "pre": pre.to_dict(), "final": final.to_dict()}
    # to_dict làm tròn 2 số lẻ: tính trên đúng dữ liệu đã làm tròn mà JS nhận.
    pre, final = type(pre).from_dict(out["pre"]), type(pre).from_dict(out["final"])
    out["pilot"] = count_pilot(pre, final)
    out["baseline"] = count_baseline(final)
    out["qc_pre"] = [vars(i) for i in check_clip(pre, CFG["qc"])]
    out["qc_final"] = [vars(i) for i in check_clip(final, CFG["qc"])]
    if gt is not None:
        out["gt"] = gt.to_dict()
        gt = type(pre).from_dict(out["gt"])
        out["ignore"] = ignore or {}
        out["mot_pre"] = clean(evaluate(gt, pre, ignore))
        out["mot_final"] = clean(evaluate(gt, final, ignore))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--that", metavar="FILE")
    args = ap.parse_args()
    cases = []
    for seed in range(6):
        gt = make_gt(seed)
        # bỏ box lộn ngược (nhiễu quanh vật sát mép ảnh)
        dets = [[d for d in fr if d[3][2] - d[3][0] > 2 and d[3][3] - d[3][1] > 2] for fr in make_detections(gt, seed)]
        raw = detections_to_clip(gt.clip_id, gt.width, gt.height, gt.frames, dets)
        cfg = (CFG if seed % 2 else FINAL)["refine"]
        raw_dict = raw.to_dict()
        pre, _, _ = refine(type(raw).from_dict(raw_dict), cfg)
        ign = {3: [(100.0, 300.0, 400.0, 600.0)]} if seed == 2 else {}
        c = case(f"syn{seed}", gt, pre, human_edit(pre, seed), ign)
        c["raw"], c["refine_cfg"] = raw_dict, cfg
        c["bytetrack"] = byte_track(dets, gt.width, gt.height)
        c["dets"] = [[[tid, cls, round(s, 6), [round(v, 4) for v in b]] for tid, cls, s, b in fr] for fr in dets]
        cases.append(c)
    (HERE / "fixtures").mkdir(exist_ok=True)
    (HERE / "fixtures" / "mau.json").write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")
    print(len(cases), "clip tổng hợp")
    if args.that:
        real = []
        for d in sorted((ROOT / "runs").iterdir()):
            if not (d / "pre.json").is_file():
                continue
            pre = load_clip(d / "pre.json")
            gt = load_clip(d / "gt.json") if (d / "gt.json").is_file() else None
            z = ROOT / "exports" / f"{d.name}_pilot.zip"
            final = read_cvat_xml(z, d.name) if z.is_file() else human_edit(pre, 1)
            real.append(case(d.name, gt, pre, final, load_ignore(d / "ignore.json")))
        Path(args.that).write_text(json.dumps(real, ensure_ascii=False), encoding="utf-8")
        print(len(real), "clip thật:", ", ".join(r["name"] for r in real))


if __name__ == "__main__":
    main()
