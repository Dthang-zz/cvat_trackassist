# trackassist (N1-02A)

Máy tạo track nháp bằng YOLO + ByteTrack, thưa hoá thành keyframe rồi đẩy lên CVAT. Người chỉ sửa chỗ sai. Hiệu quả được đo bằng thí nghiệm baseline (gán tay) → pilot (sửa nháp) trên 6 clip BDD100K MOT 2020 (nhóm 3 người, mỗi cặp người gán tay → người sửa nháp gặp đúng một lần).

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

## Kiểm khói trên ảnh thật khi chưa có BDD100K

Clip `S01` lấy 25 frame (5 fps) của MOT17-09 từ bộ ảnh Lab Day05, kèm GT MOT17. Chỉ để kiểm code chạy trên ảnh thật, **không** dùng để chọn tham số hay báo cáo. Kết quả lần chạy 02/12 ở `report/W2_smoke_S01.md`.

```bash
pip install -r requirements-track.txt
python scripts/smoke_mot17.py --images <repo Day05>/.lab-local/mot17-09
trackassist track S01 && trackassist refine S01 && trackassist qc S01
trackassist eval --machine --clip S01      # results/machine.csv
trackassist viz S01 --stage pre            # runs/S01/viz_pre.mp4
```

## Phạm vi dữ liệu thí nghiệm

Bộ dữ liệu chính là BDD100K MOT 2020 (`val`). Vai trò và danh sách clip đã chọn, cùng thứ tự bắt đầu thí nghiệm, được ghi tại [report/experiment_data_scope.md](report/experiment_data_scope.md). Ảnh và ground truth phải được cung cấp qua `DATA_ROOT`, không lưu trong Git.

Hiện ba task hiệu chuẩn C00 chưa có export/timesheet đồng bộ vào repo; người dùng cho biết các phiên nằm trên CVAT của lead. Xem [trạng thái C00](report/C00_calibration_status.md) và [sẵn sàng pilot](report/pilot_readiness.md). Chưa có kết quả người gán hoặc phần trăm tiết kiệm thời gian. `trackassist doctor` báo thiếu C00; `cvat push` in cảnh báo nhưng cho phép chạy pilot local theo yêu cầu. Kết quả sẽ là sơ bộ đến khi đối chiếu guideline với C00.

Task baseline/pilot local C01–C06 cùng machine-vs-GT trước sửa: [report/local_experiment_status.md](report/local_experiment_status.md). Giao diện bấm giờ: <http://127.0.0.1:8765/>.

### Pilot end-to-end với GT công khai

