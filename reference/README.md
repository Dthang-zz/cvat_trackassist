# reference/ — code tham khảo từ các lab của khoá học (chỉ đọc)

Chép nguyên văn, **không sửa, không import** từ `trackassist/`. Khi mượn ý tưởng, viết lại trong `trackassist/` và ghi nguồn ở docstring.

| Thư mục | Lab gốc | Dùng để tham khảo |
|---|---|---|
| `day04/` | Day04 Keypoint Pose | `check_submission.py` (kiểu kiểm tra bài nộp), guideline + cheatsheet CVAT |
| `day05/` | Day05 MOT Tracking | luật QC track (`check_submission.py`), `timeline.py`/template, `compare-exports.py` cho clip hiệu chuẩn C00 (W1-11) |
| `day08/` | Day08 AI-Assisted Labeling | luồng prelabel → CVAT (`prelabel.py`, `coco_to_cvat_xml.py`), lấy mẫu QC và thống kê review, checklist review, hiệu chuẩn |
| `day11/` | Day11 Road Elements | đọc nhãn BDD100K (`bdd.py`, `select_bdd_road.py`), ghi CVAT XML, thang mức độ lỗi QC |
| `day14/` | Day14 PointPillars Prelabel | client CVAT qua REST (`vf_cvat.py`), so prelabel với GT (`pp_compare.py`), dò tham số (`pp_sweep.py`) |

Không chép dữ liệu, ảnh, báo cáo cá nhân hay file nộp bài của các lab.
