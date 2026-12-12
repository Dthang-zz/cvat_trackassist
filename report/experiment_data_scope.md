# Phạm vi dữ liệu thí nghiệm detector + tracker

## Quyết định

- **Bộ dữ liệu chính:** BDD100K MOT 2020, split `val`.
- **Nhãn:** bounding box và track ID trong `box_track_20` (Scalabel), cùng các frame tương ứng trong `images/track`.
- **Lấy mẫu:** dùng các clip 50 frame đã liệt kê trong `clips/clips.csv`; dữ liệu tracking BDD được lấy mẫu 5 Hz, phù hợp với cấu hình hiện tại.
- **Lưu trữ:** ảnh và ground truth ở ngoài Git, dưới `DATA_ROOT`. Không sao chép hoặc commit dữ liệu gốc vào repo.

## Phạm vi đã chọn trong repo

| Vai trò | Clip | Số clip | Frame/clip | Tổng frame |
|---|---|---:|---:|---:|
| Hiệu chuẩn guideline | C00 | 1 | 50 | 50 |
| Tuning kỹ thuật | T01–T02 | 2 | 50 | 100 |
| Đánh giá baseline/pilot | C01–C06 | 6 | 50 | 300 mỗi điều kiện |
| Đối chứng thủ công | K01–K03 | 3 | 50 | 150 |

Mỗi clip tương ứng một video nguồn riêng theo `clips/clips.csv`. Không gộp frame hoặc box trong cùng clip thành các mẫu độc lập khi phân tích kết quả.

## Cách bắt đầu

1. Trỏ `DATA_ROOT` trong `.env` tới bản BDD100K có `images/track/val/` và `labels/box_track_20/val/`.
2. Chạy `trackassist prepare --clip C00` và xác nhận đủ 50 ảnh, `gt.json` và `ignore.json`.
3. Hoàn tất hiệu chuẩn C00 và chốt guideline trước khi gán tập đánh giá.
4. Dùng T01–T02 cho tuning; không đưa chúng vào kết quả đánh giá cuối.
5. Chạy baseline trên C01–C06, pilot trên đúng các clip đó, và đối chứng trên K01–K03 theo `clips/phan_cong.csv`. Lưu export CVAT, timesheet và kết quả eval.

## Giới hạn diễn giải

Sáu cặp C01–C06 là phạm vi bắt đầu để kiểm tra thí nghiệm và ước lượng độ biến thiên; chưa mặc định đủ để kết luận có ý nghĩa thống kê. Sau pilot, quyết định có cần bổ sung clip từ cùng split BDD100K `val` dựa trên độ biến thiên giữa các clip và ngưỡng mục tiêu trong `configs/default.yaml`. Nếu mở rộng, chọn video nguồn mới, không dùng lại các video tune hoặc các clip đã gán.

Tài liệu nguồn BDD100K mô tả MOT 2020 là tracking bbox ở 5 Hz với nhãn Scalabel. Cần kiểm tra quyền truy cập bộ dữ liệu hiện có trong nhóm trước khi bắt đầu; repo không chứa bản sao dữ liệu.
