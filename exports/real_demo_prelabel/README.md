# Real-job AI prelabel demo exports

Generated from the repository's real BDD100K MOT 2020 validation clips C02, C04, and C05 using YOLO11s + ByteTrack and the default experiment config. Each ZIP contains CVAT video 1.1 `annotations.xml` and a manifest; source images and ground truth are intentionally excluded.

`summary.csv` reports machine prelabel quality against local ground truth. It is a pre-edit measurement, not a human-reviewed pilot result. `qc_review_items` counts candidates that should be reviewed before using the labels as final annotations.

CVAT sync could not be completed from this workspace because the configured CVAT token was rejected (HTTP 401). These archives are ready for local review/import; they do not represent a successful export from the live CVAT server.
