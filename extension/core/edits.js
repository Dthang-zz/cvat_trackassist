// Đếm thao tác vẽ/sửa, theo trackassist/eval/edits.py.
// Gán từ đầu: số keyframe + số track. Sửa bản có sẵn: so bản cuối với bản lúc bắt đầu.
import { denseBoxes, iou } from "./schema.js";
import { assign } from "./hungarian.js";

const keyframes = (t) => new Map(t.boxes.filter((b) => b.keyframe).map((b) => [b.f, b]));
const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));

export function countBaseline(final) {
  const kf = final.tracks.reduce((s, t) => s + keyframes(t).size, 0);
  return { tracks_created: final.tracks.length, keyframes: kf, total: kf + final.tracks.length };
}

/** Các cặp [track a, track b, số frame trùng]. Mỗi frame ghép một-một theo IoU. */
export function linkTracks(a, b, matchIou = 0.5, minFrames = 3) {
  const n = Math.max(a.frames, b.frames);
  const da = new Map(a.tracks.map((t) => [t.id, denseBoxes(t, n)]));
  const db = new Map(b.tracks.map((t) => [t.id, denseBoxes(t, n)]));
  const byFrame = (d) => {
    const m = new Map();
    for (const [id, boxes] of d) for (const [f, x] of boxes) push(m, f, [id, x]);
    return m;
  };
  const fa = byFrame(da), fb = byFrame(db);
  const hits = new Map();
  for (const [f, left] of fa) {
    const right = fb.get(f);
    if (!right) continue;
    const m = left.map(([, x]) => right.map(([, y]) => iou(x, y)));
    for (const [r, c] of assign(m, true)) {
      if (m[r][c] < matchIou) continue;
      const key = `${left[r][0]}|${right[c][0]}`;
      const h = hits.get(key) || [left[r][0], right[c][0], 0];
      h[2]++;
      hits.set(key, h);
    }
  }
  return [...hits.values()].filter(([ia, ib, h]) => h >= Math.min(minFrames, Math.max(1, Math.floor(Math.min(da.get(ia).size, db.get(ib).size) / 2))));
}

export function countPilot(pre, final, sameIou = 0.98, matchIou = 0.5, minFrames = 3) {
  const links = linkTracks(pre, final, matchIou, minFrames);
  const preOf = new Map(), finalOf = new Map(), weight = new Map();
  for (const [p, q, h] of links) {
    push(preOf, q, p);
    push(finalOf, p, q);
    weight.set(`${p}|${q}`, h);
  }
  const preBy = new Map(pre.tracks.map((t) => [t.id, t]));
  const out = {
    kf_kept: 0, kf_added: 0, kf_changed: 0, kf_removed: 0,
    tracks_added: final.tracks.filter((t) => !preOf.has(t.id)).length,
    tracks_deleted: pre.tracks.filter((t) => !finalOf.has(t.id)).length,
    id_merges: [...preOf.values()].reduce((s, x) => s + x.length - 1, 0),
    id_splits: [...finalOf.values()].reduce((s, x) => s + x.length - 1, 0),
    label_changes: 0,
  };
  for (const q of final.tracks) {
    const fk = keyframes(q);
    const linked = (preOf.get(q.id) || []).map((p) => preBy.get(p));
    const ref = new Map();
    for (const p of linked) for (const [f, b] of keyframes(p)) push(ref, f, b);
    for (const [f, b] of fk) {
      const cands = ref.get(f) || [];
      if (cands.some((c) => c.outside === b.outside && c.occluded === b.occluded && (b.outside || iou(c, b) >= sameIou))) out.kf_kept++;
      else if (cands.length) out.kf_changed++;
      else out.kf_added++;
    }
    if (linked.length) {
      const lo = fk.size ? Math.min(...fk.keys()) : 0, hi = fk.size ? Math.max(...fk.keys()) : -1;
      for (const f of ref.keys()) if (lo <= f && f <= hi && !fk.has(f)) out.kf_removed++;
      const main = linked.reduce((a, b) => (weight.get(`${b.id}|${q.id}`) > weight.get(`${a.id}|${q.id}`) ? b : a));
      if (main.label !== q.label) out.label_changes++;
    }
  }
  out.total = out.kf_added + out.kf_changed + out.tracks_added + out.tracks_deleted + out.id_merges + out.id_splits;
  return out;
}

export const keyframeCount = (clip) => clip.tracks.reduce((s, t) => s + keyframes(t).size, 0);
