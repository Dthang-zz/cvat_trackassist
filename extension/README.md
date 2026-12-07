# Extension trình duyệt `trackassist cho CVAT`

Bảng nổi trên trang job CVAT: biết job đang mở là phiên nào, bấm giờ phiên, xem danh sách chỗ QC của bản nháp và bấm để nhảy tới frame. Extension không làm gì một mình: mọi việc do `trackassist ui` (127.0.0.1:8765) làm, nên timesheet, kết quả và luật thí nghiệm giống hệt khi dùng trang web.

> **Luật dùng tới hết M3 (20/12):** tắt extension ở `chrome://extensions` trong suốt mỗi phiên C hoặc K. Chỉ dùng trên clip luyện tập P01 và dữ liệu tự thêm U... Máy chủ cũng chặn: với `ui.extension_thu: true` (mặc định), trên clip đo extension chỉ hiện một dòng báo, không bấm giờ và không hiện chỗ QC.

## Cài (Load unpacked)

1. Chạy `trackassist ui` trong thư mục repo (cổng 8765 mặc định; extension chỉ gọi cổng này).
2. Mở `chrome://extensions` (Edge: `edge://extensions`), bật **Developer mode**.
3. Bấm **Load unpacked**, chọn thư mục `extension/` của repo.
4. Ghim biểu tượng trackassist lên thanh công cụ nếu muốn thấy số phút đang bấm.

Sau khi `git pull` có bản extension mới: bấm nút tải lại (↻) của extension ở `chrome://extensions`, rồi F5 trang CVAT.

CVAT phải mở ở `http://localhost:8080` hoặc `http://127.0.0.1:8080`. Địa chỉ khác thì sửa `matches` trong `manifest.json`.

## Dùng

Mở một job do tool đẩy lên (task tên `N1-02A_<clip>_<điều kiện>`). Bảng hiện ở góc dưới bên trái; kéo thanh tối để dời chỗ, ▾ để thu gọn. Bảng nhớ vị trí và trạng thái thu gọn.

| Phần | Làm gì |
| --- | --- |
| Thanh tiêu đề | Clip · điều kiện của job (F1), đồng hồ khi đang bấm giờ |
| Bấm giờ (F2) | **Bắt đầu** khi ảnh đã tải xong; **Nghỉ / Làm tiếp**; **Kết thúc…** → Save trên CVAT trước, chọn đã xong hay chưa, ghi chú → ghi một dòng vào timesheet. **Bỏ phiên** không ghi gì. Đồng hồ nằm ở máy chủ: đóng tab không mất giờ, và trang `trackassist ui` thấy cùng một đồng hồ |
| Kết quả (F5) | Sau Kết thúc: số phút đã ghi, tiến trình kéo bản đã sửa về và chấm, nút sang tab Kết quả |
| Chỗ QC (F3) | Chỉ với phiên sửa nháp (`pilot`, `nhap`): danh sách trong `review.csv`. Bấm một dòng để nhảy tới frame đầu; dòng có viền xanh là chỗ nằm ở frame đang mở. Ô vuông cuối dòng đánh dấu đã xem (lưu trong trình duyệt theo task) |
| Popup (F4) | Bấm biểu tượng: `trackassist ui` và CVAT có chạy không, phiên đang bấm giờ, nút mở `trackassist ui` |

Phiên gán tay (`baseline`, `doi_chung`, `hieu_chuan`) không có chỗ QC. Bản nháp tự do `nhap` của clip U.. không bấm giờ (giống trang web).

## Cách hoạt động

- `content.js` chạy trên trang CVAT, vẽ bảng trong shadow DOM (không đụng CSS của CVAT), theo dõi URL `/tasks/<t>/jobs/<j>` vì CVAT đổi trang mà không tải lại.
- `sw.js` (service worker) là nơi duy nhất gọi `http://127.0.0.1:8765`, và chỉ gọi các API trong danh sách: `GET /api/timer`, `POST /api/timer/{start,pause,resume,stop,cancel}`, `GET /api/cvat`, `GET /api/cvat/job/{id}`, `GET /api/jobs/{id}`. Extension không gọi API CVAT và không giữ mật khẩu.
- `GET /api/cvat/job/{id}` (route duy nhất thêm vào máy chủ) đọc `runs/*/cvat_tasks.json` để biết job là phiên nào, trả kèm `review.csv` nếu được phép.
- Nhảy frame: gõ số vào ô frame của CVAT (`.cvat-player-frame-selector input`) rồi Enter, như người dùng gõ. Nếu không được (CVAT đổi giao diện), bảng đề nghị Save rồi mở lại job với `?frame=N` (CVAT đọc tham số này khi mở job).

## Đã kiểm

- `pytest tests/test_ui.py -k cvat_job`: route mới, chặn clip đo, bật lại khi `extension_thu: false`.
- Chạy thật trong Chrome 158 (headless, nạp qua DevTools) với `trackassist ui` dùng cấu hình tạm và **một trang giả lập job CVAT** (cùng URL, ô frame cư xử như mã CVAT 2.82.1): 23/23 bước đạt, gồm nhảy frame, bấm giờ đủ vòng, ghi timesheet, chặn C01, popup.
- **Chưa kiểm trên CVAT thật** (việc E-03 / E-09): cần thử nhảy frame và bấm giờ trên job P01 khi Docker và CVAT chạy.
