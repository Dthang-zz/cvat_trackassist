# Hướng dẫn luyện tập trọn quy trình trên clip `P01`

> Mục đích: chạy thử **toàn bộ** quy trình (máy làm bản nháp → người gán tay → người sửa nháp → chấm điểm → báo cáo) trên một clip **có ground truth** nhưng **không thuộc thí nghiệm**, để cả nhóm quen tool và CVAT trước khi đo thật.
> Mọi kết quả luyện tập ghi ra chỗ riêng, **không** lẫn vào `exports/`, `results/`, `logs/timesheet.csv` hay `report/results.md`.

---

## 0. Dữ liệu dùng để luyện tập

| | |
|---|---|
| **Dataset** | BDD100K MOT 2020, tập `val` (cùng nguồn với các clip đo, ảnh 1280×720, 5 fps) |
| **Clip** | `P01` = video `b204a5c1-064b0040`, frame 130–179 (50 ảnh = 10 giây) |
| **Ground truth** | 12 track: 6 `pedestrian`, 5 `car`, 1 `bus`; 9 track bị che, 5 lần ra/vào khung, 8 track có khoảng vắng |
| **Vì sao chọn** | Video **không trùng** clip nào trong `clips/clips.csv` (`C00`, `T01–T02`, `C01–C06`, `K01–K03`), lấy từ `results/candidate_windows.csv`. Có cả người đi bộ lẫn xe, có che khuất nên đủ khó để tập |
| **Giấy phép** | BDD100K chỉ dùng cho nghiên cứu, không thương mại; ảnh và nhãn không lên git |

Các file cấu hình luyện tập (đã có sẵn trong repo):

| File | Vai trò |
|---|---|
| [`configs/luyen_tap.yaml`](../configs/luyen_tap.yaml) | Tham số giống hệt `final.yaml`; đổi đường dẫn ra chỗ riêng |
| [`clips/luyen_tap.csv`](../clips/luyen_tap.csv) | Danh sách clip luyện tập (chỉ `P01`) |
| [`clips/phan_cong_luyen_tap.csv`](../clips/phan_cong_luyen_tap.csv) | Phiên luyện tập: `P01` baseline và pilot cho `TV1` (sửa tên người nếu cần) |

Kết quả luyện tập nằm ở: `runs/P01/`, `exports_luyen_tap/`, `results/luyen_tap/`, `logs/timesheet_luyen_tap.csv`.

> **Quy tắc:** mọi lệnh trong hướng dẫn này đều có `--config configs/luyen_tap.yaml`. Quên tham số này thì kết quả sẽ rơi vào thư mục của thí nghiệm thật.

---

## 1. Chuẩn bị môi trường (một lần)

**1.1. Mở terminal ở thư mục dự án và bật môi trường Python**

```powershell
cd C:\Users\Thang\Downloads\N1-02A-trackassist
.venv\Scripts\activate
trackassist --help          # thấy danh sách lệnh là được
```

**1.2. Kiểm tra `.env`**: có `DATA_ROOT` trỏ tới thư mục BDD100K và tài khoản CVAT (`CVAT_HOST`, `CVAT_USER`, `CVAT_PASSWORD`).

**1.3. Bật CVAT**

1. Mở **Docker Desktop**, chờ đến khi báo *Engine running*.
2. Chạy:
   ```powershell
   cd C:\Users\Thang\cvat
   docker compose up -d
   ```
3. Mở <http://localhost:8080>, đăng nhập bằng tài khoản trong `.env`.

> Docker + CVAT tốn nhiều RAM. Nếu cần chạy lại `track` (YOLO) thì làm trước khi bật CVAT, hoặc đóng bớt ứng dụng.

---

## 2. Máy làm bản nháp (đã chạy sẵn, chạy lại nếu muốn)

