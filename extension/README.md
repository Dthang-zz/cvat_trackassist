# Extension trình duyệt `trackassist cho CVAT`

Bảng nổi trên trang job CVAT: biết job đang mở là phiên nào, bấm giờ phiên, xem danh sách chỗ QC của bản nháp và bấm để nhảy tới frame. Extension không làm gì một mình: mọi việc do `trackassist ui` (127.0.0.1:8765) làm, nên timesheet, kết quả và luật thí nghiệm giống hệt khi dùng trang web.

> **Từ 09/12/2026 extension dùng được trên clip đo** (`ui.extension_thu: false` trong `configs/default.yaml`): bấm giờ, xem chỗ QC, kéo về và chấm. Trên clip đo vẫn giữ luật: không Sửa tiếp phiên đã ghi, điểm so với GT ẩn tới khi mọi phiên của clip xong. Đặt lại `true` để chặn extension trên clip đo như trước.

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
| Bấm giờ (F2) | Đồng hồ lớn kèm thanh tiến độ tới giới hạn 60 phút (vàng từ 80%, đỏ khi quá) và bảng giờ: bắt đầu, giờ hiện tại, tổng nghỉ và số lần nghỉ, thời gian còn lại. Đồng hồ nhỏ trên thanh tiêu đề luôn hiện khi có phiên đang bấm giờ (màu xám nếu là phiên của job khác, kèm giờ bắt đầu và giờ đã làm của phiên đó). **Bắt đầu** khi ảnh đã tải xong; **Nghỉ / Làm tiếp**; **Kết thúc…** → Save trên CVAT trước, chọn đã xong hay chưa, ghi chú → ghi một dòng vào timesheet. **Bỏ phiên** không ghi gì. **Sửa tiếp** (phiên đã ghi, trừ clip đo C/K): đồng hồ chạy tiếp từ tổng cũ, khoảng giữa hai lần tính là nghỉ; Kết thúc ghi lại đúng một dòng cho phiên (ghi chú thêm `[lần N]`), Bỏ phiên trả lại dòng cũ. Sửa bao nhiêu lần cũng được. Đồng hồ nằm ở máy chủ: đóng tab không mất giờ, và trang `trackassist ui` thấy cùng một đồng hồ |
| Kết quả phiên (F5) | Kết quả của đúng phiên đang mở, giống một dòng của tab Kết quả: phút làm, số thao tác (chi tiết thêm/sửa/bỏ keyframe, track, ID, nhãn), tỷ lệ keyframe nháp giữ nguyên; nếu clip có GT thì bảng MOTA, IDF1, IoU TB, IDSW, thừa, sót, đúng nhãn kèm cột bản nháp và mức đổi; phiên sửa nháp có thêm so với phiên gán tay cùng clip theo ngưỡng của báo cáo. Tự cập nhật sau khi Kết thúc (tool tự kéo về và chấm). **Kéo về và chấm** dùng cho phiên không bấm giờ (vd bản nháp U..) hoặc khi sửa thêm sau khi đã kết thúc: Save trên CVAT trước. Điểm so với GT vẫn ẩn theo đúng luật của tab Kết quả (đang bấm giờ, chưa ghi timesheet, clip đo chưa xong mọi phiên). **Các lần chấm**: mỗi lần chấm cho số mới được lưu trong trình duyệt (theo task, tối đa 20), bảng hiện phút, thao tác, MOTA, IDF1 từng lần và mức đổi so với lần trước |
| Chỗ QC (F3) | Chỉ với phiên sửa nháp (`pilot`, `nhap`): danh sách trong `review.csv`. Bấm một dòng để nhảy tới frame đầu; dòng có viền xanh là chỗ nằm ở frame đang mở. Ô vuông cuối dòng đánh dấu đã xem (lưu trong trình duyệt theo task) |
| Popup (F4) | Bấm biểu tượng: `trackassist ui` và CVAT có chạy không, phiên đang bấm giờ, nút mở `trackassist ui` |

Phiên gán tay (`baseline`, `doi_chung`, `hieu_chuan`) không có chỗ QC. Bản nháp tự do `nhap` của clip U.. không bấm giờ (giống trang web).

## Cách hoạt động

- `content.js` chạy trên trang CVAT, vẽ bảng trong shadow DOM (không đụng CSS của CVAT), theo dõi URL `/tasks/<t>/jobs/<j>` vì CVAT đổi trang mà không tải lại.
- `sw.js` (service worker) là nơi duy nhất gọi `http://127.0.0.1:8765`, và chỉ gọi các API trong danh sách: `GET /api/timer`, `POST /api/timer/{start,reopen,pause,resume,stop,cancel}`, `GET /api/cvat`, `GET /api/cvat/job/{id}`, `GET /api/cvat/job/{id}/result`, `POST /api/cvat/job/{id}/sync`, `GET /api/jobs/{id}`. Extension không gọi API CVAT và không giữ mật khẩu.
- Route thêm vào máy chủ, đều tra job qua `runs/*/cvat_tasks.json` và từ chối clip đo khi `ui.extension_thu` bật: `GET /api/cvat/job/{id}` (phiên nào, kèm `review.csv`), `GET /api/cvat/job/{id}/result` (dòng kết quả, dùng chung hàm với tab Kết quả), `POST /api/cvat/job/{id}/sync` (kéo về + chấm; từ chối khi phiên đó đang bấm giờ).
- Nhảy frame: gõ số vào ô frame của CVAT (`.cvat-player-frame-selector input`), đợi 250 ms cho giao diện CVAT nhận số rồi Enter; nếu frame chưa đổi thì rời ô (CVAT cũng nhận số khi rời ô). Frame thật đọc ở thanh trượt (`.cvat-player-slider`). Vẫn không được (CVAT đổi giao diện) thì bảng đề nghị Save rồi mở lại job với `?frame=N`.

## Đã kiểm

- `pytest tests/test_ui.py -k cvat_job`: các route mới, chặn clip đo, ẩn điểm như tab Kết quả, từ chối kéo về khi đang bấm giờ.
- Chrome 158 (headless, nạp qua DevTools) với `trackassist ui` dùng cấu hình tạm và **một trang giả lập job CVAT**: 23/23 bước đạt (bấm giờ đủ vòng, ghi timesheet, chặn C01, popup).
- Trên **CVAT 2.82.1 thật**, job 67 (P01 sửa nháp), `trackassist ui` dùng cấu hình tạm: nhảy đúng tới frame 1, 6, 9, 19 (kiểm bằng thanh trượt và tên ảnh), Kéo về và chấm chạy xong, khối Kết quả hiện số thao tác, bảng so với GT/nháp và so với gán tay.
- Sửa tiếp trên CVAT thật, job 67, timesheet tạm: Sửa tiếp → đồng hồ chạy tiếp từ 22 phút → Kết thúc → vẫn một dòng `[lần 2]` → tự kéo về và chấm lại → bảng Các lần chấm; lần 3 rồi Bỏ phiên → timesheet trả về như sau lần 2 (17/17 bước).
- Chưa có người thử bấm giờ trên CVAT thật (E-09).
