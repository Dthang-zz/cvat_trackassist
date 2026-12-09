# Tiến độ dự án `trackassist` (N1-02A)

> **Cập nhật:** 09/12/2026 *(lần trước: 07/12/2026)*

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
| **W1-08** Kiểm tra round-trip CVAT 2.82.1 | Xong (fixture/demo), còn thử trên BDD thật | Khớp 100% (`total = 0`) trên fixture & `demo/pre.xml`, đã sửa `link_tracks` ([`report/W1-08_roundtrip_cvat.md`](report/W1-08_roundtrip_cvat.md)). Nên chạy lại 1 lần trên `T01` |
| **W1-12** Giao diện web `trackassist ui` & `viz` | Xong | Commit `c3965fa`: bảng clip từng bước, đẩy/kéo CVAT, bấm giờ ghi [`logs/timesheet.csv`](logs/timesheet.csv) |
| **Import dữ liệu tự thêm** (`import` + UI upload) | Xong | Cho phép tải video/`.zip` thành `U01–U99`, đẩy `--condition nhap`, chặn `nhap` cho clip đo `C`/`K` ([`trackassist/io/media.py`](trackassist/io/media.py), [`tests/test_import.py`](tests/test_import.py)) |
| **W2** Kiểm khói trên ảnh thật (`S01`, MOT17-09) | Xong | Chạy hết `track → refine → qc → eval --machine → viz` trên 25 frame ([`report/W2_smoke_S01.md`](report/W2_smoke_S01.md)) |
| **W1-03 / W1-09** Thống kê BDD100K & chọn 12 clip | Xong | 200 video val ([`results/stats_val.csv`](results/stats_val.csv)), 1.037 cửa sổ ứng viên ([`results/candidate_windows.csv`](results/candidate_windows.csv)), 12 clip trong [`clips/clips.csv`](clips/clips.csv) |
| **Chuẩn bị dữ liệu (`prepare`)** 12 clip BDD100K | Xong | `C00`, `T01–T02`, `C01–C06`, `K01–K03` đều đã có 50 ảnh, `gt.json`, `ignore.json`, `gt_source_ids.json` trong `runs/` |
| **W1-07 / W1-10** Chạy thử trên `T01`, `T02` | Xong | Chạy hết `track → refine → qc → eval --machine → viz` với `default.yaml` ([`report/W1-07_bdd_T01_T02.md`](report/W1-07_bdd_T01_T02.md), [`results/machine.csv`](results/machine.csv)) |
| **W3-01** Dò tham số (`sweep`) trên `T01`–`T02` | Xong (07/12) | Đủ 486 tổ hợp, chạy lại tracker 6 cấu hình/clip; tracker mặc định vẫn tốt nhất ([`report/W3-01_sweep_T01_T02.md`](report/W3-01_sweep_T01_T02.md)) |
| **W3-02** Chốt [`configs/final.yaml`](configs/final.yaml) (`v0.9-pilot`) | Xong cấu hình, còn gắn tag | `refine.filter.min_len=8`, `min_score=0.15`, `stitch.max_center_dist=0.0`; TB `T01`–`T02`: est 108, IDSW 1.5, MOTA 0.361, IDF1 0.592. Chưa gắn tag `v0.9-pilot` |
| **Bản nháp tập đo `C01`–`C06`** | Xong (07/12) | `track → refine → qc → eval --machine` với `final.yaml`; `pre.xml`, `review.csv`, `timeline.html` trong `runs/C0x/`, số đo máy trong [`results/machine.csv`](results/machine.csv) |
| **W1-11** Hiệu chuẩn `C00` & chốt Guideline v1 | Guideline v1 xong (09/12), `C00` chưa gán | [`guideline/GUIDELINE_TRACK.md`](guideline/GUIDELINE_TRACK.md) là `v1`; 2 ca khó trong [`guideline/ca_kho.md`](guideline/ca_kho.md) đã chốt. `C00` mới xong `prepare` |
| **Thí nghiệm đo** (`baseline`, `pilot`, `doi_chung`) | Chưa bắt đầu | `exports/` trống; [`logs/timesheet.csv`](logs/timesheet.csv) mới có dòng tiêu đề; [`report/results.md`](report/results.md) đang ở `0 cặp clip` |

---

## 2. Trạng thái từng clip trong `runs/`

