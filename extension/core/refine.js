// Dọn track thô của máy thành bản nháp: lọc, bầu lớp, nối ID, luật rider, lấp khoảng, thưa hoá keyframe.
// Chuyển từ trackassist/refine/*.py, trackassist/track/{run,classmap}.py.
import { bh, denseBoxes, iou, lerpBox, segments, sortedBoxes, trackFromDense } from "./schema.js";

/** configs/default.yaml + configs/final.yaml */
export const REFINE = {
  filter: { min_box_height: 15, min_len: 8, min_score: 0.15 },
  stitch: { max_gap: 10, min_iou: 0.3, max_center_dist: 0 },
  rider: { min_overlap: 0.5, min_fraction: 0.5 },
  fill_gaps: { max_gap: 3, mark_occluded: true },
  sparsify: { iou_thr: 0.7, max_span: 100 },
};

const on = (part) => part && part.enabled !== false;
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const topVote = (votes) => Object.entries(votes).reduce((a, b) => (b[1] > a[1] ? b : a));
const span = (dense) => {
  const k = [...dense.keys()];
  return [Math.min(...k), Math.max(...k)];
};

/** perFrame[f] = [{id, label, score, x1, y1, x2, y2}] → clip thô có box ở mọi frame. */
export function toRawClip(perFrame, { clip_id = "job", width, height }) {
  const n = perFrame.length, dense = new Map(), votes = new Map();
  perFrame.forEach((dets, f) => {
    for (const d of dets) {
      if (!dense.has(d.id)) dense.set(d.id, new Map()), votes.set(d.id, {});
      const c = (v, hi) => round(Math.min(Math.max(v, 0), hi), 2);
      dense.get(d.id).set(f, { f, x1: c(d.x1, width), y1: c(d.y1, height), x2: c(d.x2, width), y2: c(d.y2, height), occluded: false, score: round(d.score, 4) });
      const v = votes.get(d.id);
      v[d.label] = (v[d.label] || 0) + d.score;
    }
  });
  const tracks = [...dense.keys()].sort((a, b) => a - b).map((id) => {
    const boxes = [...dense.get(id).values()], v = votes.get(id);
    const label_votes = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x, 3)]));
    return trackFromDense(id, topVote(v)[0], dense.get(id), n, boxes.reduce((s, b) => s + b.score, 0) / boxes.length, { raw_ids: [id], label_votes });
  });
  return { clip_id, width, height, frames: n, tracks };
}

function filterClip(clip, o) {
  const tracks = [];
  for (const t of clip.tracks) {
    const dense = new Map([...denseBoxes(t, clip.frames)].filter(([, b]) => bh(b) >= o.min_box_height));
    const scores = [...dense.values()].map((b) => b.score).filter((s) => s != null);
    const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : t.score || 0;
    if (dense.size >= o.min_len && mean >= o.min_score) tracks.push(trackFromDense(t.id, t.label, dense, clip.frames, mean, t.meta));
  }
  return { ...clip, tracks };
}

function voteLabels(clip) {
  for (const t of clip.tracks) {
    const votes = t.meta.label_votes;
    if (!votes || !Object.keys(votes).length) continue;
    const total = Object.values(votes).reduce((a, b) => a + b, 0);
    const [label, best] = topVote(votes);
    t.label = label;
    t.meta.label_purity = total ? round(best / total, 3) : 1;
  }
}

// Lớp được phép nối với nhau (detector hay nhầm trong nhóm).
const GROUPS = [["pedestrian", "rider"], ["car", "truck", "bus"], ["motorcycle", "bicycle"]];
const compatible = (a, b) => a === b || GROUPS.some((g) => g.includes(a) && g.includes(b));

function predict(dense, target, history = 4) {
  const frames = [...dense.keys()].sort((a, b) => a - b).slice(-history);
  const lastF = frames[frames.length - 1], last = dense.get(lastF);
  if (frames.length < 2) return last;
  const first = dense.get(frames[0]), steps = lastF - frames[0], dt = target - lastF;
  const p = {};
  for (const k of ["x1", "y1", "x2", "y2"]) p[k] = last[k] + ((last[k] - first[k]) / steps) * dt;
  return p.x2 - p.x1 < 1 || p.y2 - p.y1 < 1 ? last : p;
}

