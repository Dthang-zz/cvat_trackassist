# Real-job AI prelabel demo exports

Generated from the repository's real BDD100K MOT 2020 validation clips C02, C04, and C05 using YOLO11s + ByteTrack and the default experiment config. Each ZIP contains CVAT video 1.1 `annotations.xml` and a manifest; source images and ground truth are intentionally excluded.

`summary.csv` reports machine prelabel quality against local ground truth. It is a pre-edit measurement, not a human-reviewed pilot result. `qc_review_items` counts candidates that should be reviewed before using the labels as final annotations.

The live CVAT pilot tasks 102 (C02), 104 (C04), and 105 (C05) were later updated from local GT and verified by exporting their annotations from CVAT. That current CVAT state is a GT-aligned reference, not an independent tool or human result. The ZIP files in this folder remain the original machine pre-label snapshots; they exclude source images and ground truth.