```powershell
trackassist --config configs/luyen_tap.yaml prepare            # cắt 50 ảnh + GT     → runs/P01/images, gt.json
trackassist --config configs/luyen_tap.yaml track P01          # YOLO11s + ByteTrack → raw.json
trackassist --config configs/luyen_tap.yaml refine P01         # lọc, nối ID, thưa hoá → pre.json, pre.xml
trackassist --config configs/luyen_tap.yaml qc P01             # chỗ cần xem         → review.csv, timeline.html
trackassist --config configs/luyen_tap.yaml eval --machine     # điểm bản nháp so GT → results/luyen_tap/machine.csv
```

**Kết quả đã chạy ngày 07/12/2026:**

| Giai đoạn | Số track | Keyframe | MOTA | IDF1 | IDSW | FP | Miss |
|---|---|---|---|---|---|---|---|
| `raw` (YOLO + ByteTrack thô) | 32 | 732 | 0,079 | 0,633 | 1 | 347 | 84 |
| `cleaned` (sau lọc/nối) | 12 | 438 | 0,653 | 0,820 | 0 | 66 | 97 |
| `pre` (sau thưa hoá, bản đưa lên CVAT) | 12 | **75** | **0,648** | **0,818** | 0 | 67 | 98 |

- Công sửa ước lượng (`est_total`): **95** thao tác. QC báo **22** chỗ cần xem.
- Thưa hoá: 438 → 75 keyframe (−83%), điểm gần như không đổi.

Muốn xem bằng mắt (không bắt buộc, **không xem GT trước khi gán**):

```powershell
trackassist --config configs/luyen_tap.yaml viz P01 --stage pre    # → runs/P01/viz_pre.mp4
```

---

## 3. Mở giao diện web

```powershell
trackassist --config configs/luyen_tap.yaml ui
```

Trình duyệt mở <http://127.0.0.1:8765>. Ở góc trên, chọn **"Bạn là"** = `TV1` (hoặc người được phân công trong `clips/phan_cong_luyen_tap.csv`).

> Mọi nút trên giao diện chạy đúng lệnh `trackassist` với cấu hình luyện tập, nên dùng giao diện hay gõ lệnh đều ra cùng file.

---

## 4. Phiên 1: `baseline` (gán tay từ đầu)

**4.1. Đẩy task trống lên CVAT**

```powershell
trackassist --config configs/luyen_tap.yaml cvat push --clip P01 --condition baseline --person TV1
```
(hoặc trên giao diện: dòng `P01` → **CVAT** → *baseline*). Tạo task `N1-02A_P01_baseline_TV1`.

