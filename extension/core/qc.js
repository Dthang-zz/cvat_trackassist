// Chỗ nghi ngờ cần người xem, theo trackassist/qc/rules.py.
// Luật 2, 4, 5, 6, 8 cần ghi chú lúc máy tạo nháp (track.meta, score): annotation đọc từ CVAT không có
// thì các luật đó tự bỏ qua.
import { bh, bw, denseBoxes, iou, segments } from "./schema.js";

export const QC_DEFAULTS = {
  jump_ratio: 0.5, size_ratio: 1.8, overlap_iou: 0.7, overlap_min_frames: 3,
  label_purity_min: 0.8, score_min: 0.4, short_len: 8, border_margin: 20, fill_report_min: 2,
};
// Python làm tròn ,5 về số chẵn.
const roundEven = (x) => { const r = Math.round(x); return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 ? r - 1 : r; };
const ORDER = { cao: 0, vua: 1, thap: 2 };

export function checkClip(clip, cfg = {}) {
  const c = { ...QC_DEFAULTS, ...cfg };
  const n = clip.frames;
  const issues = [];
  const dense = new Map(clip.tracks.map((t) => [t.id, denseBoxes(t, n)]));
  const add = (t, a, b, rule, severity, message) =>
    issues.push({ clip_id: clip.clip_id, track_id: t.id, label: t.label, frame_start: a, frame_end: b, rule, severity, message });
  const nearBorder = (b) => b.x1 <= c.border_margin || b.y1 <= c.border_margin || b.x2 >= clip.width - c.border_margin || b.y2 >= clip.height - c.border_margin;

  for (const t of clip.tracks) {
    const d = dense.get(t.id);
    const meta = t.meta || {};
    if (!d.size) continue;
    const frames = [...d.keys()].sort((a, b) => a - b);
    const first = frames[0], last = frames[frames.length - 1];
    for (let i = 1; i < frames.length; i++) {
      const f0 = frames[i - 1], f1 = frames[i];
      if (f1 !== f0 + 1) continue;
      const a = d.get(f0), b = d.get(f1);
      const scale = Math.max(Math.sqrt(bw(a) * bh(a)), 1);
      const move = Math.hypot((a.x1 + a.x2 - b.x1 - b.x2) / 2, (a.y1 + a.y2 - b.y1 - b.y2) / 2) / scale;
      const s0 = Math.max(bw(a) * bh(a), 1), s1 = Math.max(bw(b) * bh(b), 1);
      const ratio = Math.max(s0, s1) / Math.min(s0, s1);
      if (move > c.jump_ratio || ratio > c.size_ratio) add(t, f0, f1, "box_nhay", "cao", `box dời ${move.toFixed(2)}× cỡ box, diện tích đổi ${ratio.toFixed(1)}×: kiểm đổi ID hoặc box lệch`);
    }
    for (const [a, b] of meta.stitched || []) add(t, a, b, "noi_id", "cao", `máy nối ID qua ${b - a - 1} frame vắng: xác nhận cùng vật`);
    const segs = segments(frames);
    for (let i = 1; i < segs.length; i++) {
      const e0 = segs[i - 1][1], s1 = segs[i][0];
      add(t, e0 + 1, s1 - 1, "khuat_dai", "vua", `track vắng ${s1 - e0 - 1} frame rồi xuất hiện lại: kiểm cờ outside và ID`);
    }
    for (const [a, b] of meta.filled_gaps || []) if (b - a + 1 >= c.fill_report_min) add(t, a, b, "lap_khoang", "thap", "máy nội suy qua chỗ detector bỏ sót: kiểm box và cờ occluded");
    if (meta.label_purity != null && meta.label_purity < c.label_purity_min) {
      const votes = Object.entries(meta.label_votes || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ");
      add(t, first, last, "doi_lop", "vua", `lớp không chắc (${roundEven(meta.label_purity * 100)}%; phiếu: ${votes})`);
    }
    if (t.score != null && t.score < c.score_min) add(t, first, last, "diem_thap", "vua", `độ tin cậy trung bình ${t.score.toFixed(2)}: có thể là track giả`);
    if (frames.length < c.short_len) add(t, first, last, "track_ngan", "thap", `track chỉ có ${frames.length} frame`);
    if (first > 0 && !nearBorder(d.get(first))) add(t, first, first, "bat_dau_giua_anh", "thap", "track bắt đầu giữa ảnh: kiểm có phải mảnh của track khác");
    if (last < n - 1 && !nearBorder(d.get(last))) add(t, last, last, "ket_thuc_giua_anh", "thap", "track dừng giữa ảnh: kiểm bị che hay bị mất");
    if (meta.rider_rule != null) add(t, first, last, "rider", "thap", `đổi pedestrian → rider (${meta.rider_rule}): xác nhận`);
  }

  const ids = [...dense.keys()].sort((a, b) => a - b);
  const byId = new Map(clip.tracks.map((t) => [t.id, t]));
  ids.forEach((a, i) => {
    for (const b of ids.slice(i + 1)) {
      const da = dense.get(a), db = dense.get(b);
      const hits = [...da.keys()].filter((f) => db.has(f) && iou(da.get(f), db.get(f)) > c.overlap_iou).sort((x, y) => x - y);
      if (hits.length >= c.overlap_min_frames) add(byId.get(a), hits[0], hits[hits.length - 1], "chong_track", "cao", `track ${a} và ${b} chồng nhau (IoU > ${c.overlap_iou}) ở ${hits.length} frame: nghi trùng track`);
    }
  });
  return issues.sort((x, y) => ORDER[x.severity] - ORDER[y.severity] || x.frame_start - y.frame_start || x.track_id - y.track_id);
}
