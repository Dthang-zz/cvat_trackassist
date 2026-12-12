// Tiền xử lý và giải mã đầu ra YOLO11 (dạng [1, 4 + số lớp, N]), theo ultralytics.

/** Kích thước và lề khi đưa ảnh w×h vào khung W×H, giữ tỉ lệ. */
export function letterbox(w, h, W, H) {
  const r = Math.min(H / h, W / w);
  const nw = Math.round(w * r), nh = Math.round(h * r);
  return { r, nw, nh, left: Math.round((W - nw) / 2 - 0.1), top: Math.round((H - nh) / 2 - 0.1) };
}

/** Điểm ảnh RGBA → tensor CHW 0..1. */
export function toTensor(rgba, W, H) {
  const n = W * H, out = new Float32Array(3 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[i] = rgba[p] / 255;
    out[n + i] = rgba[p + 1] / 255;
    out[2 * n + i] = rgba[p + 2] / 255;
  }
  return out;
}

/** → [{cls, score, x1, y1, x2, y2}] theo toạ độ ảnh gốc, điểm giảm dần. NMS riêng từng lớp. */
export function decode(data, dims, lb, size, { conf = 0.1, iouThr = 0.7, classes, maxDet = 300 }) {
  const [, rows, n] = dims, nc = rows - 4;
  const keepCls = classes ? new Set(classes) : null;
  const cand = [];
  for (let i = 0; i < n; i++) {
    let best = conf, cls = -1;
    for (let c = 0; c < nc; c++) {
      const s = data[(4 + c) * n + i];
      if (s > best) (best = s), (cls = c);
    }
    if (cls < 0 || (keepCls && !keepCls.has(cls))) continue;
    const x = data[i], y = data[n + i], w = data[2 * n + i], h = data[3 * n + i];
    cand.push({ cls, score: best, x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 });
  }
  cand.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const c of cand) {
    if (kept.length >= maxDet) break;
    const area = (c.x2 - c.x1) * (c.y2 - c.y1);
    const hit = kept.some((k) => {
      if (k.cls !== c.cls) return false;
      const iw = Math.min(k.x2, c.x2) - Math.max(k.x1, c.x1), ih = Math.min(k.y2, c.y2) - Math.max(k.y1, c.y1);
      if (iw <= 0 || ih <= 0) return false;
      return (iw * ih) / (area + (k.x2 - k.x1) * (k.y2 - k.y1) - iw * ih) > iouThr;
    });
    if (!hit) kept.push(c);
  }
  const cx = (v) => Math.min(Math.max((v - lb.left) / lb.r, 0), size.w), cy = (v) => Math.min(Math.max((v - lb.top) / lb.r, 0), size.h);
  return kept.map((k) => ({ cls: k.cls, score: k.score, x1: cx(k.x1), y1: cy(k.y1), x2: cx(k.x2), y2: cy(k.y2) }));
}
