# Quy trình thí nghiệm thực tế: TrackAssist × SVMOT

## Mục đích

So sánh hai cách gán nhãn trên dữ liệu có ground truth:

1. **Baseline:** người gán tạo track và box từ đầu.
2. **Pilot:** người gán sửa bản nháp YOLO + ByteTrack + refine.

Đo thời gian làm nhãn, số thao tác sửa và chất lượng cuối của từng điều kiện so với GT. GT chỉ dùng cho đánh giá, không đưa vào CVAT.

## Chọn và quản lý dữ liệu

SVMOT được chọn từ [Zenodo record 19468203](https://zenodo.org/records/19468203). Bộ dữ liệu có 30 sequence, annotation dạng MOT, split test theo scene và giấy phép CC BY-NC 4.0. Thí nghiệm pilot hiện dùng `seq_23_morning` ở test split, thuộc scene 05. Chỉ tải frame được lấy mẫu từ archive; không cần tải toàn bộ archive 18.3 GB.

Trước khi thêm một bộ dữ liệu mới, xác minh và ghi vào manifest: nguồn/DOI, giấy phép, annotation format, danh sách lớp và định nghĩa ID, độ phân giải/tốc độ frame, split chính thức, cách chọn clip, mapping lớp sang `trackassist.schema.LABELS`, và các vùng ignore. Giữ clip test theo scene tách biệt khỏi dữ liệu tune. Không dùng clip đã xem GT để tinh chỉnh tham số rồi báo nó là test.

## Chạy lại pilot SVMOT

Điều kiện cần: Windows, `.venv` đã cài `requirements.txt` và `requirements-track.txt`, CVAT local đang chạy, PAT nằm trong `.env` dưới `CVAT_TOKEN`. Script bỏ qua bước đã có artefact và task đã ghi trong `runs/S01/cvat_tasks.json`.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start_svmot_pilot.ps1
```

Không cần activate `.venv`; launcher gọi trực tiếp interpreter trong workspace. `ExecutionPolicy Bypass` chỉ áp dụng cho tiến trình PowerShell chạy launcher này.

Launcher lấy 50 frame cách nhau 5 frame nguồn, chạy detector/tracker, refine, QC, đánh giá raw/cleaned/pre trên GT, tạo biểu đồ/báo cáo và đảm bảo có hai task CVAT:

- `N1-02A_S01_baseline_TV1`: annotation trống.
- `N1-02A_S01_pilot_TV1`: đã nhập bản nháp máy.

Các task có cùng ảnh và schema nhãn. GT vẫn ở `runs/S01/gt.json` và `runs/S01/ignore.json` trên máy nghiên cứu. `results/machine.csv` giữ kết quả clip khác khi chạy `eval --machine --clip S01`.

## Thao tác người gán

1. Mở task baseline, đợi ảnh tải xong, chọn TV1 + `S01/baseline` trong giao diện bấm giờ, bắt đầu timer, rồi gán theo `guideline/GUIDELINE_TRACK.md`.
2. Tạm dừng timer khi nghỉ; kết thúc với trạng thái hoàn thành và ghi chú nếu chưa xong.
3. Làm tương tự cho task pilot với điều kiện `pilot`. Không mở GT trong lúc gán.
4. Dùng cùng quy tắc box, lớp, ID và occlusion cho hai điều kiện.
5. Xuất hai task từ CVAT bằng CVAT for video 1.1 (không kèm ảnh), đặt tên chính xác:
   - `exports/S01_baseline_TV1.zip`
   - `exports/S01_pilot_TV1.zip`

Hoặc kéo export bằng CLI:

```powershell
.\.venv\Scripts\trackassist.exe cvat pull --clip S01 --condition baseline --person TV1
.\.venv\Scripts\trackassist.exe cvat pull --clip S01 --condition pilot --person TV1
```

Sau khi cả hai task đã hoàn tất:

```powershell
.\.venv\Scripts\trackassist.exe eval --export exports/S01_baseline_TV1.zip exports/S01_pilot_TV1.zip
.\.venv\Scripts\trackassist.exe report
```

`eval` đối chiếu annotation cuối với GT bằng MOTA, IDF1, ID switches, false positive, miss và `label_acc`; đồng thời so edit count baseline/pilot. `report` ghép các metric với thời lượng trong `logs/timesheet.csv`.

## Thiết kế để có bằng chứng ứng dụng

Pilot S01 chỉ xác nhận quy trình chạy end-to-end; một sequence và một người chưa đủ chứng minh hiệu quả. Sau khi xử lý mapping lớp trên S01, mở rộng sang nhiều sequence test độc lập, ưu tiên tách theo scene. Phân bổ baseline/pilot cân bằng giữa người gán và độ khó clip. Tránh để cùng một người thấy bản nháp trước khi làm baseline cho cùng clip; nếu dùng thiết kế lặp trên cùng clip thì cân bằng thứ tự và ghi rõ hiệu ứng quen tay.

Báo cáo theo từng clip/người và trung vị mức giảm:

- Thời gian: `1 - phút pilot / phút baseline` (dùng thời gian thực trừ thời gian nghỉ).
- Số thao tác: `1 - edits pilot / edits baseline`.
- Chất lượng: chênh lệch MOTA, IDF1, IDSW, FP/FN và độ đúng lớp so với GT.

Chỉ kết luận có ích thực tế nếu giảm thời gian/thao tác đạt ngưỡng định trước và chất lượng cuối không giảm quá ngưỡng. Báo cả clip không cải thiện, không chỉ trung bình. Với nhiều clip, dùng clip/scene làm đơn vị phân tích; frame trong cùng clip không phải các mẫu độc lập.

## Trạng thái pilot S01

Task và pipeline đã tạo; metric baseline máy hiện có trong `results/svmot_S01/report.md`. Đây chưa phải so sánh thời gian người gán. Cần TV1 hoàn tất baseline và pilot, ghi timesheet, rồi export để tính chất lượng nhãn cuối. Bản nháp hiện còn false positive cao và lệch bus/car; xem kết quả trước khi dùng như bằng chứng thành công.