| Nhóm | Clip | `prepare` | `track` | `refine` | `qc` | `viz` | CVAT / Export |
|---|---|---|---|---|---|---|---|
| Hiệu chuẩn | `C00` | Đã chạy (50 ảnh, GT) | — | — | — | — | Chưa gán |
| Tune | `T01`, `T02` | Đã chạy (50 ảnh, GT) | Đã chạy (`final.yaml`) | Đã chạy (`final.yaml`) | Đã chạy (10 / 26 chỗ) | Đã chạy *(bản `default.yaml`)* | Chưa thử round-trip trên `T01` |
| Đo chính | `C01`–`C06` | Đã chạy (50 ảnh, GT) | Đã chạy (`final.yaml`) | Đã chạy (`final.yaml`) | Đã chạy (1 / 9 / 5 / 33 / 6 / 16 chỗ) | — | Chưa có phiên |
| Đối chứng | `K01`–`K03` | Đã chạy (50 ảnh, GT) | — *(chỉ gán tay)* | — | — | — | Chưa có phiên |
| Kiểm khói | `S01` (MOT17-09) | Đã tạo (25 ảnh, GT) | Đã chạy | Đã chạy | Đã chạy | Đã chạy | — |
| Tổng hợp / test | `demo`, `RT00` | `demo` tổng hợp / `RT00` 50 ảnh trống | — | `demo` | `demo` | — | `RT00` đã round-trip xong |

---

## 3. Ghi nhận kiểm thử & dò tham số (05/12/2026, kiểm lại 07/12/2026)

> **07/12:** `sweep` đầy đủ chạy thành công (máy còn ~9,7 GB commit trống, Docker tắt). Kết quả và quyết định chốt `final.yaml` xem [`report/W3-01_sweep_T01_T02.md`](report/W3-01_sweep_T01_T02.md). Kết quả `refine.*` cũ của 05/12 được lưu ở `results/sweep_refine_only_0512.csv`. Phần dưới đây là ghi nhận ngày 05/12.

- **Kiểm thử (`pytest -q`):** `52 passed` (chạy trên Python 3.14.7). Chạy lại 07/12: vẫn `52 passed` (19 s), chỉ còn cảnh báo `StarletteDeprecationWarning` về `httpx` trong `TestClient`. Lưu ý kỹ thuật: các test trong [`tests/test_ui.py`](tests/test_ui.py) dùng `TestClient` tạo local socketpair nên cần chạy ngoài sandbox hạn chế mạng; 44 test không dùng `TestClient` chạy ổn trong sandbox.
- **Dò tham số `refine.*` trên `T01`–`T02` (81 tổ hợp từ `raw.json` hiện có, `track_buffer=10`, `match_thresh=0.8`):**
  - Chạy đầy đủ [`configs/sweep.yaml`](configs/sweep.yaml) (có `tracker.*`) gặp lỗi `DefaultCPUAllocator: not enough memory: you tried to allocate 565248000 bytes` khi máy chỉ còn ~`1,86 GB` RAM vật lý / `2,17 GB` commit trống (ví dụ khi mở nhiều app hoặc Docker CVAT chạy song song).
  - Kết quả phần `refine.*` (`results/sweep.csv`, `results/sweep_best.yaml`):
    - **Mặc định (`min_len=5, min_score=0.3, max_center_dist=0.6, iou_thr=0.7`):** `T01` (`MOTA 0.2714, IDF1 0.5277, IDSW 0, est 73`), `T02` (`MOTA 0.4279, IDF1 0.5457, IDSW 6, est 146`) → TB `est_total = 109.5`, `MOTA = 0.3496`, `IDF1 = 0.5367`.
    - **Tốt nhất theo `est_total` (`min_len=8, min_score=0.15/0.2, max_center_dist=0.0, iou_thr=0.7`):** `T01` (`MOTA 0.2261, IDF1 0.5333, IDSW 0, est 75`), `T02` (`MOTA 0.4967, IDF1 0.6497, IDSW 3, est 141`) → TB `est_total = 108`, `IDSW = 1.5`, `MOTA = 0.3614`, `IDF1 = 0.5915`.
    - **MOTA/IDF1 cao hơn (`min_len=5, min_score=0.2, max_center_dist=0.6, iou_thr=0.7`):** `T01` (`MOTA 0.2412, IDF1 0.5465, IDSW 0, est 74`), `T02` (`MOTA 0.5521, IDF1 0.6531, IDSW 6, est 144`) → TB `est_total = 109`, `IDSW = 3`, `MOTA = 0.3967`, `IDF1 = 0.5998`.

---

## 4. Checklist việc tiếp theo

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
