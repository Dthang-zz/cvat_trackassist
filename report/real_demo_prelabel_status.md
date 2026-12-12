# Real-job AI pre-label demo status

**Date:** 2026-12-12  
**Branch:** `mai_van_phong`  
**Scope:** BDD100K MOT 2020 validation clips C02, C04, and C05; 50 frames per clip.

## Artifacts

The CVAT video 1.1 exports are in [`exports/real_demo_prelabel`](../exports/real_demo_prelabel/). All three ZIP files passed an archive integrity check and contain one `annotations.xml` plus a manifest. They exclude source images and ground truth. These artifacts are already present on `origin/mai_van_phong`.

## Machine pre-label versus ground truth

| Clip | Frames | MOTA | IDF1 | ID switches | QC review items |
|---|---:|---:|---:|---:|---:|
| C02 | 50 | 0.6633 | 0.7923 | 1 | 9 |
| C04 | 50 | 0.5417 | 0.6297 | 7 | 37 |
| C05 | 50 | 0.4733 | 0.6533 | 0 | 9 |
| **Mean** | **150 total** | **0.5594** | **0.6918** | **2.67** | **18.33** |
| **Median per clip** | — | **0.5417** | **0.6533** | **1** | **9** |

These are machine-stage measurements before a human edit. C02 is the strongest sample of these three; C04 has the most review items. The sample is too small and selected to support a broad enterprise accuracy claim. The summary does not report final, human-reviewed accuracy.

## Time and final-quality measurements

`logs/timesheet.csv` currently contains its header only, with zero recorded sessions. As a result, these values cannot yet be calculated:

- Average manual labeling time per clip.
- Human correction time for a pre-label.
- Time saved, computed from paired manual and pilot sessions on the same clip.
- Final accuracy after correction against ground truth.

For a defensible comparison, record completed baseline and pilot sessions on the same clips, using the same annotators where practical, then compare their active minutes and final MOTA, IDF1, and ID switches against the matching ground truth. Report the per-clip results and median; do not infer human minutes from model runtime or estimated edit counts.

## CVAT status

The configured PAT returned HTTP 401 from the configured CVAT host on 2026-12-12. There are no configured username/password credentials as a fallback. No live CVAT task was read, changed, or exported in this run, and no human correction time was recorded. The current ZIPs are ready for import/review, but they are not proof of a completed live-CVAT annotation session.

See [`exports/real_demo_prelabel/README.md`](../exports/real_demo_prelabel/README.md) and [`summary.csv`](../exports/real_demo_prelabel/summary.csv) for the source artifact notes and per-clip measurements.
