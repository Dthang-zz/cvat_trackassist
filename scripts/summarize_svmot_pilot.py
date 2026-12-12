"""Build a compact chart and report for the real SVMOT pilot run."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
RUN = ROOT / "runs" / "S01"
OUT = ROOT / "results" / "svmot_S01"


def main() -> None:
    rows = list(csv.DictReader((ROOT / "results" / "machine.csv").open(encoding="utf-8-sig")))
    rows = [r for r in rows if r["clip_id"] == "S01"]
    order = {"raw": 0, "cleaned": 1, "pre": 2}
    rows.sort(key=lambda r: order[r["stage"]])
    if [r["stage"] for r in rows] != ["raw", "cleaned", "pre"]:
        raise SystemExit("Need raw, cleaned and pre rows in results/machine.csv")
    OUT.mkdir(parents=True, exist_ok=True)
    keys = ["stage", "mota", "idf1", "num_switches", "num_false_positives", "num_misses", "num_objects", "num_predictions", "n_gt_tracks", "n_hyp_tracks", "kf_per_track", "est_total"]
    with (OUT / "stage_metrics.csv").open("w", newline="", encoding="utf-8-sig") as fh:
        writer = csv.DictWriter(fh, fieldnames=keys)
        writer.writeheader()
        writer.writerows({k: r.get(k, "") for k in keys} for r in rows)

    stages = [r["stage"] for r in rows]
    colors = ["#5271a8", "#ed9b40", "#328b67"]
    fig, axes = plt.subplots(2, 2, figsize=(12, 7.2), constrained_layout=True)
    fig.suptitle("SVMOT held-out pilot · S01 · detector + ByteTrack + refine", fontsize=15, fontweight="bold")

    ax = axes[0, 0]
    x = range(len(rows))
    ax.bar([i - 0.18 for i in x], [float(r["mota"]) * 100 for r in rows], width=0.36, label="MOTA", color="#5271a8")
    ax.bar([i + 0.18 for i in x], [float(r["idf1"]) * 100 for r in rows], width=0.36, label="IDF1", color="#47a88a")
    ax.set_xticks(list(x), stages)
    ax.set_ylabel("%")
    ax.set_title("Tracking quality vs GT")
    ax.legend(frameon=False)
    ax.grid(axis="y", alpha=0.22)

    ax = axes[0, 1]
    fp = [int(r["num_false_positives"]) for r in rows]
    misses = [int(r["num_misses"]) for r in rows]
    ax.bar(stages, fp, label="False positives", color="#d86c5c")
    ax.bar(stages, misses, bottom=fp, label="Misses", color="#e3b84b")
    ax.set_title("Errors (object-frame counts)")
    ax.legend(frameon=False)
    ax.grid(axis="y", alpha=0.22)

    ax = axes[1, 0]
    kf = [round(float(r["kf_per_track"]) * int(r["n_hyp_tracks"])) for r in rows]
    bars = ax.bar(stages, kf, color=colors)
    ax.bar_label(bars, padding=3)
    ax.set_title("Machine-created keyframes")
    ax.set_ylabel("keyframes")
    ax.grid(axis="y", alpha=0.22)

    ax = axes[1, 1]
    reductions = [0.0] + [(1 - v / kf[0]) * 100 for v in kf[1:]]
    bars = ax.bar(stages, reductions, color=colors)
    ax.bar_label(bars, fmt="%.1f%%", padding=3)
    ax.set_title("Keyframe reduction from raw")
    ax.set_ylabel("% fewer keyframes")
    ax.set_ylim(0, 105)
    ax.grid(axis="y", alpha=0.22)

    fig.text(0.01, -0.015, "Keyframes are an annotation workload proxy, not measured human time. One 50-frame clip; pilot only.", fontsize=9, color="#555")
    fig.savefig(OUT / "stage_comparison.png", dpi=180, bbox_inches="tight")
    plt.close(fig)

    manifest = json.loads((RUN / "source.json").read_text(encoding="utf-8"))
    run_meta = json.loads((RUN / "run_track.json").read_text(encoding="utf-8"))
    cvat = json.loads((RUN / "cvat_tasks.json").read_text(encoding="utf-8"))
    task = cvat["N1-02A_S01_pilot_TV1"]
    baseline = cvat["N1-02A_S01_baseline_TV1"]
    r0, r1, r2 = rows
    raw_kf, pre_kf = kf[0], kf[2]
    report = f"""# SVMOT pilot results — S01

## Data and run