**4.2. Mở job trên CVAT** (Tasks → `N1-02A_P01_baseline_TV1` → Job #…), chờ ảnh tải xong.

**4.3. Bấm giờ:** trên giao diện web chọn phiên `P01 · baseline`, tick 2 ô (*Job đã mở…*, *Chưa xem GT…*), bấm **Bắt đầu bấm giờ**.

**4.4. Gán theo [`GUIDELINE_TRACK.md`](GUIDELINE_TRACK.md)**:

1. Chọn công cụ **Rectangle**, chế độ **Track** (không phải Shape), chọn nhãn (`pedestrian`, `car`, `bus`…).
2. Vẽ box ở frame vật xuất hiện → CVAT tạo track.
3. Nhảy vài frame (phím `F` tiến / `D` lùi, hoặc kéo thanh thời gian), **kéo box cho khớp vật** → CVAT tự tạo keyframe và nội suy các frame ở giữa.
4. Khi vật **ra khỏi khung / biến mất**: ở frame đầu tiên không còn thấy, bật **Outside** (nút con mắt gạch / phím `O`).
5. Khi vật **bị che**: bật **Occluded** (phím `Q`) ở frame bắt đầu bị che, tắt ở frame hết che.
6. Box cao dưới 15 px thì không gán.
7. Lặp lại cho mọi vật. Cuối cùng tua lại cả clip một lượt kiểm tra. **Save** (`Ctrl+S`).

**4.5. Kết thúc phiên** trên giao diện → chọn *Xong* → ghi chú (nếu có) → một dòng được ghi vào `logs/timesheet_luyen_tap.csv`.

**4.6. Kéo kết quả về**

```powershell
trackassist --config configs/luyen_tap.yaml cvat pull --clip P01 --condition baseline --person TV1
```
→ `exports_luyen_tap/P01_baseline_TV1.zip`

---

## 5. Phiên 2: `pilot` (sửa bản nháp của máy)

> Nếu có người thứ hai, để **người khác** làm phiên này (sửa `clips/phan_cong_luyen_tap.csv`, ví dụ `P01,pilot,TV2`). Nếu cùng một người thì phiên 2 sẽ nhanh hơn một phần vì đã quen clip; với luyện tập thì chấp nhận được, nhưng **đừng** dùng con số này để kết luận.

**5.1. Đẩy task có sẵn bản nháp**

```powershell
trackassist --config configs/luyen_tap.yaml cvat push --clip P01 --condition pilot --person TV1
```
Task `N1-02A_P01_pilot_TV1` đã có 12 track, 75 keyframe từ `pre.xml`.

**5.2. Mở sẵn danh sách chỗ cần xem**: `runs/P01/timeline.html` (mở bằng trình duyệt) hoặc `runs/P01/review.csv`. Ví dụ:

| Track | Frame | Gợi ý |
|---|---|---|
| 6 (car) | 0–42 | độ tin cậy trung bình 0,30: có thể là track giả |
| 7 (car) | 0–49 | độ tin cậy 0,35: có thể là track giả |
| 6 (car) | 1–7 | vắng 7 frame rồi xuất hiện lại: kiểm cờ outside và ID |

**5.3. Bấm giờ** như mục 4.3 (chọn phiên `P01 · pilot`).

**5.4. Sửa theo 3 lượt:**

1. **Lượt QC:** đi qua từng dòng trong `review.csv`. Track giả → xoá cả track (`Del`). Hai mảnh cùng một vật → **Merge**. Một track nhảy sang vật khác → **Split** ở frame nhảy. Sai lớp → đổi nhãn cho cả track.
2. **Lượt box:** phát video; chỗ box lệch khỏi vật thì **kéo box ở đúng frame đó**: CVAT tự thêm keyframe và nội suy lại xung quanh. Đoạn box đã bám đúng thì **để nguyên**, không cần sửa từng frame.
3. **Lượt tìm thiếu (bắt buộc):** tua lại cả clip chỉ để tìm **vật chưa có box**. Máy bỏ sót khoảng 20% vật thể ở `P01` (98 / 469 box GT), và QC **không** báo được chỗ thiếu. Vẽ track mới như mục 4.4.

**Save**, kết thúc phiên trên giao diện.

**5.5. Kéo kết quả về**

```powershell
trackassist --config configs/luyen_tap.yaml cvat pull --clip P01 --condition pilot --person TV1
```
→ `exports_luyen_tap/P01_pilot_TV1.zip`

---

## 6. Chấm điểm và báo cáo

> **Trên giao diện web:** bấm **Kết thúc phiên** là tool tự kéo bản đã sửa về và chấm; kết quả hiện ở tab **Kết quả**. Sửa thêm trên CVAT sau đó thì tab Kết quả báo "Có thay đổi mới": bấm **Cập nhật** (hoặc bật **Tự cập nhật từ CVAT**). Các lệnh dưới đây là cách làm tương đương ở terminal.

```powershell
trackassist --config configs/luyen_tap.yaml eval      # chấm mọi file trong exports_luyen_tap/ → results/luyen_tap/sessions.csv
trackassist --config configs/luyen_tap.yaml report    # → results/luyen_tap/report/results.md, results.html
```

`eval` in ra mỗi phiên một dòng, ví dụ:
```
P01_baseline_TV1.zip: MOTA … · IDF1 … · IDSW … · thao tác …
P01_pilot_TV1.zip:    MOTA … · IDF1 … · IDSW … · thao tác …
```

`report` in ra 5 kiểm tra đạt/chưa đạt và mở được `results/luyen_tap/report/results.html`.

---

## 7. Đọc và kiểm tra kết quả

### 7.1. Các cột cần xem trong `results/luyen_tap/sessions.csv`

| Cột | Ý nghĩa | Mong đợi |
|---|---|---|
| `mota` | Độ chính xác tổng (trừ FP, miss, IDSW) so với GT | Càng gần 1 càng tốt |
| `idf1` | Giữ đúng ID suốt clip | Càng gần 1 càng tốt |
| `num_switches` | Số lần đổi ID sai | Càng ít càng tốt |
| `num_false_positives` / `num_misses` | Box thừa / vật bị sót | Pilot không được sót nhiều hơn baseline |
| `edits_total` | Số thao tác người đã làm | Pilot ít hơn baseline nhiều |

Thời gian mỗi phiên lấy từ `logs/timesheet_luyen_tap.csv`.

### 7.2. Đối chiếu với tiêu chí của dự án (`configs/default.yaml` → `targets`)

| Tiêu chí | Cách tính | Ngưỡng đạt |
|---|---|---|
| Thời gian | (pilot − baseline) / baseline | giảm ≥ 30% |
| Số thao tác | (pilot − baseline) / baseline | giảm ≥ 50% |
| IDSW | pilot − baseline | ≤ 0 |
| MOTA | pilot − baseline | ≥ −0,02 |
| IDF1 | pilot − baseline | ≥ −0,02 |

**Đạt yêu cầu = nhanh hơn VÀ chất lượng nhãn cuối không kém gán tay.** Điểm của bản nháp (0,648) không quyết định; điểm của **file người đã sửa** mới quyết định.

### 7.3. Mốc tham chiếu để tự kiểm

| Trường hợp | MOTA | IDF1 | Thao tác |
|---|---|---|---|
| Nộp bản nháp không sửa gì | 0,648 | 0,818 | 0 |
| Nhãn khớp hoàn toàn GT | 1,000 | 1,000 | — |

- Pilot ra **≈ 0,65** → gần như chưa sửa gì, nhất là chưa thêm vật bị sót (xem lại lượt 3).
- Pilot thấp hơn baseline quá 0,02 → xem `num_misses` / `num_false_positives` của hai phiên để biết thiếu hay thừa.

### 7.4. Xem bằng mắt chỗ còn sai (sau khi đã xong cả 2 phiên)

```powershell
trackassist --config configs/luyen_tap.yaml viz P01 --stage exports_luyen_tap/P01_pilot_TV1.zip   # nhãn của mình
trackassist --config configs/luyen_tap.yaml viz P01 --stage gt --allow-gt                          # đáp án
```
Mở hai video `runs/P01/viz_*.mp4` cạnh nhau: màu theo ID, nét dày là keyframe. Vật có trong GT mà không có trong bản của mình = bị sót.

---

## 8. Làm lại từ đầu

- Xoá task `N1-02A_P01_*` trên CVAT.
- Xoá `exports_luyen_tap/`, `results/luyen_tap/sessions.csv`, `logs/timesheet_luyen_tap.csv`.
- Không cần chạy lại bước 2 (bản nháp vẫn dùng được).

---

## 9. Lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| `cvat push` báo không kết nối được | Docker Desktop chưa chạy hoặc CVAT chưa `docker compose up -d`; kiểm tra <http://localhost:8080> |
| Kết quả xuất hiện trong `exports/` hoặc `results/` thật | Quên `--config configs/luyen_tap.yaml`. Xoá file `P01_*` ở đó rồi chạy lại đúng lệnh |
| `DefaultCPUAllocator: not enough memory` khi `track` | Tắt CVAT/Docker và app nặng rồi chạy lại |
| Track kéo dài tới hết clip dù vật đã đi khỏi | Chưa bật **Outside** ở frame vật biến mất |
| Sửa thêm trên CVAT nhưng điểm không đổi | Chưa kéo bản mới về: bấm **Cập nhật** ở tab Kết quả (bản cũ được giữ ở `exports_luyen_tap/_history/`) |
| `eval` báo tên file sai | Tên export phải là `P01_<baseline|pilot>_<người>.zip`; dùng `cvat pull` để tool tự đặt tên |
| Giao diện không thấy phiên của mình | Chưa chọn "Bạn là", hoặc tên người không có trong `clips/phan_cong_luyen_tap.csv` |
