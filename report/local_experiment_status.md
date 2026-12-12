# Thí nghiệm local BDD100K: trạng thái task và bản nháp máy

**Ngày tạo task:** 10/12/2026. **CVAT:** `http://localhost:8080`. **Cấu hình track:** `configs/final.yaml` (`imgsz=1280`, CPU).

Đã đưa sáu clip C01–C06 vào CVAT hai điều kiện. Mỗi task có 50 ảnh. Baseline là task trống; pilot đã import bản nháp `pre.xml`. Chưa có người gán nào ghi nhãn hoặc bấm giờ, nên chưa có kết quả so sánh thời gian hay độ chính xác nhãn cuối.

| Clip | Baseline | Pilot | Draft pilot: track / QC cảnh báo |
|---|---|---|---:|
| C01 | [TV1, Task 95 / Job 90](http://localhost:8080/tasks/95/jobs/90) | [TV2, Task 101 / Job 96](http://localhost:8080/tasks/101/jobs/96) | 2 / 2 |
| C02 | [TV2, Task 96 / Job 91](http://localhost:8080/tasks/96/jobs/91) | [TV3, Task 102 / Job 97](http://localhost:8080/tasks/102/jobs/97) | 8 / 9 |
| C03 | [TV3, Task 97 / Job 92](http://localhost:8080/tasks/97/jobs/92) | [TV1, Task 103 / Job 98](http://localhost:8080/tasks/103/jobs/98) | 7 / 7 |
| C04 | [TV1, Task 98 / Job 93](http://localhost:8080/tasks/98/jobs/93) | [TV3, Task 104 / Job 99](http://localhost:8080/tasks/104/jobs/99) | 16 / 37 |
| C05 | [TV2, Task 99 / Job 94](http://localhost:8080/tasks/99/jobs/94) | [TV1, Task 105 / Job 100](http://localhost:8080/tasks/105/jobs/100) | 5 / 9 |
| C06 | [TV3, Task 100 / Job 95](http://localhost:8080/tasks/100/jobs/95) | [TV2, Task 106 / Job 101](http://localhost:8080/tasks/106/jobs/101) | 12 / 20 |

Kiểm tra API sau khi tải xác nhận đủ 50 ảnh ở cả 12 task; baseline có 0 track, pilot có số track như bảng. CVAT chưa gán job cho user cụ thể. Các nhãn TV1–TV3 trong tên task lấy từ `clips/phan_cong.csv`; repo chưa có bảng ánh xạ TV1–TV3 sang username CVAT, nên không tự gán nhầm người. Task owner là tài khoản đăng nhập được cấu hình trong `.env`.

## Chất lượng bản nháp pilot so với GT

Số dưới đây là metric máy của stage `pre` trên GT C01–C06, đã lưu trong [`results/machine.csv`](../results/machine.csv). Đây là chất lượng bản nháp trước người sửa, không phải kết quả người gán.

| Clip | MOTA | IDF1 | IDSW | Label accuracy |
|---|---:|---:|---:|---:|
| C01 | 0.1585 | 0.2737 | 0 | 1.0000 |
| C02 | 0.6633 | 0.7923 | 1 | 0.7381 |
| C03 | 0.7477 | 0.7905 | 2 | 0.9727 |
| C04 | 0.5417 | 0.6297 | 7 | 0.9234 |
| C05 | 0.4733 | 0.6533 | 0 | 1.0000 |
| C06 | 0.4600 | 0.5067 | 5 | 0.8901 |
| **Trung vị 6 clip** | **0.5075** | **0.6415** | **1.5** | **0.9481** |

C01 là draft yếu rõ rệt: từ 14 track thô còn 2 track ở `pre`. Đọc `review.csv`/`timeline.html` trước khi sửa pilot; các cảnh báo QC hiện từ 2 đến 37 mỗi clip. Không thay cấu hình sau khi đã tạo task, để giữ cùng điều kiện cho sáu pilot.

## Trạng thái hiệu chuẩn C00

Host CVAT mà repo đang dùng cho thấy các task C00 91–93 chưa có nhãn. Người dùng cho biết các phiên C00 cần dùng nằm trên CVAT riêng của lead. Chưa có export/timesheet từ phiên đó được đồng bộ vào repo. Vì vậy guideline đi kèm pilot local hiện vẫn là bộ quy tắc kỹ thuật chưa được xác nhận bởi đồng thuận người gán.

