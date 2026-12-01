# trackassist (N1-02A)

Máy tạo track nháp bằng YOLO + ByteTrack, thưa hoá thành keyframe rồi đẩy lên CVAT. Người chỉ sửa chỗ sai. Hiệu quả được đo bằng thí nghiệm baseline (gán tay) → pilot (sửa nháp) trên 8 clip BDD100K MOT 2020.

```text
clip BDD100K ──prepare──▶ ảnh + gt.json
     │
     └─track──▶ raw.json ──refine──▶ pre.json + pre.xml ──qc──▶ review.csv + timeline.html
                                          │
                                          └─cvat push──▶ CVAT (người sửa) ──cvat pull──▶ exports/*.zip
                                                                                 │
                                                       eval ──▶ results/sessions.csv ──report──▶ report/results.*
```

## Chạy thử trong 5 phút (không cần dữ liệu, CVAT hay GPU)

```bash
python -m venv .venv
.venv/Scripts/activate            # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python -m pytest -q               # test chạy trên dữ liệu tổng hợp
python -m trackassist demo        # chạy toàn luồng trên clip tổng hợp
```

`demo` in bảng MOTA/IDF1/IDSW sau từng bước và tạo `runs/demo/timeline.html` để mở bằng trình duyệt.

## Cài đầy đủ

```bash
pip install -r requirements.txt -r requirements-track.txt   # thêm ultralytics, opencv
pip install -e .                                            # có lệnh `trackassist`
cp .env.example .env                                        # điền DATA_ROOT và tài khoản CVAT local
```

`DATA_ROOT` trỏ tới thư mục BDD100K trên ổ chung của nhóm, trong đó có `images/track/val/` và `labels/box_track_20/val/`. Ảnh và nhãn **không** lên git.

## Lệnh

| Lệnh | Việc | Chủ |
|---|---|---|
| `trackassist stats` | Thống kê 200 video val; liệt kê cửa sổ 50 frame có 8–20 track và có che/ra-vào khung (`results/stats_val.csv`, `results/candidate_windows.csv`) | TV1 |
| `trackassist prepare [--clip C01 ...]` | Cắt clip theo `clips/clips.csv`, chép ảnh, đổi GT sang `gt.json` + MOT `gt/gt.txt`, lưu vùng bỏ qua | TV1 |
| `trackassist track C01 ...` | YOLO + tracker → `runs/C01/raw.json` | TV2 |
| `trackassist refine C01 ...` | Lọc, bầu lớp, nối ID, luật rider, lấp khoảng, thưa hoá → `pre.json`, `pre.xml`, `stages/` | TV2 |
| `trackassist qc C01 ...` | `review.csv` + `timeline.html` cho người sửa | TV4 |
| `trackassist cvat push --clip C01 --condition pilot --person TV2` | Tạo task `N1-02A_C01_pilot_TV2`, tải ảnh, import `pre.xml` (baseline: task trống) | TV3 |
| `trackassist cvat pull --clip C01 --condition pilot --person TV2` | Xuất CVAT for video 1.1 → `exports/C01_pilot_TV2.zip` | TV3 |
| `trackassist cvat roundtrip --clip T01 --person TV3` | W1-08: đẩy XML lên rồi kéo về ngay, báo keyframe/cờ có khớp không | TV3 |
| `trackassist eval [--export ...]` | MOTA, IDF1, IDSW so với GT + đếm thao tác → `results/sessions.csv` | TV1 |
| `trackassist eval --machine [--clip ...]` | Đo raw / sau dọn dẹp / sau thưa hoá so với GT, không cần người → `results/machine.csv` | TV1 |
| `trackassist sweep --clip T01 T02` | Dò tham số theo `configs/sweep.yaml`, chọn theo công sửa ước lượng → `results/sweep_best.yaml` | TV2 |
| `trackassist report` | Bảng + biểu đồ baseline vs pilot, hiệu ứng quen tay, đối chiếu mục tiêu → `report/results.md`, `.html` | TV4 |
| `trackassist demo` | Toàn luồng trên dữ liệu tổng hợp | — |

Mọi lệnh nhận `--config configs/final.yaml` để ghi đè `configs/default.yaml`. Mỗi lần `track`/`refine` ghi `run_*.json` (config, commit git, thời gian chạy).

## Luồng một clip pilot

```bash
trackassist prepare --clip C01
trackassist --config configs/final.yaml track C01
trackassist --config configs/final.yaml refine C01
trackassist qc C01
trackassist cvat push --clip C01 --condition pilot --person TV2
# TV2 sửa trên CVAT, bấm giờ, ghi logs/timesheet.csv
trackassist cvat pull --clip C01 --condition pilot --person TV2
trackassist eval --export exports/C01_pilot_TV2.zip
trackassist report
```

