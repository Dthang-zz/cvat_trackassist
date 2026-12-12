<<<<<<< HEAD
# Guideline gán track (N1-02A) — v1

> **Trạng thái: v1 — chốt ngày 09/12/2026.** **Không đổi luật trong lúc đang đo** (baseline, pilot, đối chứng). Ca khó đã quyết ghi ở [`ca_kho.md`](ca_kho.md).
=======
# Hướng dẫn gán track (N1-02A) — v1, chờ hiệu chuẩn C00

**Khóa quy tắc kỹ thuật:** 10/12/2026. Đây là bộ quy tắc v1 căn theo BDD100K GT, chưa được xác nhận bởi ba phiên người gán C00. Chỉ dùng để tiến hành hiệu chuẩn; chưa mở task đo C01–C06. Sau khi đối chiếu ba phiên, ghi quyết định và cập nhật phiên bản trước khi chạy pilot nếu cần.
>>>>>>> d7b4eb8 (update UI)

V1 căn theo định dạng nhãn và GT BDD100K trên các clip đã prepare. Trong C00, GT có track `rider` và `bicycle` riêng, cùng xuất hiện trong 43 frame. GT ở T01 cũng lưu người lái và xe đạp thành track riêng. Các task CVAT hiệu chuẩn của TV1–TV3 đã tạo nhưng chưa có nhãn người gán. Vì vậy, V1 chốt các quy tắc phù hợp với GT, còn kiểm tra mức đồng thuận của ba người vẫn đang chờ ba phiên C00.

## Frame và track

- Đánh số frame từ 0. Clip 50 frame có frame 0–49.
- ID theo cùng một vật xuyên suốt clip. Khi vật khuất rồi hiện lại, giữ ID nếu xác định được đó là cùng vật. Không đổi sang ID mới chỉ vì đã qua một số frame cố định.
- Nếu không đủ căn cứ để nối một vật sau khi khuất, tạo track mới và ghi lại frame trong ghi chú kiểm tra.
- Trong CVAT, đặt `outside` tại frame đầu tiên vật không còn nhìn thấy. Khi vật hiện lại, bật lại track cùng ID nếu nhận dạng chắc chắn.

## Lớp

| Lớp | Quy tắc |
|---|---|
| `pedestrian` | Người đang đi bộ, đứng hoặc chạy. |
| `rider` | Người đang sử dụng xe đạp hoặc xe máy. Gán thành track riêng với phần xe. |
| `bicycle` | Phần xe đạp, có ID riêng với `rider`. |
| `motorcycle` | Phần xe máy. Nếu có người đang lái và nhìn thấy được, người đó là track `rider` riêng. |
| `car` | Ô tô con, SUV và xe van nhỏ. |
| `truck` | Xe tải và pickup. |
| `bus` | Xe buýt. |

<<<<<<< HEAD
- Không gán lớp `train` (bỏ qua cả khi chấm).
- Người và xe hai bánh: gán **hai track riêng**, mỗi track một ID: `rider` cho người, `bicycle`/`motorcycle` cho xe (khớp GT BDD100K; ca khó #1). Box `rider` bao người, box xe bao xe; hai box được phép chồng lên nhau.
=======
Không tạo nhãn cho `train`, `trailer`, `other vehicle`, `other person` hoặc vùng `Crowd`. Bỏ qua box thấp hơn 15 px, tương ứng ngưỡng chấm hiện hành.
>>>>>>> d7b4eb8 (update UI)

## Box và cờ

<<<<<<< HEAD
- **Chỉ vẽ box bao phần nhìn thấy** của vật, không ước lượng phần bị che hay phần nằm ngoài khung (ca khó #2). Áp dụng cho cả **vật bị che** và **vật bị cắt ở mép ảnh**: box co lại theo phần thấy được.
- **Cỡ tối thiểu:** box cao dưới **15 px** thì không gán. Khi chấm cũng bỏ GT dưới ngưỡng này.
=======
- Vẽ hình chữ nhật quanh phần vật nhìn thấy trong frame. Với phần bị che, không ước lượng thêm vùng khuất. Box chạm mép ảnh nếu vật bị cắt ở mép.
- Nếu chỉ bị che một phần, giữ track, đánh dấu `occluded` trên các frame bị che.
- Nếu vật bị che hoàn toàn hoặc ra khỏi khung và không còn pixel nào nhìn thấy, đặt `outside` tại frame đầu tiên vắng mặt. Nối lại đúng ID khi vật hiện lại và xác định được danh tính.
- GT có thuộc tính `truncated` cho vật bị cắt ở mép ảnh. CVAT schema hiện tại không có thuộc tính tương ứng. Gán box theo phần ảnh nhìn thấy và không tính độ đúng thuộc tính `truncated` trong kết quả.
>>>>>>> d7b4eb8 (update UI)

## Keyframe và nội suy

Đặt keyframe ở lần đầu vật xuất hiện, thay đổi hướng hoặc kích thước rõ, hai phía của đoạn bị che, và lần cuối vật nhìn thấy. Kiểm tra box ở các frame nội suy. Thêm keyframe khi box nội suy có IoU dưới 0,7 với box đúng theo hình ảnh.

## Phiên pilot

- Đọc `timeline.html` và `review.csv` trước khi sửa. Xử lý cảnh báo Cao trước.
- Xem bản nháp là gợi ý. Sửa box, lớp và ID theo quy tắc ở trên.
- Xoá track giả. Dùng Merge khi hai track thuộc cùng một vật. Dùng Split khi một track gộp hai vật khác nhau.
- Ghi mọi trường hợp chưa chắc vào `ca_kho.md` kèm clip và frame.

## Ghi nhận hiệu chuẩn

Các task C00 được giao độc lập cho TV1, TV2 và TV3. Gán nhãn và bấm giờ riêng. Sau ba phiên, kiểm tra mức đồng thuận và các điểm chưa thống nhất. Chỉ sửa V1 trước khi mở các task C01–C06. Chưa có kết quả đồng thuận C00 trong lần ban hành này.
