# Trạng thái sẵn sàng pilot BDD100K

**Kiểm tra:** 10/12/2026.

## Đã hoàn thành

- Có ảnh/GT và artefact `prepare` cho đủ 12 clip; `DATA_ROOT` trỏ tới `data/bdd100k_pilot`.
- `configs/final.yaml` khóa cấu hình pilot ban đầu theo default. 81 tổ hợp refine trên T01–T02 không cho thấy cơ sở đủ mạnh để thay các giá trị mặc định. Sweep model/tracker chưa hoàn tất, nên cấu hình chưa được gọi là tối ưu.
- Bộ quy tắc guideline v1 đã khóa theo cách biểu diễn BDD100K GT. Xem [guideline](../guideline/GUIDELINE_TRACK.md) và [ca khó](../guideline/ca_kho.md). Ba phiên người gán C00 vẫn cần thiết để xác nhận khả năng áp dụng và phát hiện bất đồng.
- CVAT round-trip T01 giữ nguyên nhãn, cờ và keyframe (`total=0`). Phép sửa có chủ đích cũng được đếm đúng ở kiểm tra kỹ thuật. Timer được thử riêng; không đưa kết quả kỹ thuật vào timesheet người gán.
- Báo cáo baseline/pilot đã được sửa để loại cặp có phiên chưa hoàn tất khỏi phần trăm thay đổi. Bộ test: 55 passed.

## Điểm yếu máy đã thấy trên T01–T02

- Ngưỡng lọc `min_score: 0.3` loại nhầm track thật có điểm thấp: T02 raw track `#7` (car, 0.219) trùng GT car `#2` trong 24 frame; T01 raw track `#83` (car, 0.223) trùng GT trong 14 frame. Đây là lý do cấu hình được ghi rõ là pilot ban đầu, không phải cấu hình tối ưu.
- Trên T02, bước nối ID có mối nối nhầm từ pedestrian sang car; QC có gắn cảnh báo mức cao. Các track rider/xe hai bánh cũng bị bỏ sót trong hai clip tune. Xem chi tiết tại [báo cáo T01–T02](W1-07_bdd_T01_T02.md).

## Còn chặn trước khi đo

- Ba task C00 thấy trong CVAT local hiện có 50 ảnh nhưng 0 shape và 0 track. Người dùng cho biết các phiên này thuộc CVAT của lead; chưa có export/timesheet đồng bộ về repo. Xem [chi tiết task](C00_calibration_status.md). `doctor` báo thiếu C00 tại local; lệnh `cvat push` in cảnh báo và tiếp tục theo yêu cầu bắt đầu pilot local.
- Lượt chạy batch đầu với `configs/final.yaml` dừng do thiếu bộ nhớ CPU, cần thêm `1,507,328,000` byte. Chạy lại tuần tự từng clip ở cùng `imgsz=1280` đã thành công; hiện C01–C06 đều có `raw.json`, `pre.json`, `pre.xml`, `review.csv` và `timeline.html`.
- Đã tạo 12 task local baseline/pilot C01–C06, xác nhận đủ 50 ảnh mỗi task và đúng số track draft pilot. Job CVAT chưa được gán username cụ thể vì repo chưa có ánh xạ TV1–TV3 sang tài khoản.
- Chưa có phiên baseline/pilot người gán. Vì vậy chưa thể tính phần trăm giảm thời gian, số thao tác hoặc độ chính xác nhãn cuối. Chỉ có machine-vs-GT trước sửa, ghi ở [trạng thái thí nghiệm local](local_experiment_status.md).
- CVAT schema hiện chưa lưu thuộc tính BDD `truncated`; guideline yêu cầu vẽ box theo phần nhìn thấy nhưng không chấm thuộc tính này.

`trackassist doctor` hiện báo thiếu dữ liệu C00 local. Khi C00 được xuất từ CVAT của lead, đồng bộ ba export và timesheet để xác nhận guideline. Trong lúc đó, pilot local được ghi nhận là sơ bộ. Vì RAM hạn chế, chạy YOLO tuần tự từng clip.

