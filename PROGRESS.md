# Tiến độ dự án `trackassist` (N1-02A)

<<<<<<< HEAD
> **Cập nhật:** 09/12/2026 *(lần trước: 07/12/2026)*
=======
> **Cập nhật:** 10/12/2026

> **Quyết định dữ liệu (08/12/2026):** BDD100K MOT 2020, split `val`, là bộ dữ liệu chính cho thí nghiệm detector + tracker. Phạm vi clip hiện có và hướng dẫn bắt đầu ở [`report/experiment_data_scope.md`](report/experiment_data_scope.md). C01–C06 là tập đánh giá ban đầu; cần xem kết quả pilot trước khi kết luận cỡ mẫu đã đủ.

> **Kiểm tra checkout hiện tại (10/12/2026):** `data/bdd100k_pilot` và artefact prepare đủ 12 clip; `configs/final.yaml` và bộ quy tắc guideline v1 đã ghi. Đã sinh raw/refine/QC và tạo 12 task baseline/pilot C01–C06 trên CVAT local. Chưa có phiên người gán, timesheet hay phần trăm tiết kiệm thời gian. C00 của lead chưa được đồng bộ vào repo ([chi tiết](report/C00_calibration_status.md)).

> **Khả năng sẵn sàng:** Các thiếu sót đang chặn, lỗi thiếu bộ nhớ khi sinh draft C01–C06 và trạng thái hiện tại được ghi tại [`report/pilot_readiness.md`](report/pilot_readiness.md).

> **Task local:** 12 task baseline/pilot C01–C06 và metric draft máy được liệt kê tại [`report/local_experiment_status.md`](report/local_experiment_status.md). Task còn trống cho người gán; chưa có thời gian/độ chính xác cuối.
>>>>>>> d7b4eb8 (update UI)

Tài liệu tổng hợp trạng thái thực tế của tool, dữ liệu clip, kết quả thử nghiệm và các việc còn lại trước khi chạy thí nghiệm baseline/pilot. Lịch theo kế hoạch 2 tuần: M1 08/12, M2 12/12, M3 17/12, nộp 19/12.

---

## 0. Tóm tắt nhanh (09/12/2026)

- **Guideline v1 đã chốt (09/12):** người lái và xe hai bánh là 2 track riêng; box chỉ bao phần nhìn thấy (cả khi bị che lẫn bị cắt ở mép ảnh). Xem [`guideline/GUIDELINE_TRACK.md`](guideline/GUIDELINE_TRACK.md) và [`guideline/ca_kho.md`](guideline/ca_kho.md). Chốt trước buổi hiệu chuẩn `C00`; buổi `C00` vẫn làm để cả nhóm gán thử theo v1.
- **08/12:** extension Chrome/Edge cho CVAT (E-01…E-08) trên nhánh `ext-mvp` (tách từ `ext-main`), chưa push; còn E-09 (người thử bấm giờ trên CVAT thật). Không dùng extension trong phiên đo `C`/`K`.
- **Trễ mốc M1 (08/12):** chưa chạy `cvat roundtrip` trên `T01`. Mốc M2 (12/12) còn chặn bởi gộp nhánh + tag `v0.9-pilot` và 6 phiên baseline (cần cả 3 người). Chưa phiên đo nào được bấm giờ: `logs/timesheet.csv` mới có dòng tiêu đề, `exports/` trống.
- **Nhánh chưa gộp:** `origin/main` vẫn ở `e96f5af`; nhánh `w1-12-web-ui` có các commit từ `dca9196` trở đi chưa push. Chưa có tag nào.
- **Kiểm thử:** `pytest -q` trên `ext-mvp` ngày 09/12: `68 passed`.
- **Lưu ý `C01`:** với `final.yaml` bản nháp chỉ còn 1/14 track (MOTA 0.29 → 0.12) vì track raw rất ngắn bị `min_len=8` lọc; không chỉnh cấu hình theo clip đo, chỉ ghi lại để giải thích khi phân tích.

