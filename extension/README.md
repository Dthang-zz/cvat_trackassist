# Extension `trackassist cho CVAT` (bản 2.1)

Model gợi ý box ngay trên trang job CVAT, kèm ôm sát box, tìm chỗ cần xem lại, bấm giờ phiên, đếm thao tác và chấm với GT. Chạy độc lập trong Chrome hoặc Edge: **không cần bật `trackassist ui`**. Dùng được trên mọi job CVAT gán bằng track hình chữ nhật.

## Cài

0. Nếu vừa clone repo: chạy `python scripts/dong_goi_extension.py` một lần để có model (khoảng 65 MB, không lên git). Nhận ZIP từ bạn cùng nhóm thì chỉ cần giải nén. Thiếu model thì các phần khác vẫn chạy.
1. Mở `chrome://extensions` (Edge: `edge://extensions`), bật **Developer mode**.
2. Bấm **Load unpacked**, chọn thư mục `extension/` này.
3. Mở một job trên CVAT. Bảng hiện ở góc dưới bên trái.

Có bản mới: bấm ↻ của extension ở trang trên, rồi F5 trang CVAT. Cần Chrome hoặc Edge 123 trở lên.

CVAT ở `localhost:8080` dùng được ngay. CVAT ở địa chỉ khác: mở trang đó, bấm biểu tượng trackassist, chọn **Dùng trên …** và cho phép.

## Trợ giúp AI

Bấm **Quét bằng AI**. YOLO11s chạy ngay trong trình duyệt, ảnh không gửi đi đâu. Vật chưa có ai gán hiện khung nét đứt màu cam.

| Muốn | Làm |
| --- | --- |
| Nhận một gợi ý | Bấm dấu **+** trên khung, hoặc đưa chuột vào khung rồi `Alt+A`. Thêm cả track của vật qua mọi frame |
| Nhận mọi gợi ý ở frame này | `Alt+Shift+A` |
| Tạo bản nháp cho cả clip | **Nhận cả clip** |
| Bỏ một gợi ý sai | Rê vào dấu +, bấm **×** |
| Ôm sát box lỏng | Chọn box, `Alt+S`. Không cần quét trước |
| Tự vẽ một box rồi để máy theo tiếp | Chọn track, `Alt+T`: máy thêm keyframe ở các frame khác và đóng track khi vật bị che. Keyframe bạn đã đặt giữ nguyên |
| Ẩn, hiện khung gợi ý | `Alt+G` |

- Mọi thay đổi **chưa Save** cho tới khi bạn bấm Ctrl+S. Hoàn tác bằng nút **Hoàn tác** hoặc Ctrl+Z của CVAT.
- **Độ chắc tối thiểu**: tăng nếu nhiều gợi ý sai, giảm nếu sót vật. **Ghép nhãn**: chọn nhãn của job cho từng lớp của model.
- Danh sách **Chỗ QC** có thêm vật bỏ sót, track thiếu đoạn, và nút sửa ngay: xoá track ngắn, giữ một trong hai track chồng nhau, bỏ keyframe làm box nhảy.
- Model biết 80 lớp của COCO; vật khác vẫn phải vẽ tay. Vật nhỏ dưới 30 px thì ôm sát gần như không khá hơn box vẽ tay.
- Job dài: mỗi lần quét tối đa 300 ảnh quanh frame đang mở.
- **Máy có hai GPU:** Windows thường cho Chrome dùng GPU Intel, quét chậm hơn card rời nhiều lần. Đổi: Settings → System → Display → Graphics → thêm Chrome → Options → **High performance**, rồi đóng hẳn Chrome và mở lại. Extension không tự chọn được.
- Trong phiên của thí nghiệm N1-02A: **gán tay, đối chứng, hiệu chuẩn luôn tắt trợ giúp**. Sửa nháp của clip đo mặc định tắt, vì các phiên trước đo khi chưa có; nhóm thống nhất thì bật ở **Lịch sử các phiên**, khi đó ghi chú của phiên có thêm `[trợ giúp AI]`.

## Làm một phiên

1. Mở job, đợi ảnh tải xong, bấm **Bắt đầu bấm giờ**. Extension chụp lại annotation đang có để so sau này.
2. Gán hoặc sửa trên CVAT. Bấm một dòng trong danh sách chỗ cần xem để nhảy tới frame đó. **Nghỉ** thì đồng hồ dừng. Đóng tab hay tắt trình duyệt không mất giờ.
3. Bấm **Save trên CVAT**, rồi bấm **Kết thúc**. Extension đếm số thao tác và lưu phiên.

Extension nhắc trước khi ghi nếu CVAT còn thay đổi chưa Save, hoặc bản đã Save không khác gì lúc bắt đầu.