function centerDist(a, b) {
  const scale = Math.max(Math.sqrt((a.x2 - a.x1) * (a.y2 - a.y1)), 1);
  return Math.hypot((a.x1 + a.x2 - b.x1 - b.x2) / 2, (a.y1 + a.y2 - b.y1 - b.y2) / 2) / scale;
}

function stitch(clip, o) {
  const byId = new Map(clip.tracks.map((t) => [t.id, t]));
  const dense = new Map(clip.tracks.map((t) => [t.id, denseBoxes(t, clip.frames)]));
  const spans = new Map([...dense].filter(([, d]) => d.size).map(([id, d]) => [id, span(d)]));
  const cands = [];
  for (const [a, [, ae]] of spans) {
    for (const [b, [bs]] of spans) {
      if (a === b || bs - ae <= 0 || bs - ae > o.max_gap || !compatible(byId.get(a).label, byId.get(b).label)) continue;
      const p = predict(dense.get(a), bs), first = dense.get(b).get(bs);
      const ov = iou(p, first), dist = centerDist(p, first);
      if (ov >= o.min_iou || dist <= o.max_center_dist) cands.push([ov - 0.5 * dist - 0.01 * (bs - ae), a, b]);
    }
  }
  cands.sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2]);
  const next = new Map(), prev = new Map();
  for (const [, a, b] of cands) if (!next.has(a) && !prev.has(b)) next.set(a, b), prev.set(b, a);

  const tracks = [];
  for (const id of [...dense.keys()].sort((a, b) => a - b)) {
    if (prev.has(id)) continue;
    const chain = [id];
    while (next.has(chain[chain.length - 1])) chain.push(next.get(chain[chain.length - 1]));
    const merged = new Map(), votes = {}, raw_ids = [], joins = [];
    let sum = 0, count = 0;
    chain.forEach((cid, i) => {
      const t = byId.get(cid), d = dense.get(cid);
      for (const [f, b] of d) merged.set(f, b);
      for (const [k, v] of Object.entries(t.meta.label_votes || { [t.label]: 1 })) votes[k] = (votes[k] || 0) + v;
      raw_ids.push(...(t.meta.raw_ids || [cid]));
      if (t.score != null) (sum += t.score * d.size), (count += d.size);
      if (i) joins.push([spans.get(chain[i - 1])[1], spans.get(cid)[0]]);
    });
    const head = byId.get(id);
    const meta = { ...head.meta, raw_ids, label_votes: Object.fromEntries(Object.entries(votes).map(([k, v]) => [k, round(v, 3)])) };
    if (joins.length) meta.stitched = joins;
    tracks.push(trackFromDense(id, topVote(votes)[0], merged, clip.frames, count ? sum / count : head.score, meta));
  }
  return { ...clip, tracks };
}

/** Phần box người nằm trong box xe (kéo xe cao lên một lần, vì người ngồi cao hơn xe). */
function overlap(p, v) {
  const top = v.y1 - (v.y2 - v.y1);
  const iw = Math.min(p.x2, v.x2) - Math.max(p.x1, v.x1), ih = Math.min(p.y2, v.y2) - Math.max(p.y1, top);
  const area = (p.x2 - p.x1) * (p.y2 - p.y1);
  return iw > 0 && ih > 0 && area > 0 ? (iw * ih) / area : 0;
}