---

## 1. Tiến độ theo hạng mục

| Hạng mục | Trạng thái | Ghi chú & bằng chứng |
|---|---|---|
| **W1-02** Khung repo, CLI, pipeline, eval, report | Xong | Commit `deba365`, `e96f5af`; đầy đủ lệnh trong [`trackassist/cli.py`](trackassist/cli.py) |
| **W1-08** Kiểm tra round-trip CVAT 2.82.1 | Xong kỹ thuật | T01 BDD thật: round-trip không đổi keyframe/label/cờ, `total = 0`. Kiểm tra riêng một edit có chủ đích phát hiện đúng 1 box, 1 label và 1 track bị đổi/xóa. Các thao tác này không phải dữ liệu người gán. |
| **W1-12** Giao diện web `trackassist ui` & `viz` | Xong | Commit `c3965fa`: bảng clip từng bước, đẩy/kéo CVAT, bấm giờ ghi [`logs/timesheet.csv`](logs/timesheet.csv) |
| **Import dữ liệu tự thêm** (`import` + UI upload) | Xong | Cho phép tải video/`.zip` thành `U01–U99`, đẩy `--condition nhap`, chặn `nhap` cho clip đo `C`/`K` ([`trackassist/io/media.py`](trackassist/io/media.py), [`tests/test_import.py`](tests/test_import.py)) |
| **W2** Kiểm khói trên ảnh thật (`S01`, MOT17-09) | Xong | Chạy hết `track → refine → qc → eval --machine → viz` trên 25 frame ([`report/W2_smoke_S01.md`](report/W2_smoke_S01.md)) |
| **W1-03 / W1-09** Thống kê BDD100K & chọn 12 clip | Xong | 200 video val ([`results/stats_val.csv`](results/stats_val.csv)), 1.037 cửa sổ ứng viên ([`results/candidate_windows.csv`](results/candidate_windows.csv)), 12 clip trong [`clips/clips.csv`](clips/clips.csv) |
| **Chuẩn bị dữ liệu (`prepare`)** 12 clip BDD100K | Xong | `C00`, `T01–T02`, `C01–C06`, `K01–K03` đều đã có 50 ảnh, `gt.json`, `ignore.json`, `gt_source_ids.json` trong `runs/` |
| **W1-07 / W1-10** Chạy thử trên `T01`, `T02` | Xong | Chạy hết `track → refine → qc → eval --machine → viz` với `default.yaml` ([`report/W1-07_bdd_T01_T02.md`](report/W1-07_bdd_T01_T02.md), [`results/machine.csv`](results/machine.csv)) |
<<<<<<< HEAD
| **W3-01** Dò tham số (`sweep`) trên `T01`–`T02` | Xong (07/12) | Đủ 486 tổ hợp, chạy lại tracker 6 cấu hình/clip; tracker mặc định vẫn tốt nhất ([`report/W3-01_sweep_T01_T02.md`](report/W3-01_sweep_T01_T02.md)) |
| **W3-02** Chốt [`configs/final.yaml`](configs/final.yaml) (`v0.9-pilot`) | Xong cấu hình, còn gắn tag | `refine.filter.min_len=8`, `min_score=0.15`, `stitch.max_center_dist=0.0`; TB `T01`–`T02`: est 108, IDSW 1.5, MOTA 0.361, IDF1 0.592. Chưa gắn tag `v0.9-pilot` |
| **Bản nháp tập đo `C01`–`C06`** | Xong (07/12) | `track → refine → qc → eval --machine` với `final.yaml`; `pre.xml`, `review.csv`, `timeline.html` trong `runs/C0x/`, số đo máy trong [`results/machine.csv`](results/machine.csv) |
| **W1-11** Hiệu chuẩn `C00` & chốt Guideline v1 | Guideline v1 xong (09/12), `C00` chưa gán | [`guideline/GUIDELINE_TRACK.md`](guideline/GUIDELINE_TRACK.md) là `v1`; 2 ca khó trong [`guideline/ca_kho.md`](guideline/ca_kho.md) đã chốt. `C00` mới xong `prepare` |
| **Thí nghiệm đo** (`baseline`, `pilot`, `doi_chung`) | Chưa bắt đầu | `exports/` trống; [`logs/timesheet.csv`](logs/timesheet.csv) mới có dòng tiêu đề; [`report/results.md`](report/results.md) đang ở `0 cặp clip` |
=======
| **W3-01** Dò tham số (`sweep`) trên `T01`–`T02` | Xong phần `refine.*`, còn phần `tracker.*` | Đã chạy 81 tổ hợp `refine.*` trên `raw.json`; phần `tracker.*` bị nghẽn bộ nhớ cấp phát CPU khi chạy YOLO ở `imgsz=1280` (xem mục 3) |
| **W3-02** Chốt [`configs/final.yaml`](configs/final.yaml) (`v0.9-pilot`) | Đã đóng băng cấu hình pilot ban đầu | Giữ default sau 81 tổ hợp refine trên T01–T02; tracker/model chưa được sweep đầy đủ. `device: cpu` để tái lập môi trường đo. Không gọi đây là cấu hình tối ưu. |
| **W1-11** Hiệu chuẩn `C00` & guideline v1 | Quy tắc v1 đã khóa; hiệu chuẩn người chưa xong | Đã đối chiếu rider/xe hai bánh và box che khuất với BDD GT, ghi vào [`guideline/ca_kho.md`](guideline/ca_kho.md). Task TV1–TV3 còn trống; chưa có đồng thuận hay thời gian gán thật ([trạng thái](report/C00_calibration_status.md)). |
| **Thí nghiệm đo** (`baseline`, `pilot`, `doi_chung`) | Task local đã tạo; chờ người gán | `logs/timesheet.csv` chưa có phiên đo và chưa có export người gán. Chưa có phần trăm giảm thời gian để báo cáo. |
>>>>>>> d7b4eb8 (update UI)