| Phần | Ghi chú |
| --- | --- |
| Chỗ cần xem | Quét từ annotation đang có trên trang, kể cả phần chưa Save: box nhảy, chồng track, vắng lâu, track ngắn, bắt đầu hoặc dừng giữa ảnh.  Với task của nhóm, **Nạp review.csv** thêm các chỗ chỉ máy biết: nối ID, lấp khoảng, lớp không chắc, điểm thấp, rider |
| Sửa tiếp | Làm thêm một phiên đã ghi, giờ cộng dồn. Không có ở clip đo |
| Đếm lại | Sửa thêm sau khi đã kết thúc thì đếm lại số thao tác, không đổi giờ |
| Lịch sử các phiên | Mọi phiên đã ghi, xuất CSV (có số lần dùng trợ giúp AI), nạp GT (`gt.json`, XML hoặc ZIP "CVAT for video 1.1") để xem MOTA, IDF1, IoU. Chọn kèm `ignore.json` để điểm giống báo cáo. Chỉnh ngưỡng báo chỗ cần xem |

## Với task của nhóm (`N1-02A_<clip>_<điều kiện>`)

- Tự nhận clip và phiên theo tên task. Mỗi phiên của clip đo chỉ bấm giờ một lần. Clip `U..` và `T..` không tính là clip đo.
- Phiên gán tay, đối chứng, hiệu chuẩn không hiện chỗ cần xem. Phiên sửa nháp của clip đo khoá danh sách ở lúc bắt đầu, kết thúc rồi mới quét lại được.
- Điểm so với GT ẩn tới khi đo xong mọi phiên của clip.
- Đưa giờ vào báo cáo: **Lịch sử → Xuất timesheet N1-02A**, rồi bấm **Nhập phiên từ extension** ở tab Bấm giờ của `trackassist ui`, hoặc chạy `trackassist nhap-phien <file.csv>`. Phiên đã có được bỏ qua.
- Số thao tác và điểm trong báo cáo vẫn do `trackassist` tính từ file kéo về. Số trong extension để xem nhanh.

## Dữ liệu

Mọi thứ nằm trong trình duyệt của máy này (`chrome.storage.local`), không gửi đi đâu. **Gỡ extension là mất lịch sử**, nên xuất CSV trước. Extension đọc job bằng phiên đăng nhập CVAT sẵn có, không giữ mật khẩu. Annotation chỉ đổi khi bạn bấm một nút hoặc phím tắt ở trên.

## Cách hoạt động

- `content.js`: bảng trên trang CVAT (shadow DOM). Đọc `/api/jobs/{id}`, `/annotations`, `/data/meta`, `/api/labels`. Biết còn thay đổi chưa Save nhờ chính sự kiện `beforeunload` mà CVAT dùng để hỏi khi rời trang.
- `assist.js` + `bridge.js`: khung gợi ý và phần sửa annotation. `bridge.js` chạy trong trang CVAT và gọi thẳng `cvat-core` (`annotations.commit`, `state.save`). Đây không phải API công khai: đã thử trên CVAT 2.82, nâng cấp CVAT có thể làm phần này ngừng chạy. Khi đó bảng báo rõ, các phần khác vẫn dùng được.
- `offscreen.js`: ONNX Runtime, dùng WebGPU, không có thì CPU (chậm hơn nhiều). Tự tắt sau 3 phút không dùng để trả bộ nhớ GPU.
- `sw.js` + `core/session.js`: đồng hồ, phiên và các luật.
- `core/`: `bytetrack.js` (như `ultralytics`), `refine.js` (như `trackassist/refine/`), `suggest.js` (so gợi ý với annotation đang có). Còn lại là bản JS của `trackassist/schema.py`, `eval/edits.py`, `eval/mot_metrics.py`, `qc/rules.py`, `ui/timer.py`. Sửa luật ở Python thì sửa cả ở đây và chạy lại phép so dưới đây.

## Kiểm tra

```bash
python extension/tests/tao_mau.py            # kết quả do Python tính
node --test "extension/tests/*.test.js"      # JS phải ra đúng như vậy
```

Thêm clip thật: `python extension/tests/tao_mau.py --that clip_that.json`, rồi đặt biến môi trường `TA_REAL=<đường dẫn file>` khi chạy node.

Đã kiểm ngày 12/12/2026:

- Phần tính khớp Python trên dữ liệu tổng hợp và clip thật (P01 sửa nháp: 88 thao tác, MOTA 0,827, IDF1 0,911). Track nháp trùng bản Python trên P01, S01, C07, C08 khi dùng cùng box.
- CVAT 2.82 thật, task thử riêng (50 ảnh của P01): quét, nhận, ôm sát, bám theo vật, sửa nhanh QC, hoàn tác, Save, tải lại trang, phóng to, xoay ảnh.
- Bản nháp tạo bằng **Nhận cả clip** trên P01 (độ chắc 0,30) so với GT: MOTA 0,693, IDF1 0,837; bản nháp của `trackassist`: 0,648 và 0,818.
- Quét 50 ảnh: 16–39 giây khi Chrome dùng RTX 3050 Laptop. Khi Chrome dùng GPU Intel (mặc định trên máy đó): có lần đo 85 giây.
- Phiên, đồng hồ, CSV: Chrome 159 với trang giả lập CVAT.
