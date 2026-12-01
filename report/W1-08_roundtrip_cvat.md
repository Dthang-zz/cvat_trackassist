# W1-08 — Thử round-trip CVAT

**Ngày chạy:** 02/12/2026 · **CVAT server:** 2.82.1 (local, Docker) · **cvat-sdk:** 2.82.0
**Kết luận:** CVAT giữ nguyên toàn bộ keyframe, cờ `outside`/`occluded`, nhãn và ranh giới track khi import `CVAT 1.1` rồi export `CVAT for video 1.1`. Không cần sửa `io/cvat_xml.py`.

## Cách chạy lại

```bash
python scripts/roundtrip_fixture.py      # 50 frame trống 1280x720 -> runs/RT00/images/
trackassist cvat roundtrip --clip RT00 --person TV3  --xml tests/fixtures/roundtrip_2tracks.xml
trackassist cvat roundtrip --clip RT00 --person TV3b --xml runs/demo/pre.xml   # chạy `trackassist demo` trước
```

Mỗi lệnh tạo task `N1-02A_RT00_roundtrip_<person>` trên CVAT, import XML, export lại về `runs/RT00/roundtrip_<person>.zip` rồi so sánh.

## Kết quả

| Lần thử | Đầu vào | Track | Keyframe | Keyframe `outside` | So sánh `count_pilot` |
|---|---|---|---|---|---|
| TV3 | 2 track viết tay (`tests/fixtures/roundtrip_2tracks.xml`) | 2 → 2 | 10 → 10 | 3 → 3 | `total = 0`, `kf_removed = 0` |
| TV3b | bản nháp tổng hợp `runs/demo/pre.xml` | 11 → 11 | 118 → 118 | 7 → 7 | `total = 0`, `kf_removed = 0` |

Đối chiếu trực tiếp từng keyframe (frame, cờ, toạ độ làm tròn 0,1 px) của cả hai lần: **giống hệt**.

Kiểm riêng các ca dễ hỏng trên bản viết tay (đọc từ file export):

- `car`: hiện ở frame 0–39, biến mất từ frame 40 đúng chỗ box `outside`. CVAT **không** kéo dài track tới hết clip.
- `car`: cờ `occluded` ở đúng frame 20–25.
- `pedestrian`: hở frame 24–31 (`outside`), xuất hiện lại ở frame 32 **trong cùng track**.
- File export có thêm 69 box nội suy (`keyframe="0"`). Đây là cách CVAT for video ghi mọi frame; `count_pilot` chỉ so keyframe nên không ảnh hưởng.

## Lỗi phát hiện và đã sửa

Lần chạy đầu với bản nháp 11 track báo LỆCH (`id_merges = 2`, `id_splits = 2`, `kf_removed = 17`) dù dữ liệu giống hệt. Nguyên nhân nằm ở `eval/edits.py::link_tracks`: hàm liên kết mọi cặp track có IoU ≥ 0,5 trong ≥ 3 frame, nên hai track nháp đi sát/cắt nhau bị liên kết chéo. Lỗi này sẽ đếm khống thao tác pilot.

Cách sửa: ghép box một-một theo từng frame (Hungarian, cực đại IoU), rồi mới đếm số frame theo cặp track. Đã thêm test `test_count_pilot_crossing_tracks_identity_is_zero` (hai xe cắt nhau, bản sao đánh số lại ID phải cho `total = 0`). Sau khi sửa, cả hai lần round-trip đều `total = 0`.

`eval/effort.py` (công sửa ước lượng khi dò tham số) cũng dùng `link_tracks`, nên con số ước lượng của `demo` có thể khác trước một chút.

## Còn lại

- Chưa thử với ảnh BDD100K thật (chờ W1-03). Định dạng không phụ thuộc nội dung ảnh, nhưng nên chạy lại một lần trên clip T01 khi có dữ liệu.
- Các task `N1-02A_RT00_roundtrip_*` vẫn còn trên CVAT local; xoá tay nếu muốn.
