# Guideline gán track (N1-02A) — v0

> **Trạng thái: v0.** Nhóm chốt thành v1 sau clip hiệu chuẩn C00 (W1-11, 06/12) và **không đổi luật trong lúc đang đo**.
> Khi chốt v1: đổi dòng trên thành `v1 — chốt ngày …`, ghi các ca khó đã quyết vào [`ca_kho.md`](ca_kho.md).

Guideline bám theo cách GT BDD100K MOT 2020 được gán, để khi so với GT thì con số mới có ý nghĩa.

**Số frame:** CVAT và mọi file nội bộ đánh số frame **từ 0** (0–49 với clip 50 frame). `gt.txt` dạng MOT đánh số từ 1. Trong ghi chú và báo cáo, dùng số frame theo CVAT.

## 1. Lớp

| Lớp | Gán khi |
|---|---|
| `pedestrian` | Người đi bộ, đứng, chạy |
| `rider` | Người **đang ngồi trên** xe đạp hoặc xe máy |
| `car` | Ô tô con, SUV, xe van nhỏ |
| `truck` | Xe tải, pickup |
| `bus` | Xe buýt |
| `motorcycle` | Xe máy (phần xe) |
| `bicycle` | Xe đạp (phần xe) |

- Không gán lớp `train` (bỏ qua cả khi chấm).
- Người và xe hai bánh: **[cần kiểm trên GT trước buổi C00]** GT BDD100K gán người lái và xe thành hai track riêng (`rider` + `bicycle`/`motorcycle`) hay một track. Ghi kết quả kiểm vào `ca_kho.md`.

## 2. Box

- Vẽ giống cách GT BDD100K vẽ. Trước buổi C00, mỗi người xem 5–10 ví dụ GT, nhất là **vật bị che** và **vật bị cắt ở mép ảnh**. Ghi lại GT dùng box phần nhìn thấy hay box ước lượng toàn vật.
- **Cỡ tối thiểu:** box cao dưới **15 px** thì không gán. Khi chấm cũng bỏ GT dưới ngưỡng này.

## 3. Cờ

| Trường hợp | Cách gán |
|---|---|
| Bị che một phần | Giữ track, bật `occluded` (phím `Q`) |
| Bị che hoàn toàn | Bật `outside` (phím `O`) từ frame **mất hẳn** |
| Ra khỏi khung | Bật `outside` từ frame đầu tiên không còn thấy |

## 4. Cùng ID hay ID mới

- Khuất **≤ 10 frame** (2 giây ở 5 fps) **và chắc chắn** cùng vật → giữ ID: tắt `outside` ở frame hiện lại, đặt keyframe mới.
- Khuất lâu hơn, hoặc không chắc → **ID mới**.
- Xét thêm hướng đi, tốc độ, kích thước; đừng chỉ dựa vào màu.

## 5. Keyframe

Giữa hai keyframe CVAT nội suy tuyến tính. Đặt keyframe ở:

1. Frame đầu và frame cuối vật có mặt.
2. Chỗ đổi hướng, đổi tốc độ, đổi kích thước rõ (lại gần/ra xa camera).
3. Ngay trước khi bị che và ngay sau khi hiện lại.

Box nội suy lệch với vật thật (**IoU dưới 0,7**) thì thêm keyframe (luật Day05). Ở 5 fps vật dời xa giữa hai frame, nên tua kiểm từng frame ở đoạn vật lại gần camera.

## 6. Khi sửa bản nháp (phiên pilot)

- Mở `timeline.html` và `review.csv` của task trước khi sửa. Xử lý các dòng mức **Cao** trước.
- Bản nháp chỉ là gợi ý: sửa theo guideline này, không theo tool.
- Track giả: xoá cả track. Hai track của cùng một vật: dùng Merge của CVAT. Một track nhảy sang vật khác: Split tại frame nhảy.

## 7. Ca khó chưa có luật

Ghi vào [`ca_kho.md`](ca_kho.md) (clip, frame, mô tả, cách tạm làm) và chốt ở buổi họp tuần. **Không tự đặt luật riêng trong lúc gán.**
