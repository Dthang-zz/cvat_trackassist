# Guideline gán track (N1-02A) — v1

> **Trạng thái: v1 — chốt ngày 09/12/2026.** **Không đổi luật trong lúc đang đo** (baseline, pilot, đối chứng). Ca khó đã quyết ghi ở [`ca_kho.md`](ca_kho.md).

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
- Người và xe hai bánh: gán **hai track riêng**, mỗi track một ID: `rider` cho người, `bicycle`/`motorcycle` cho xe (khớp GT BDD100K; ca khó #1). Box `rider` bao người, box xe bao xe; hai box được phép chồng lên nhau.

## 2. Box

- **Chỉ vẽ box bao phần nhìn thấy** của vật, không ước lượng phần bị che hay phần nằm ngoài khung (ca khó #2). Áp dụng cho cả **vật bị che** và **vật bị cắt ở mép ảnh**: box co lại theo phần thấy được.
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
