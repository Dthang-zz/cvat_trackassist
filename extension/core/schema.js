// Định dạng track nội bộ: Clip → Track → Box, cùng quy ước với trackassist/schema.py.
// Frame đánh số từ 0. Giữa hai keyframe box nội suy tuyến tính, trừ khi box bên trái là outside.

export const box = (f, x1, y1, x2, y2, o = {}) => ({ f, x1, y1, x2, y2, keyframe: true, outside: false, occluded: false, ...o });
export const bw = (b) => b.x2 - b.x1;
export const bh = (b) => b.y2 - b.y1;
export const sortedBoxes = (t) => [...t.boxes].sort((a, b) => a.f - b.f);

export function iou(a, b) {
  const iw = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const ih = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const union = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
  return union > 0 ? inter / union : 0;
}

export function lerpBox(a, b, f) {
  const t = (f - a.f) / (b.f - a.f);
  const m = (k) => a[k] + t * (b[k] - a[k]);
  return { f, x1: m("x1"), y1: m("y1"), x2: m("x2"), y2: m("y2"), keyframe: false, outside: false, occluded: a.occluded };
}

/** Map frame → box nhìn thấy, theo ngữ nghĩa nội suy của CVAT (khoá tăng dần). */
export function denseBoxes(track, nFrames = null) {
  const boxes = sortedBoxes(track);
  const out = new Map();
  const put = (f, b) => {
    if (nFrames == null || (f >= 0 && f < nFrames)) out.set(f, b);
  };
  boxes.forEach((left, i) => {
    if (left.outside) return;
    put(left.f, left);
    const right = boxes[i + 1];
    if (right) for (let f = left.f + 1; f < right.f; f++) put(f, lerpBox(left, right, f));
    else if (nFrames != null) for (let f = left.f + 1; f < nFrames; f++) put(f, { ...left, f, keyframe: false });
  });
  return out;
}

/** [0,1,2,5,6] → [[0,2],[5,6]] */
export function segments(frames) {
  const out = [];
  for (const f of [...new Set(frames)].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && f === last[1] + 1) last[1] = f;
    else out.push([f, f]);
  }
  return out;
}

/** Box từng frame → track có keyframe mọi frame và box outside đóng mỗi đoạn. */
export function trackFromDense(id, label, dense, nFrames, score = null, meta = {}) {
  const boxes = [];
  for (const [s, e] of segments(dense.keys())) {
    for (let f = s; f <= e; f++) boxes.push({ ...dense.get(f), f, keyframe: true, outside: false });
    if (e + 1 < nFrames) boxes.push({ ...dense.get(e), f: e + 1, keyframe: true, outside: true, score: null });
  }
  return { id, label, boxes, score, meta: { ...meta } };
}

export const isVisibleKeyframe = (b) => b.keyframe && !b.outside;
