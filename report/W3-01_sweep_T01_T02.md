# W3-01 · Dò tham số trên `T01`–`T02` và chốt `final.yaml` (W3-02)

> Ngày chạy: 07/12/2026 · Lệnh: `trackassist sweep --clip T01 T02` · Lưới: [`configs/sweep.yaml`](../configs/sweep.yaml)
> Log: `logs/sweep_0712.log` · Kết quả đầy đủ: `results/sweep.csv` (486 dòng, không lên git)

## Lưới

`tracker.track_buffer ∈ {10, 20, 30}` × `tracker.match_thresh ∈ {0.8, 0.9}` × `refine.filter.min_len ∈ {3, 5, 8}` × `refine.filter.min_score ∈ {0.15, 0.2, 0.3}` × `refine.stitch.max_center_dist ∈ {0, 0.3, 0.6}` × `refine.sparsify.iou_thr ∈ {0.6, 0.7, 0.8}` = **486 tổ hợp**, chạy lại YOLO11s + ByteTrack 6 lần cho mỗi clip.

Luật chọn (định trước): `est_total` trung bình thấp nhất, hoà thì `IDF1` cao hơn.

## Tổ hợp tốt nhất theo từng cấu hình tracker (TB `T01`–`T02`)

| `track_buffer` | `match_thresh` | `min_len` | `min_score` | `max_center_dist` | `iou_thr` | est_total | IDSW | MOTA | IDF1 |
|---|---|---|---|---|---|---|---|---|---|
| **10** | **0.8** | **8** | **0.15** | **0.0** | **0.7** | **108** | **1.5** | **0.3614** | **0.5915** |
| 10 | 0.9 | 5 | 0.15 | 0.0 | 0.8 | 109 | 3 | 0.4789 | 0.6592 |
| 20 | 0.8 | 5 | 0.15 | 0.6 | 0.7 | 109 | 3 | 0.3800 | 0.6002 |
| 30 | 0.8 | 8 | 0.15 | 0.0 | 0.7 | 109 | 2 | 0.3658 | 0.5894 |
| 20 | 0.9 | 5 | 0.15 | 0.0 | 0.8 | 110 | 3 | 0.4667 | 0.6571 |
| 30 | 0.9 | 5 | 0.15 | 0.0 | 0.8 | 110 | 3 | 0.4667 | 0.6571 |

Mặc định (`default.yaml`): est_total 109.5, IDSW 3, MOTA 0.3496, IDF1 0.5367.

## Quyết định

- Giữ tracker mặc định (`track_buffer=10`, `match_thresh=0.8`); refine: `min_len=8`, `min_score=0.15`, `max_center_dist=0.0`, `iou_thr=0.7` → [`configs/final.yaml`](../configs/final.yaml).
- Đã cân nhắc `match_thresh=0.9` (MOTA +0.12, IDF1 +0.07 nhưng est_total +1, IDSW gấp đôi). Nhóm chọn **giữ đúng luật đã định trước**, không chọn lại sau khi xem số liệu.
- `max_center_dist` 0 / 0.3 / 0.6 cho cùng kết quả ở tổ hợp tốt nhất → chọn 0.0 (an toàn hơn, theo [`W2_smoke_S01.md`](W2_smoke_S01.md)).

## Chạy lại với `final.yaml` (`results/machine.csv`, stage `pre`)

| Clip | Track raw → pre | Keyframe pre | MOTA raw → pre | IDF1 raw → pre | IDSW pre | est_total | Chỗ QC |
|---|---|---|---|---|---|---|---|
| T01 | 16 → 8 | 36 | 0.259 → 0.226 | 0.544 → 0.533 | 0 | 75 | 10 |
| T02 | 30 → 11 | 63 | 0.543 → 0.497 | 0.615 → 0.650 | 3 | 141 | 26 |
| C01 | 14 → **1** | 4 | 0.293 → **0.116** | 0.404 → **0.208** | 0 | 125 | 1 |
| C02 | 14 → 8 | 39 | 0.717 → 0.663 | 0.810 → 0.792 | 1 | 78 | 9 |
| C03 | 12 → 6 | 19 | 0.748 → 0.732 | 0.801 → 0.780 | 2 | 53 | 5 |
| C04 | 25 → 15 | 64 | 0.580 → 0.545 | 0.645 → 0.642 | 6 | 67 | 33 |
| C05 | 9 → 4 | 26 | 0.462 → 0.439 | 0.622 → 0.622 | 0 | 113 | 6 |
| C06 | 20 → 11 | 44 | 0.397 → 0.460 | 0.490 → 0.508 | 4 | 99 | 16 |

`T01`, `T02` khớp đúng số của `sweep` (est 75 / 141).

## Ghi nhận

- **`C01` bị lọc quá tay:** raw có 14 track nhưng chỉ 59 box / 50 frame (track rất ngắn), `min_len=8` bỏ gần hết → bản nháp chỉ còn 1 track, người gán gần như gán lại từ đầu (est 125). Không chỉnh `final.yaml` theo clip đo (tránh rò rỉ tập đo); ghi lại để giải thích khi phân tích `C01` trong báo cáo kết quả.
- Lọc + nối làm MOTA giảm nhẹ ở hầu hết clip (bỏ cả box đúng của track ngắn) nhưng giảm IDSW và số keyframe phải sửa — đúng với mục tiêu tối ưu công sửa, không phải MOTA.