---

## 2. Trạng thái từng clip trong `runs/`

| Nhóm | Clip | `prepare` | `track` | `refine` | `qc` | `viz` | CVAT / Export |
|---|---|---|---|---|---|---|---|
<<<<<<< HEAD
| Hiệu chuẩn | `C00` | Đã chạy (50 ảnh, GT) | — | — | — | — | Chưa gán |
| Tune | `T01`, `T02` | Đã chạy (50 ảnh, GT) | Đã chạy (`final.yaml`) | Đã chạy (`final.yaml`) | Đã chạy (10 / 26 chỗ) | Đã chạy *(bản `default.yaml`)* | Chưa thử round-trip trên `T01` |
| Đo chính | `C01`–`C06` | Đã chạy (50 ảnh, GT) | Đã chạy (`final.yaml`) | Đã chạy (`final.yaml`) | Đã chạy (1 / 9 / 5 / 33 / 6 / 16 chỗ) | — | Chưa có phiên |
=======
| Hiệu chuẩn | `C00` | Đã chạy (50 ảnh, GT) | — | — | — | — | 3 task TV1–TV3 đã tạo; hiện trống, chờ người gán |
| Tune | `T01`, `T02` | Đã chạy (50 ảnh, GT) | Đã chạy | Đã chạy | Đã chạy | Đã chạy | Round-trip thật T01 đã qua (`total=0`) |
| Đo chính | `C01`–`C06` | Đã chạy (50 ảnh, GT) | Đã chạy tuần tự | Đã chạy | Đã chạy | — | 6 baseline task trống + 6 pilot task có draft; chờ người gán |
>>>>>>> d7b4eb8 (update UI)
| Đối chứng | `K01`–`K03` | Đã chạy (50 ảnh, GT) | — *(chỉ gán tay)* | — | — | — | Chưa có phiên |
| Kiểm khói | `S01` (MOT17-09) | Đã tạo (25 ảnh, GT) | Đã chạy | Đã chạy | Đã chạy | Đã chạy | — |
| Tổng hợp / test | `demo`, `RT00` | `demo` tổng hợp / `RT00` 50 ảnh trống | — | `demo` | `demo` | — | `RT00` đã round-trip xong |

