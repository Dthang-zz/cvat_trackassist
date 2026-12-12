# Bảng ca khó và trạng thái quyết định

Các quyết định dưới đây đối chiếu với ground truth BDD100K. Chúng không phải kết quả đồng thuận của người gán. Ba phiên C00 vẫn phải được thực hiện độc lập để kiểm tra guideline và thu thời gian thật.

| # | Clip/frame (CVAT) | Ca khó | Quyết định tạm dùng cho V1 | Bằng chứng/trạng thái |
|---|---|---|---|---|
| 1 | C00, 0–49 | Người lái và xe hai bánh là một hay hai track? | Tách `rider` và `bicycle`/`motorcycle` thành hai track khi cả hai nhìn thấy. | Đối chiếu GT C00: `rider` và `bicycle` là ID riêng, cùng hiện diện 43 frame; cấu trúc này cũng có trong T01. Đã đưa vào guideline theo schema GT; chờ C00 người gán xác nhận khả năng áp dụng. |
| 2 | C00, track `00118994` | Box khi bị che một phần theo toàn vật hay phần nhìn thấy? | Vẽ theo phần nhìn thấy; bật `occluded` khi bị che một phần, không ước lượng phần khuất. | Trong GT C00, box của track xe tải đổi kích thước ở đoạn bị che. GT T01/T02 cũng cho box nhỏ đi khi `occluded=True`. Quy tắc được chọn để nhất quán với GT; chờ C00 người gán xác nhận. |
| 3 | C00, vật bị cắt ở mép ảnh | Có lưu được cờ `truncated` không? | Box bám phần nhìn thấy và chạm mép ảnh; không tính độ đúng cờ `truncated`. | GT có thuộc tính `truncated`, CVAT task schema hiện tại không có trường tương ứng. Đây là thiếu sót schema, chưa được giải quyết bằng thay đổi code. |
| 4 | C00, đoạn khuất rồi xuất hiện lại | Có giới hạn số frame để nối ID không? | Không dùng ngưỡng frame cố định trong guideline; nối lại cùng ID khi danh tính đủ chắc chắn, nếu không thì tạo ID mới và ghi chú. | Quy tắc thao tác đã ghi trong guideline. Cần quan sát các bất đồng ở ba phiên C00 để đánh giá tính rõ ràng và khả năng áp dụng. |

<<<<<<< HEAD
| # | Clip | Frame (CVAT) | Mô tả | Người ghi | Cách tạm làm | Quyết định (ngày) |
|---|---|---|---|---|---|---|
| 1 | — | — | GT gán người lái và xe hai bánh thành 1 hay 2 track? (kiểm trước C00) | TV3 | | Hai track riêng: `rider` + `bicycle`/`motorcycle`, mỗi track một ID (09/12/2026) |
| 2 | — | — | GT dùng box phần nhìn thấy hay box toàn vật khi bị che? | TV3 | | Chỉ box phần nhìn thấy, cả khi bị che lẫn bị cắt ở mép ảnh (09/12/2026) |
=======
>>>>>>> d7b4eb8 (update UI)
