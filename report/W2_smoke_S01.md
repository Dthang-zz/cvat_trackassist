# Kiểm khói luồng tool trên ảnh thật (clip S01, MOT17-09)

**Ngày chạy:** 02/12/2026 · **Commit gốc:** b2cd882 (+ thay đổi chưa commit) · **Máy:** CPU, torch 2.15 bản CPU · ultralytics 8.4.224, `yolo11s.pt`, config `configs/default.yaml`

**Kết luận:** `track → refine → qc → eval --machine → viz` chạy hết trên ảnh thật. Thưa hoá giảm 75% keyframe mà box nội suy vẫn giữ IoU ≥ 0,7 với box tracker. Phần dọn dẹp (lọc track ngắn, lấp khoảng) giảm IDSW 2 → 1. Bước nối ID không giúp gì trên clip này: cả hai mối nối đều sai.

> S01 là clip **kiểm code**, không thay cho clip tune T01–T02. Đây là cảnh người đi bộ ở 1920×1080, không phải cảnh đường của BDD100K. Không dùng các số dưới đây để chọn tham số hay đưa vào báo cáo kết quả.

## Dữ liệu

- Ảnh: 150 frame đầu của MOT17-09 (bộ ảnh Lab Day05). Lấy mỗi 6 frame một ảnh (30 fps → 5 fps như BDD100K), được 25 frame.
- GT: `MOT17Labels.zip` của MOTChallenge, chuỗi `MOT17-09-FRCNN`. Lớp 1 (có cờ consider) là track `pedestrian`. Lớp 2, 7, 8, 12 thành vùng bỏ qua. Kết quả: 12 track GT, 152 box bỏ qua.
- Tạo lại bằng `python scripts/smoke_mot17.py --images <repo Day05>/.lab-local/mot17-09`.

## Kết quả theo bước (`trackassist eval --machine --clip S01`)

| Bước | Track | Keyframe/track | MOTA | IDF1 | IDSW | FP | Miss |
|---|---|---|---|---|---|---|---|
| raw (tracker thô) | 21 | 10,19 | 0,536 | 0,745 | 2 | 33 | 50 |
| cleaned (lọc, bầu lớp, nối ID, lấp khoảng) | 11 | 18,91 | 0,557 | 0,754 | 1 | 28 | 52 |
| pre (sau thưa hoá) | 11 | 4,82 | 0,557 | 0,753 | 1 | 27 | 53 |

- **Thưa hoá (W2-05):** 208 → 53 keyframe (−75%). So 208 box từng frame giữa `cleaned` và `pre`: IoU nhỏ nhất là 0,700, và tập frame có mặt của mọi track giữ nguyên.
- **Bước lọc:** bỏ 8 track ngắn 1–3 frame. Khi tắt nối ID, IDSW vẫn giảm 2 → 1, nên phần giảm này đến từ lọc và lấp khoảng, không từ nối ID.
- **Thời gian:** `track` mất 18 s cho 25 ảnh 1920×1080 (imgsz 1280, CPU). Lần chạy đầu tốn thêm khoảng 50 s để tải `yolo11s.pt`. Hai lần chạy cho `raw.json` giống hệt nhau. `refine` mất dưới 0,1 s.
- **QC (W2-08):** `review.csv` có 19 dòng: 4 mức Cao (2 `box_nhay`, 2 `noi_id`), 6 mức Vừa, 9 mức Thấp.

## Bước nối ID nối nhầm

Bước nối ID tạo 2 mối nối. Cả hai đều qua được nhờ nhánh **khoảng cách tâm ≤ 0,6** (điều kiện là IoU **hoặc** khoảng cách tâm), còn IoU dự đoán gần 0:

| Mối nối | Khoảng vắng | IoU dự đoán | Khoảng cách tâm | Đối chiếu GT |
|---|---|---|---|---|
| 9 → 28 | 6 frame | 0,059 | 0,473 | Cả hai mảnh không khớp GT nào (track rác) |
| 2 → 18 | 1 frame | 0,000 | 0,465 | Mảnh 2 khớp GT 1/8 frame; mảnh 18 khớp GT #2 14/16 frame → ghép rác vào track thật |

Thử tắt nối ID, hoặc chỉ cho nối theo IoU (`max_center_dist: 0`): MOTA 0,563, IDF1 0,757, IDSW vẫn là 1. Như vậy trên S01, nhánh khoảng cách tâm làm MOTA giảm 0,006 và IDF1 giảm 0,003.

**Đã làm:** thêm `refine.stitch.max_center_dist: [0.0, 0.3, 0.6]` vào `configs/sweep.yaml` để W3-01 chọn trên T01–T02. **Không** đổi `default.yaml` theo clip MOT17.

## Còn lại

- Chạy lại toàn bộ trên clip tune T01 khi có BDD100K (W1-03). Cần kiểm thêm ánh xạ lớp xe COCO → BDD và luật `rider`, vì S01 chỉ có người đi bộ.
- Chưa đẩy S01 lên CVAT (Docker tắt hôm nay). W1-08 đã chứng minh push/pull với ảnh tổng hợp.