Workspace hiện có thêm pilot SVMOT held-out test, 50 frame từ `seq_23_morning`, kèm ground truth cục bộ. Chạy lại quy trình idempotent (fetch sample nếu thiếu, track/refine/QC/eval, chuẩn bị baseline/pilot trên CVAT, sinh báo cáo):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start_svmot_pilot.ps1
```

Mở [protocol thí nghiệm SVMOT](report/svmot_experiment_protocol.md), [báo cáo số liệu](results/svmot_S01/report.md) và [biểu đồ](results/svmot_S01/stage_comparison.png). Hai task CVAT được phân công trong `clips/phan_cong.csv`; baseline cần làm trước pilot. Kết quả hiện tại mới là số liệu pipeline trên GT, chưa có thời gian gán nhãn của người dùng.

## Cài đầy đủ

```bash
pip install -r requirements.txt -r requirements-track.txt   # thêm ultralytics, opencv
pip install -e .                                            # có lệnh `trackassist`
cp .env.example .env                                        # điền DATA_ROOT và tài khoản CVAT local
```

CVAT có thể đăng nhập bằng PAT qua `CVAT_TOKEN` trong `.env` (ưu tiên), hoặc `CVAT_USER` + `CVAT_PASSWORD`. Không ghi PAT vào `.env.example` hay commit Git.

`DATA_ROOT` trỏ tới thư mục BDD100K trên ổ chung của nhóm, trong đó có `images/track/val/` và `labels/box_track_20/val/`. Ảnh và nhãn **không** lên git.

## Giao diện web

```bash
trackassist ui            # mở http://127.0.0.1:8765 (chỉ máy mình truy cập được)
```

- **Clip:** mỗi clip một dòng, mỗi điều kiện một cột. Bấm **Chưa làm** để mở Bấm giờ với phiên đó, bấm số phút để xem kết quả. **Xem** mở timeline, video, `review.csv` và job CVAT. Clip đã chạy đủ rút thành một câu "Xong 4 bước"; bấm vào đó để mở lại dải 4 đoạn Chuẩn bị → Track → Dọn dẹp → QC: xanh là đã chạy, sọc vàng là *cũ* (bước trước vừa chạy lại), viền đứt là chưa chạy. Bấm một đoạn để chạy bước đó, **Chạy tiếp** để chạy các bước còn lại, **CVAT** để đẩy task hoặc kéo export về. **+ Tạo phiên** thêm một phiên (clip + điều kiện) vào bảng phân công; điều kiện theo thiết kế thí nghiệm: `C00` hiệu chuẩn, `C01`–`C06` gán tay + sửa nháp, `K..` đối chứng, clip khác (P, T, S, U) gán tay + sửa nháp. Việc đang chạy hiện một dòng ở cuối trang; bấm **Mở log** để xem log, khi lỗi thì log tự mở. Nút gọi đúng lệnh `trackassist` như ở terminal, nên chạy kiểu nào cũng ra cùng file.
- **Thêm dữ liệu:** tải lên video (.mp4, .mov, .avi, .mkv, .webm), file .zip ảnh, hoặc nhiều ảnh .jpg/.png (chọn nhiều ảnh, bấm **Chọn cả thư mục ảnh**, hoặc kéo thả thư mục; ví dụ một chuỗi BDD100K `images/track/val/<chuỗi>/`). Ảnh được xếp theo tên file, lấy tối đa 600 ảnh. Tool tách ảnh thành clip U01, U02… (video: mặc định 10 giây × 5 ảnh/giây), tự chạy Track → Dọn dẹp → QC rồi đẩy task có sẵn bản nháp lên CVAT (`N1-02A_U01_nhap`) và mở job trong tab mới. Dữ liệu này không có GT: tạo được phiên gán tay / sửa nháp để đo thời gian và thao tác, nhưng không có MOTA và không vào báo cáo. File gốc lưu ở `data/uploads/`. **Xoá** một clip U.. thì xoá luôn file tải lên, bản kéo về, các dòng timesheet/kết quả/phân công của nó, và (nếu đồng ý) task trên CVAT, vì mã U.. sẽ được dùng lại.
- **Bấm giờ:** bấm một phiên đã tạo, hoặc chọn clip và điều kiện từ danh sách (phiên chưa có sẽ được thêm vào bảng phân công khi bắt đầu). Ngay dưới là link mở job CVAT của phiên, hoặc nút **Đẩy task lên CVAT** nếu chưa đẩy. Tick hai ô kiểm rồi bấm **Bắt đầu bấm giờ** khi job CVAT đã tải xong ảnh. Có Nghỉ / Làm tiếp. **Kết thúc phiên** → chọn Xong hoặc Chưa xong, ghi chú → ghi một dòng vào `logs/timesheet.csv`. Mốc giờ do máy chủ ghi trong `logs/.timer.json`, nên đóng trang hay tắt máy chủ không mất giờ. Cảnh báo khi còn 5 phút và khi đủ 60 phút.
- **Nhập phiên từ extension:** phiên đo bằng đồng hồ của [extension](extension/README.md) thì ở trang Lịch sử của extension bấm Xuất timesheet N1-02A, rồi bấm nút này ở tab Bấm giờ và chọn file CSV (hoặc chạy `trackassist nhap-phien <file.csv>`). Phiên đã có trong timesheet được bỏ qua.
- Mỗi phiên chỉ dùng **một** đồng hồ, trên web hoặc ở extension.
- **Kết quả:** mỗi phiên một dòng: thời gian (timesheet), số thao tác, tỷ lệ keyframe nháp được giữ nguyên, và nếu clip có GT thì MOTA/IDF1/IDSW/thừa/sót kèm so với bản nháp và với phiên gán tay cùng clip. Có cột **IoU TB** (IoU trung bình của các box đã khớp GT) và khung 5 tiêu chí Đạt/Chưa đạt của báo cáo. Tiêu chí và `trackassist report` chỉ tính clip đo/luyện tập, bỏ qua clip tune/khói/tự thêm (T, S, U). Clip không có GT chỉ đo công sửa; task Bản nháp lưu riêng ở `results/nhap_sessions.csv`. Điểm so với GT bị ẩn khi phiên còn đang bấm giờ hoặc chưa ghi timesheet; ở clip C/K, điểm bị ẩn tới khi mọi phiên trên clip đã xong.
- **Đồng bộ CVAT:** bấm **Kết thúc phiên** là tool tự kéo bản đã sửa về và chấm. Giao diện hỏi CVAT mỗi 30 giây; phiên vừa được lưu trên CVAT hiện "Có thay đổi mới" và nút **Cập nhật** (kéo về + chấm lại). Bật **Tự cập nhật từ CVAT** để tool tự làm việc này khi job đã đứng yên 1 phút (không động tới phiên đang bấm giờ). Kéo về nhiều lần được: bản trước lưu ở `_history/`.

## Extension trình duyệt (chạy độc lập)

Thư mục [`extension/`](extension/) là extension Chrome/Edge chạy **không cần `trackassist ui`**: model gợi ý box và track ngay trên canvas, ôm sát box, sửa nhanh chỗ QC, bấm giờ, tìm chỗ cần xem lại, đếm thao tác, lịch sử phiên và chấm với GT, trên mọi job CVAT gán bằng track. Nối với báo cáo của nhóm bằng file CSV. Clone repo về thì chạy `python scripts/dong_goi_extension.py` một lần để có model. Cách cài và cách dùng xem [`extension/README.md`](extension/README.md).

## Lệnh

| Lệnh | Việc | Chủ |
|---|---|---|
| `trackassist doctor [--clip C00 T01 ...]` | Kiểm tra DATA_ROOT, ảnh + nhãn theo clip, artefact tune/đánh giá, final config, guideline, CVAT và trạng thái C00 | — |
| `trackassist stats` | Thống kê 200 video val; liệt kê cửa sổ 50 frame có 8–20 track và có che/ra-vào khung (`results/stats_val.csv`, `results/candidate_windows.csv`) | TV1 |
| `trackassist prepare [--clip C01 ...]` | Cắt clip theo `clips/clips.csv`, chép ảnh, đổi GT sang `gt.json` + MOT `gt/gt.txt`, lưu vùng bỏ qua | TV1 |
| `trackassist track C01 ...` | YOLO + tracker → `runs/C01/raw.json` | TV2 |
| `trackassist refine C01 ...` | Lọc, bầu lớp, nối ID, luật rider, lấp khoảng, thưa hoá → `pre.json`, `pre.xml`, `stages/` | TV2 |
| `trackassist qc C01 ...` | `review.csv` + `timeline.html` cho người sửa | TV3 |
| `trackassist import video.mp4 [--start 0 --duration 10 --fps 5]` | Thêm video hoặc .zip ảnh của mình thành clip U01, U02… (không có GT, chỉ để thử tool và demo). Đẩy lên CVAT bằng `cvat push --condition nhap`; CLI chặn `nhap` với clip C/K | — |
| `trackassist viz T01 --stage raw` | Vẽ track lên ảnh thành `runs/T01/viz_raw.mp4` (màu theo ID, nét dày = keyframe). `--stage` nhận `gt`/`raw`/`cleaned`/`pre` hoặc file export `.zip`. Clip C/K/C00 bị chặn xem GT nếu thiếu `--allow-gt` | TV3 |
| `trackassist cvat push --clip C01 --condition pilot` | Tạo task `N1-02A_C01_pilot`, tải ảnh, import `pre.xml` (baseline: task trống) | TV3 |
| `trackassist cvat pull --clip C01 --condition pilot` | Xuất CVAT for video 1.1 → `exports/C01_pilot.zip` (bản cũ chuyển vào `exports/_history/`) | TV3 |
| `trackassist cvat roundtrip --clip T01` | W1-08: đẩy XML lên rồi kéo về ngay, báo keyframe/cờ có khớp không | TV3 |
| `trackassist eval [--export ...]` | MOTA, IDF1, IDSW so với GT + đếm thao tác → `results/sessions.csv` | TV1 |
| `trackassist eval --machine [--clip ...]` | Đo raw / sau dọn dẹp / sau thưa hoá so với GT, không cần người → `results/machine.csv` | TV1 |
| `trackassist sweep --clip T01 T02` | Dò tham số theo `configs/sweep.yaml`, chọn theo công sửa ước lượng → `results/sweep_best.yaml` | TV2 |
| `trackassist report` | Bảng + biểu đồ baseline vs pilot, hiệu ứng quen tay, đối chiếu mục tiêu → `report/results.md`, `.html` | TV1 |
| `trackassist ui [--port 8765]` | Giao diện web: bảng clip chạy từng bước, bấm giờ phiên ghi thẳng vào timesheet | — |
| `trackassist demo` | Toàn luồng trên dữ liệu tổng hợp | — |

Mọi lệnh nhận `--config configs/final.yaml` để ghi đè `configs/default.yaml`. Mỗi lần `track`/`refine` ghi `run_*.json` (config, commit git, thời gian chạy).

## Luồng một clip pilot

Luồng dưới đây có thể chạy local theo yêu cầu hiện tại. Nếu C00 chưa đồng bộ từ CVAT của lead, CLI in cảnh báo; ghi nhận lượt chạy là sơ bộ và không chốt guideline cuối cho đến khi C00 được đối chiếu.

```bash
trackassist prepare --clip C01
trackassist --config configs/final.yaml track C01
trackassist --config configs/final.yaml refine C01
trackassist qc C01
trackassist cvat push --clip C01 --condition pilot
# sửa trên CVAT, bấm giờ, ghi logs/timesheet.csv
trackassist cvat pull --clip C01 --condition pilot
trackassist eval --export exports/C01_pilot.zip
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
  qc/               rules.py, timeline.py, viz.py
  eval/             mot_metrics.py, edits.py, effort.py, timesheet.py
  report/           build.py
  ui/               server.py (FastAPI), jobs.py, timer.py, status.py, static/ (trang web)
  synth.py          dữ liệu tổng hợp cho test và demo
configs/            default.yaml, bytetrack_5fps.yaml, final.yaml, sweep.yaml
clips/clips.csv     danh sách clip (không chứa ảnh)
clips/phan_cong.csv ai làm phiên nào (bảng Thiết kế thí nghiệm của kế hoạch)
guideline/          GUIDELINE_TRACK.md, ca_kho.md
logs/timesheet.csv
exports/            file xuất từ CVAT (nộp kèm, không có ảnh)
reference/day05/    code tham khảo Lab Day05 (chỉ đọc)
scripts/            roundtrip_fixture.py (W1-08), smoke_mot17.py (clip khói S01)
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
