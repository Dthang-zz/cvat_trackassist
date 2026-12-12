# Trạng thái hiệu chuẩn C00

**Kiểm tra:** 10/12/2026. **Trạng thái:** chưa hoàn tất; không có kết quả độ chính xác, mức đồng thuận hay thời gian người gán.

Repo đang trỏ tới `http://localhost:8080` và thấy các task 91–93 bên dưới đang rỗng. Người dùng cho biết ba phiên C00 họ cần dùng nằm trên CVAT riêng của lead. Export và timesheet từ server đó chưa được đồng bộ vào repo; các task local rỗng này không được xem là kết quả C00 của lead.

## Ba task CVAT độc lập

| Người gán | CVAT task/job | Tình trạng khi kiểm tra |
|---|---|---|
| TV1 | [Task 91 / Job 86](http://localhost:8080/tasks/91/jobs/86) | 50 ảnh, 0 shape, 0 track |
| TV2 | [Task 92 / Job 87](http://localhost:8080/tasks/92/jobs/87) | 50 ảnh, 0 shape, 0 track |
| TV3 | [Task 93 / Job 88](http://localhost:8080/tasks/93/jobs/88) | 50 ảnh, 0 shape, 0 track |

Các task được gán riêng theo `clips/phan_cong.csv`. Mỗi người tự gán đủ 50 frame, không sao chép nhãn giữa các task, ghi thời gian trong `logs/timesheet.csv` và đánh dấu `xong=1` khi hoàn tất. Sau đó tải export theo tên `C00_hieu_chuan_TV1.zip`, `C00_hieu_chuan_TV2.zip`, `C00_hieu_chuan_TV3.zip` vào `exports/`.

## Điều đã kiểm tra kỹ thuật

- Round-trip CVAT trên T01 giữ nguyên keyframe, nhãn và cờ (`total=0`). Một edit có chủ đích được phát hiện với 1 box đổi, 1 nhãn đổi và 1 track bị xóa. Không tính các task kỹ thuật này là phiên người gán.
- Timer được kiểm tra riêng qua tạm dừng/khởi động lại; không ghi phép đo kỹ thuật vào timesheet của TV1–TV3.
- `trackassist doctor` kiểm tra đủ ba ZIP export hợp lệ và đúng một dòng timesheet `xong=1` cho mỗi TV. Hiện doctor báo thiếu cả ba export và cả ba phiên hoàn tất.
- Theo yêu cầu của chủ repo, `trackassist cvat push` cho phép chạy local khi C00 chưa đồng bộ và in cảnh báo. Kết quả dùng guideline v1 kỹ thuật cần được coi là pilot sơ bộ đến khi đối chiếu C00 từ CVAT của lead.

## Sau khi có đủ ba phiên

1. Chạy `trackassist eval` cho ba export C00 để tính từng phiên so với GT.
2. Đối chiếu nhãn TV1–TV3 với nhau để ghi lại bất đồng; không suy ra độ đồng thuận chỉ từ độ đúng với GT.
3. Chốt các ca khó trong [`../guideline/ca_kho.md`](../guideline/ca_kho.md), cập nhật guideline v1 nếu có thay đổi.
4. Các task baseline/pilot C01–C06 đã được mở local theo yêu cầu của người dùng với bộ quy tắc v1 kỹ thuật. Khi nhận được C00 từ CVAT của lead, đối chiếu quy tắc; nếu cần sửa, ghi rõ phiên bản áp dụng và quyết định có phải chạy lại các phiên local hay không.