---

## 3. Ghi nhận kiểm thử & dò tham số (05/12/2026, kiểm lại 07/12/2026)

<<<<<<< HEAD
> **07/12:** `sweep` đầy đủ chạy thành công (máy còn ~9,7 GB commit trống, Docker tắt). Kết quả và quyết định chốt `final.yaml` xem [`report/W3-01_sweep_T01_T02.md`](report/W3-01_sweep_T01_T02.md). Kết quả `refine.*` cũ của 05/12 được lưu ở `results/sweep_refine_only_0512.csv`. Phần dưới đây là ghi nhận ngày 05/12.

- **Kiểm thử (`pytest -q`):** `52 passed` (chạy trên Python 3.14.7). Chạy lại 07/12: vẫn `52 passed` (19 s), chỉ còn cảnh báo `StarletteDeprecationWarning` về `httpx` trong `TestClient`. Lưu ý kỹ thuật: các test trong [`tests/test_ui.py`](tests/test_ui.py) dùng `TestClient` tạo local socketpair nên cần chạy ngoài sandbox hạn chế mạng; 44 test không dùng `TestClient` chạy ổn trong sandbox.
=======
- **Kiểm thử (`.venv\Scripts\python.exe -m pytest -q`, 10/12/2026):** `55 passed`. Có một cảnh báo deprecation từ Starlette/httpx trong test UI. Regression tests xác nhận phiên chưa hoàn tất không được tính vào cặp baseline/pilot; doctor báo thiếu C00 và CVAT cảnh báo khi mở pilot local chưa có C00 đồng bộ.
>>>>>>> d7b4eb8 (update UI)
- **Dò tham số `refine.*` trên `T01`–`T02` (81 tổ hợp từ `raw.json` hiện có, `track_buffer=10`, `match_thresh=0.8`):**
  - Chạy đầy đủ [`configs/sweep.yaml`](configs/sweep.yaml) (có `tracker.*`) gặp lỗi `DefaultCPUAllocator: not enough memory: you tried to allocate 565248000 bytes` khi máy chỉ còn ~`1,86 GB` RAM vật lý / `2,17 GB` commit trống (ví dụ khi mở nhiều app hoặc Docker CVAT chạy song song).
  - Kết quả phần `refine.*` (`results/sweep.csv`, `results/sweep_best.yaml`):
    - **Mặc định (`min_len=5, min_score=0.3, max_center_dist=0.6, iou_thr=0.7`):** `T01` (`MOTA 0.2714, IDF1 0.5277, IDSW 0, est 73`), `T02` (`MOTA 0.4279, IDF1 0.5457, IDSW 6, est 146`) → TB `est_total = 109.5`, `MOTA = 0.3496`, `IDF1 = 0.5367`.
    - **Tốt nhất theo `est_total` (`min_len=8, min_score=0.15/0.2, max_center_dist=0.0, iou_thr=0.7`):** `T01` (`MOTA 0.2261, IDF1 0.5333, IDSW 0, est 75`), `T02` (`MOTA 0.4967, IDF1 0.6497, IDSW 3, est 141`) → TB `est_total = 108`, `IDSW = 1.5`, `MOTA = 0.3614`, `IDF1 = 0.5915`.
    - **MOTA/IDF1 cao hơn (`min_len=5, min_score=0.2, max_center_dist=0.6, iou_thr=0.7`):** `T01` (`MOTA 0.2412, IDF1 0.5465, IDSW 0, est 74`), `T02` (`MOTA 0.5521, IDF1 0.6531, IDSW 6, est 144`) → TB `est_total = 109`, `IDSW = 3`, `MOTA = 0.3967`, `IDF1 = 0.5998`.