- Dataset: [SVMOT, Zenodo DOI {manifest['doi']}](https://doi.org/{manifest['doi']}); license: {manifest['license']}.
- Held-out sequence: `{manifest['sequence']}` (official test split, scene 05); {manifest['frames']} frames sampled every 5 source frames ({manifest['sample_fps']:g} FPS) from {manifest['source_fps']:g} FPS; {manifest['tracks']} GT tracks and {int(r2['num_objects'])} GT object-frame instances in this sample.
- Detector/tracker: YOLO11s + ByteTrack; refinement: current `configs/default.yaml`; track stage run time: {run_meta['seconds']:.2f} s.
- CVAT manual baseline: [N1-02A_S01_baseline_TV1](http://localhost:8080/tasks/{baseline['task_id']}/jobs/{baseline['job_id']}) (blank annotations).
- CVAT assisted pilot: [N1-02A_S01_pilot_TV1](http://localhost:8080/tasks/{task['task_id']}/jobs/{task['job_id']}) (machine draft annotations). Ground truth was not uploaded to either task.

## Results

| Stage | MOTA | IDF1 | False positives | Misses | ID switches | Machine keyframes |
|---|---:|---:|---:|---:|---:|---:|
| raw | {float(r0['mota']):.4f} | {float(r0['idf1']):.4f} | {int(r0['num_false_positives'])} | {int(r0['num_misses'])} | {int(r0['num_switches'])} | {raw_kf} |
| cleaned | {float(r1['mota']):.4f} | {float(r1['idf1']):.4f} | {int(r1['num_false_positives'])} | {int(r1['num_misses'])} | {int(r1['num_switches'])} | {kf[1]} |
| pre (CVAT draft) | {float(r2['mota']):.4f} | {float(r2['idf1']):.4f} | {int(r2['num_false_positives'])} | {int(r2['num_misses'])} | {int(r2['num_switches'])} | {pre_kf} |

![Visual comparison of tracking quality, errors and keyframe workload](../../results/svmot_S01/stage_comparison.png)

Refinement from raw to cleaned increased MOTA by {float(r1['mota'])-float(r0['mota']):.4f} and IDF1 by {float(r1['idf1'])-float(r0['idf1']):.4f}, while reducing false positives by {int(r0['num_false_positives'])-int(r1['num_false_positives'])} ({(1-int(r1['num_false_positives'])/int(r0['num_false_positives']))*100:.1f}%). Sparsification reduced machine-created keyframes by {(1-pre_kf/raw_kf)*100:.1f}% versus raw. The heuristic effort estimate for the pre draft is {r2['est_total']} edits; this is not observed user effort.

## Interpretation and limits

This is a real held-out-data pilot, not evidence of a successful tool yet. Pre-draft MOTA is {float(r2['mota']):.3f}; false positives remain high ({int(r2['num_false_positives'])}) and the match-based class accuracy is {float(r2['label_acc']):.3f}. The sampled sequence contains mostly SVMOT `bus` labels, while the COCO-pretrained detector predicts many as `car`; thus the current taxonomy mapping needs review. Current matching metrics use IoU >= 0.5 and are class-agnostic for identity matching; `label_acc` reports class agreement separately.

The sample has one sequence, 50 sparse frames and one machine configuration. The keyframe count and heuristic edit estimate do not prove reduced human time or improved final annotation quality. Those require a manual baseline and a completed CVAT pilot correction, timed with the existing timesheet, then exporting the final annotations and comparing against GT.

## Human comparison procedure

Annotate the blank baseline first, then the assisted pilot, using the same labeling guideline and recording active annotation time for each session in `logs/timesheet.csv`. This order avoids seeing the machine suggestions before the baseline, though the repeated clip can still create a learning effect. Once each task is complete, export from CVAT as CVAT for video 1.1 and save as `exports/S01_baseline_TV1.zip` and `exports/S01_pilot_TV1.zip`; run `trackassist eval --export exports/S01_baseline_TV1.zip exports/S01_pilot_TV1.zip` to compare annotation quality and correction counts against local GT.

## Reproducible artifacts

- Raw detections/tracks: `runs/S01/raw.json`
- Refined draft: `runs/S01/pre.json`, `runs/S01/pre.xml`
- Review queue: `runs/S01/review.csv`; timeline: `runs/S01/timeline.html`
- Ground truth (kept local): `runs/S01/gt.json`; provenance: `runs/S01/source.json`
- Machine metrics: `results/svmot_S01/stage_metrics.csv`; chart: `results/svmot_S01/stage_comparison.png`
"""
    (OUT / "report.md").write_text(report, encoding="utf-8")
    print(OUT / "stage_comparison.png")
    print(OUT / "report.md")


if __name__ == "__main__":
    main()