function assignRiders(clip, o) {
  const two = new Map();
  for (const t of clip.tracks) {
    if (t.label !== "bicycle" && t.label !== "motorcycle") continue;
    for (const [f, b] of denseBoxes(t, clip.frames)) two.set(f, [...(two.get(f) || []), b]);
  }
  for (const t of clip.tracks) {
    if (t.label !== "pedestrian") continue;
    const dense = denseBoxes(t, clip.frames);
    let hits = 0;
    for (const [f, b] of dense) if ((two.get(f) || []).some((v) => overlap(b, v) >= o.min_overlap)) hits++;
    if (dense.size && hits / dense.size >= o.min_fraction) {
      t.label = "rider";
      t.meta.rider_rule = `${hits}/${dense.size} frame chồng xe hai bánh`;
    }
  }
}

function fillGaps(t, n, o) {
  const dense = denseBoxes(t, n), segs = segments(dense.keys()), filled = [];
  for (let i = 1; i < segs.length; i++) {
    const e0 = segs[i - 1][1], s1 = segs[i][0], gap = s1 - e0 - 1;
    if (gap > o.max_gap) continue;
    for (let f = e0 + 1; f < s1; f++) dense.set(f, { ...lerpBox(dense.get(e0), dense.get(s1), f), occluded: o.mark_occluded });
    filled.push([e0 + 1, s1 - 1]);
  }
  const meta = filled.length ? { ...t.meta, filled_gaps: [...(t.meta.filled_gaps || []), ...filled] } : t.meta;
  return trackFromDense(t.id, t.label, dense, n, t.score, meta);
}

/** Ít keyframe nhất trên s..e mà box nội suy vẫn đạt IoU ngưỡng ở mọi frame giữa. */
function keyframes(dense, s, e, thr, maxSpan) {
  const best = new Map([[s, 1]]), prev = new Map();
  for (let j = s + 1; j <= e; j++) {
    let top = Infinity;
    for (let i = Math.max(s, j - maxSpan); i < j; i++) {
      if (best.get(i) + 1 >= top) continue;
      let ok = true;
      for (let f = i + 1; f < j && ok; f++) ok = iou(lerpBox(dense.get(i), dense.get(j), f), dense.get(f)) >= thr;
      if (ok) (top = best.get(i) + 1), prev.set(j, i);
    }
    best.set(j, top);
  }
  const out = [e];
  while (out[0] !== s) out.unshift(prev.get(out[0]));
  return out;
}

export function sparsifyTrack(t, n, { iou_thr, max_span } = REFINE.sparsify) {
  const dense = denseBoxes(t, n), boxes = [];
  for (const [s, e] of segments(dense.keys())) {
    const forced = [s]; // CVAT lấy cờ occluded theo keyframe bên trái, nên chỗ đổi cờ phải là keyframe
    for (let f = s + 1; f <= e; f++) if (!!dense.get(f).occluded !== !!dense.get(f - 1).occluded) forced.push(f);
    if (forced[forced.length - 1] !== e) forced.push(e);
    const keys = [s];
    for (let i = 1; i < forced.length; i++) keys.push(...keyframes(dense, forced[i - 1], forced[i], iou_thr, max_span).slice(1));
    for (const f of keys) boxes.push({ ...dense.get(f), f, keyframe: true, outside: false });
    if (e + 1 < n) boxes.push({ ...dense.get(e), f: e + 1, keyframe: true, outside: true, score: null });
  }
  return { ...t, boxes, meta: { ...t.meta } };
}

export function refine(raw, cfg = REFINE) {
  let clip = structuredClone(raw);
  if (on(cfg.filter)) clip = filterClip(clip, cfg.filter);
  voteLabels(clip);
  if (on(cfg.stitch)) clip = stitch(clip, cfg.stitch);
  if (on(cfg.rider)) assignRiders(clip, cfg.rider);
  if (on(cfg.fill_gaps)) clip.tracks = clip.tracks.map((t) => fillGaps(t, clip.frames, cfg.fill_gaps));
  if (on(cfg.sparsify)) clip.tracks = clip.tracks.map((t) => sparsifyTrack(t, clip.frames, cfg.sparsify));
  const first = (t) => sortedBoxes(t)[0]?.f ?? 0;
  clip.tracks.sort((a, b) => first(a) - first(b) || a.id - b.id).forEach((t, i) => (t.id = i + 1));
  return clip;
}
