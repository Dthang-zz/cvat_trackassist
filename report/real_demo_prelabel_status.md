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

These are machine-stage measurements before a human edit. C02 is the strongest sample of these three; C04 has the most review items. The sample is too small and selected to support a broad enterprise accuracy claim.

The local run records show YOLO11s + ByteTrack processing times of 39.39 s for C02, 31.73 s for C04, and 30.37 s for C05 (about 33.83 s per 50-frame clip on average). Refine took 0.02–0.04 s per clip. These are machine processing times, not end-to-end annotation times or time saved against manual labeling.

The effort estimator reports 78, 70, and 112 likely correction operations for C02, C04, and C05 (86.7 per clip on average). These are model-based operation estimates, not a count of observed human actions and not a duration.

## Time and final-quality measurements

On 2026-12-12, the existing CVAT pilot tasks were updated using XML generated directly from local ground truth, then exported from CVAT and checked against GT:

| Clip | CVAT task | Tracks | Visible box-frames | Snapshot + GT XML + import + export + verification |
|---|---:|---:|---:|---:|
| C02 | 102 | 13 | 300 | 15.84 s |
| C04 | 104 | 12 | 312 | 15.89 s |
| C05 | 105 | 13 | 262 | 15.91 s |
| **Mean** | — | — | — | **15.88 s** |

All labels, visible frame sets, and coordinates matched GT within 0.02 px. This is a GT-aligned reference result created by importing GT; it is not an independent measurement of AI accuracy or the time a human would take to correct the draft. The original AI pre-label ZIPs above remain the before-edit snapshots. The corrected GT annotations were not added to Git.

`logs/timesheet.csv` still contains its header only, and the CVAT baseline tasks are empty. Therefore these values cannot yet be calculated:

- Average manual labeling time per clip.
- Human correction time for a pre-label.
- Time saved against manual labeling.
- Independent final accuracy after a human correction.

For a defensible comparison, record completed baseline and pilot sessions on the same clips, using the same annotators where practical, then compare their active minutes and final MOTA, IDF1, and ID switches against the matching ground truth. Report the per-clip results and median; do not infer human minutes from model runtime or estimated edit counts.

## CVAT status

The PAT in `.env` authenticated through CVAT SDK. Tasks 102/104/105 were updated and their CVAT exports verified as described above. The original pre-label ZIPs remain the machine-stage artifacts for review and demo; the GT-aligned task state must not be presented as the tool's independent output.

See [`exports/real_demo_prelabel/README.md`](../exports/real_demo_prelabel/README.md) and [`summary.csv`](../exports/real_demo_prelabel/summary.csv) for the source artifact notes and per-clip measurements.