---

## 4. Việc còn lại

<<<<<<< HEAD
> Thứ tự ưu tiên còn lại: gộp nhánh + tag `v0.9-pilot` → roundtrip `T01` → gán thử `C00` theo guideline v1 → 6 phiên `baseline` trước 12/12. Nên gộp `w1-12-web-ui` vào `main` trước khi gắn tag `v0.9-pilot`.

- [x] **Chạy full `W3-01`** (07/12, 486 tổ hợp).
- [x] **Chốt [`configs/final.yaml`](configs/final.yaml) (`W3-02`)** và chạy lại `T01`, `T02` với `--config configs/final.yaml` (07/12).
- [ ] **Gộp `w1-12-web-ui` vào `main` rồi gắn tag `v0.9-pilot`.**
- [ ] **Kiểm tra round-trip CVAT trên ảnh BDD thật (`T01`):**
  ```bash
  trackassist cvat roundtrip --clip T01
  ```
- [x] **Chốt guideline v1** (09/12): 2 ca khó trong [`guideline/ca_kho.md`](guideline/ca_kho.md) — `rider` + xe hai bánh là 2 track riêng; box chỉ bao phần nhìn thấy.
- [ ] **Buổi hiệu chuẩn `C00` (`W1-11`):** đẩy `C00` lên CVAT (`--condition hieu_chuan`, một task chung vì tool không còn tách theo người), cả nhóm gán thử theo guideline v1 (bấm giờ trên UI), kéo về so sánh. Nếu phải sửa luật thì sửa **trước** phiên baseline đầu tiên.
- [x] **Chuẩn bị bản nháp cho tập đo `C01`–`C06`** (07/12):
  ```bash
  trackassist --config configs/final.yaml track C01 C02 C03 C04 C05 C06
  trackassist --config configs/final.yaml refine C01 C02 C03 C04 C05 C06
  trackassist qc C01 C02 C03 C04 C05 C06
  ```
- [ ] **Chạy thí nghiệm theo [`clips/phan_cong.csv`](clips/phan_cong.csv):** đẩy task CVAT (`baseline` trước ở tuần 2, `pilot` + `doi_chung` ở tuần 3), bấm giờ trên `trackassist ui`, kéo export về `exports/`, chạy `trackassist eval` và `trackassist report`.
=======
- [ ] **Hoàn tất ba phiên C00:** mỗi người TV1–TV3 mở task CVAT được phân công, gán độc lập đủ 50 frame, ghi timer thật và đánh dấu hoàn tất. Hiện chưa có bản gán nào; task link và phân công nằm trong `clips/phan_cong.csv`.
- [ ] **Đối chiếu C00:** tải ba export, tính đồng thuận/khác biệt so với nhau và GT, chốt các điểm còn bất đồng. Nếu sửa quy tắc, phát hành phiên bản guideline mới trước khi mở tập đo.
- [x] **Sinh và kiểm QC bản nháp C01–C06** bằng `configs/final.yaml`; baseline CVAT tách khỏi các bản nháp pilot. Các task local được liệt kê trong [`report/local_experiment_status.md`](report/local_experiment_status.md).
- [ ] **Hoàn tất baseline và pilot theo** [`clips/phan_cong.csv`](clips/phan_cong.csv), gán job cho người phù hợp, ghi đủ timesheet và export cho từng phiên.
- [ ] **Tổng hợp kết quả** bằng `trackassist eval` và `trackassist report`; chỉ kết luận phần trăm giảm từ các cặp baseline/pilot đã hoàn tất.
- [ ] **Bổ sung `truncated` vào CVAT schema hoặc thống nhất loại khỏi metric** trước khi diễn giải độ chính xác thuộc tính này. Hiện tại schema không biểu diễn cờ đó.
>>>>>>> d7b4eb8 (update UI)
