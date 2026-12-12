# Runbook thí nghiệm thực tế: trackassist

## Mục tiêu và tiêu chí

So sánh gán tay từ đầu (`baseline`) với sửa bản nháp detector + tracker (`pilot`) trên cùng các clip BDD100K MOT 2020 `val`.

Tiêu chí pilot ban đầu trong `configs/default.yaml`:

- Thời gian mỗi clip giảm ít nhất 30%.
- Số thao tác giảm ít nhất 50%.
- MOTA và IDF1 của nhãn cuối không thấp hơn baseline quá 0,02.
- ID switch của pilot không cao hơn baseline.

Sáu clip C01–C06 chỉ là pilot ban đầu. Báo cáo cần trình bày từng clip và trung vị; không coi frame/track trong cùng clip là các mẫu độc lập.

## 0. Chuẩn bị dữ liệu và dịch vụ

BDD100K MOT 2020 `val` cần có cấu trúc:

```text
<DATA_ROOT>/
  images/track/val/<video_id>/<frame_name>.jpg
  labels/box_track_20/val/<video_id>.json
```

Tạo `.env` từ `.env.example`, đặt `DATA_ROOT`, `CVAT_HOST`, `CVAT_USER`, `CVAT_PASSWORD`. Không đưa ảnh/nhãn hoặc thông tin đăng nhập vào Git.

```powershell
trackassist doctor
```

Chỉ tiếp tục khi doctor xác nhận đọc được dữ liệu. Nếu thiếu đường dẫn hay file, sửa `DATA_ROOT`/cấu trúc nguồn trước; không thay dữ liệu bằng ảnh detection tĩnh vì không có chuỗi ID.

## 1. Tạo tập clip tái lập

```powershell
trackassist prepare --clip C00 T01 T02 C01 C02 C03 C04 C05 C06 K01 K02 K03
trackassist doctor
```

Giữ `clips/clips.csv` và bản dữ liệu nguồn cố định cho toàn bộ lượt. Ghi lại phiên bản config, commit, thời điểm chạy và mã người gán trong các file kết quả.

## 2. Hiệu chuẩn guideline và chọn cấu hình

1. Ba người gán độc lập C00 trên CVAT; dùng timer cho từng phiên.
2. Đối chiếu với GT và thống nhất các quy tắc về rider/xe hai bánh, box bị che, ID sau khi khuất, box nhỏ và đối tượng ở mép ảnh. Chốt `guideline/GUIDELINE_TRACK.md` v1 trước khi xem nhãn C01–C06.
3. Chạy model trên T01–T02. Chỉ dùng hai clip tune cho sweep; không dùng C01–C06 để chọn tham số.

```powershell
trackassist sweep --clip T01 T02 --resume
```

Chọn cấu hình dựa trên đồng thời chất lượng tracking và công sửa ước lượng. Kiểm tra riêng các lỗi bỏ sót rider/xe hai bánh và nối ID nhầm. Ghi cấu hình đầy đủ vào `configs/final.yaml`, rồi chạy lại:

```powershell
trackassist --config configs/final.yaml track T01 T02
trackassist --config configs/final.yaml refine T01 T02
trackassist qc T01 T02
trackassist eval --machine --clip T01 T02
trackassist cvat roundtrip --clip T01 --person TV3
```

Không bắt đầu pilot nếu cấu hình chưa được xem lại, QC chưa mở được trên CVAT, hoặc round-trip làm mất cờ/keyframe.

## 3. Tạo bản nháp cho tập đánh giá

```powershell
trackassist --config configs/final.yaml track C01 C02 C03 C04 C05 C06
trackassist --config configs/final.yaml refine C01 C02 C03 C04 C05 C06
trackassist qc C01 C02 C03 C04 C05 C06
```

Trên từng clip, xem timeline và xử lý cảnh báo mức Cao trước. Bản nháp pilot được chuẩn bị trước khi người gán mở CVAT; không xem GT của C01–C06 trong lúc gán.

## 4. Chạy baseline và pilot

Phân công theo `clips/phan_cong.csv`. Giữ người gán cân bằng giữa điều kiện và ghi rõ ai làm từng phiên. Mỗi phiên bắt đầu timer khi task đã mở và ảnh tải xong; dừng/tạm dừng theo đúng hướng dẫn UI.

Ví dụ:

```powershell
trackassist cvat push --clip C01 --condition baseline --person TV1
trackassist cvat push --clip C01 --condition pilot --person TV2
```

Sau khi hoàn tất mỗi task:

```powershell
trackassist cvat pull --clip C01 --condition baseline --person TV1
trackassist cvat pull --clip C01 --condition pilot --person TV2
trackassist eval
```

Ghi thời gian và trạng thái hoàn thành trên UI cho mọi phiên, kể cả phiên chưa xong. Không bỏ phiên dở; ghi lý do trong ghi chú.

## 5. Đọc kết quả và quyết định

```powershell
trackassist report
```

Trước khi kết luận, kiểm tra `report/results.md` và mục “Cần kiểm lại dữ liệu”: mỗi export phải có đúng timesheet, clip, người và điều kiện. Báo cáo cần nêu từng cặp clip, trung vị giảm thời gian/thao tác và thay đổi MOTA/IDF1/IDSW.

- Nếu giảm công nhưng chất lượng vượt ngưỡng giảm 0,02: chưa đạt; phân loại lỗi theo FP/FN, lớp, box và ID rồi sửa pipeline.
- Nếu chất lượng đạt nhưng giảm công thấp hơn mục tiêu: xem thao tác nào chiếm nhiều thời gian, ưu tiên cải thiện detector, tracker, keyframe hoặc cách ưu tiên QC.
- Nếu kết quả sáu clip không nhất quán: mở rộng số clip từ các video val chưa dùng trước khi kết luận.

## Trạng thái BDD100K N1-02A hiện tại

`configs/final.yaml` đã được đóng băng làm cấu hình pilot ban đầu, giữ bộ tham số mặc định sau 81 tổ hợp refine trên T01–T02. Đây không phải cấu hình tối ưu: sweep model/tracker chưa hoàn tất. Guideline v1 có bộ quy tắc kỹ thuật căn theo GT, còn hiệu chuẩn độc lập của TV1–TV3 chưa có kết quả.

Repo local chưa có kết quả C00 đồng bộ. Theo yêu cầu của người dùng, các task baseline/pilot C01–C06 đã được mở với guideline v1 kỹ thuật; xem [task links và machine-vs-GT](local_experiment_status.md). Coi lượt local là sơ bộ đến khi đối chiếu quy tắc C00 từ CVAT của lead. Không báo phần trăm giảm thời gian hoặc độ chính xác nhãn cuối cho đến khi có đủ phiên người gán baseline/pilot, timesheet và export.

Các đầu vào còn thiếu, giới hạn RAM khi tạo draft C01–C06 và lỗi chất lượng đã thấy trên T01–T02 được ghi trong [báo cáo sẵn sàng pilot](pilot_readiness.md).

## Trạng thái SVMOT riêng

Pilot SVMOT end-to-end và hai task CVAT đã được tạo. Quy trình tái lập, thứ tự gán nhãn baseline/pilot và cách thu metric nằm trong [svmot_experiment_protocol.md](svmot_experiment_protocol.md). Kết quả pipeline trên GT có tại `results/svmot_S01/`; chưa có timesheet hoặc export cuối của người gán, nên chưa thể kết luận về thời gian hay độ chính xác nhãn sau hiệu đính.