## Định nghĩa số đo

- **Thời gian/chuỗi:** từ `logs/timesheet.csv`, `ket_thuc − bat_dau − phut_nghi`. Giá trị `dieu_kien`: `baseline`, `pilot`, `doi_chung` (thêm `hieu_chuan` cho clip C00).
- **Số thao tác** (`trackassist/eval/edits.py`):
  - baseline = số keyframe (kể cả keyframe bật `outside`) + số track tự tạo;
  - pilot = keyframe thêm + keyframe sửa + track thêm + track xoá + ID gộp + ID tách, so với `pre.json`. CVAT đánh số lại ID khi xuất, nên track được liên kết theo số frame trùng nhau với IoU ≥ 0,5. Keyframe coi là giữ nguyên khi cùng frame, cùng cờ và IoU ≥ 0,98. Số keyframe bị xoá và số lần đổi lớp được ghi ở cột riêng, không cộng vào tổng.
- **MOTA, IDF1, IDSW** (`trackassist/eval/mot_metrics.py`): py-motmetrics, ghép theo IoU ≥ 0,5, không phân biệt lớp (độ đúng lớp báo riêng ở cột `label_acc`). GT cao dưới 15 px, lớp `train`/`other person`/`other vehicle`/`trailer` và box `crowd` là vùng bỏ qua.
- **Công sửa ước lượng** (`trackassist/eval/effort.py`): chỉ dùng để dò tham số trên T01–T02, không thay cho số đo thật.

## Cấu trúc

```text
trackassist/
  cli.py            lệnh trackassist <...>
  schema.py         Clip, Track, Box (định dạng nội bộ, frame từ 0)
  io/               bdd.py, mot.py, cvat_xml.py   (chỉ io/ biết MOT và CVAT XML)
  track/            run.py (YOLO + tracker), classmap.py (COCO → BDD, luật rider)
  refine/           filter.py, vote.py, stitch.py, sparsify.py, pipeline.py
  cvat/             client.py (cvat-sdk: tạo task, import, export)
  qc/               rules.py, timeline.py
  eval/             mot_metrics.py, edits.py, effort.py, timesheet.py
  report/           build.py
  synth.py          dữ liệu tổng hợp cho test và demo
configs/            default.yaml, bytetrack_5fps.yaml, final.yaml, sweep.yaml
clips/clips.csv     danh sách clip (không chứa ảnh)
guideline/          GUIDELINE_TRACK.md, ca_kho.md
logs/timesheet.csv
exports/            file xuất từ CVAT (nộp kèm, không có ảnh)
reference/day05/    code tham khảo Lab Day05 (chỉ đọc)
tests/
```

## Ghi chú kỹ thuật

- **Bản nháp chỉ chứa keyframe.** `pre.xml` có keyframe đã thưa hoá cùng một box `outside` sau mỗi đoạn biến mất. Nếu thiếu box này, CVAT sẽ kéo dài track tới hết clip. Trước khi dùng thật, cần xác nhận CVAT giữ đúng điều này (W1-08, lệnh `cvat roundtrip`).
- **Thưa hoá** dùng quy hoạch động để chọn ít keyframe nhất mà box nội suy vẫn có IoU ≥ 0,7 với box tracker ở mọi frame. Frame đổi cờ `occluded` luôn là keyframe.
- **Nối ID:** hai mảnh cùng nhóm lớp, cách nhau ≤ 10 frame, box dự đoán theo vận tốc khớp với box đầu của mảnh sau thì được nối. Chỗ nối luôn được đưa vào `review.csv` (mức Cao) để người xác nhận.
- **motmetrics 1.4.0** còn gọi `np.asfarray`, hàm đã bị bỏ ở NumPy 2. Vì vậy ma trận IoU được tính trong `eval/mot_metrics.py`.
- **CVAT:** dùng `cvat-sdk` cùng phiên bản server (2.82), giống script của các lab.

## Giấy phép và dữ liệu

- BDD100K chỉ dùng cho học tập và nghiên cứu. Không commit ảnh, không đăng ảnh lên dịch vụ ngoài.
- ultralytics dùng giấy phép AGPL-3.0 nên repo để công khai.
- `reference/day05/` chép từ repo Lab Day05 MOT Tracking của khoá học; luật cảnh báo trong `qc/rules.py` dựa theo `check_submission.py` của lab đó.
