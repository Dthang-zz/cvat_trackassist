// Theo dõi nhiều vật theo ByteTrack (Zhang và cộng sự, 2022): ghép box điểm cao trước, box điểm thấp sau,
// dự đoán vị trí bằng Kalman vận tốc không đổi trên (tâm x, tâm y, tỉ lệ w/h, cao).
import { assign } from "./hungarian.js";
import { iou } from "./schema.js";

export const TRACKER = { high: 0.25, low: 0.1, fresh: 0.25, buffer: 10, match: 0.8 }; // configs/default.yaml, mục tracker

const POS = 1 / 20, VEL = 1 / 160;

/** Bốn chiều độc lập nhau, nên mỗi chiều chỉ cần vị trí, vận tốc và ba số hiệp phương sai. */
class Kalman {
  constructor(z) {
    const h = z[3];
    this.d = z.map((p, i) => {
      const sp = i === 2 ? 1e-2 : 2 * POS * h, sv = i === 2 ? 1e-5 : 10 * VEL * h;
      return { p, v: 0, pp: sp * sp, pv: 0, vv: sv * sv };
    });
  }
  predict(lost) {
    if (lost) this.d[3].v = 0;
    const h = this.d[3].p;
    this.d.forEach((s, i) => {
      const qp = i === 2 ? 1e-2 : POS * h, qv = i === 2 ? 1e-5 : VEL * h;
      s.p += s.v;
      s.pp += 2 * s.pv + s.vv + qp * qp;
      s.pv += s.vv;
      s.vv += qv * qv;
    });
  }
  update(z) {
    const h = this.d[3].p;
    this.d.forEach((s, i) => {
      const r = i === 2 ? 1e-1 : POS * h;
      const S = s.pp + r * r, kp = s.pp / S, kv = s.pv / S, y = z[i] - s.p;
      s.p += kp * y;
      s.v += kv * y;
      s.vv -= kv * kv * S;
      s.pv -= kp * kv * S;
      s.pp -= kp * kp * S;
    });
  }
  box() {
    const [x, y, a, h] = this.d.map((s) => s.p), w = a * h;
    return { x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 };
  }
}

const toXyah = (b) => [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2, (b.x2 - b.x1) / (b.y2 - b.y1), b.y2 - b.y1];

/** Ghép cặp có chi phí dưới `limit`; để lẻ một cặp đắt hơn limit thì tốt hơn là ghép. */
function match(rows, cols, cost, limit) {
  const pairs = rows.length && cols.length
    ? assign(rows.map((a) => cols.map((b) => Math.min(cost(a, b) - limit, 0)))).filter(([i, j]) => cost(rows[i], cols[j]) < limit)
    : [];
  const ui = new Set(pairs.map((p) => p[0])), uj = new Set(pairs.map((p) => p[1]));
  return { pairs: pairs.map(([i, j]) => [rows[i], cols[j]]), restRows: rows.filter((_, i) => !ui.has(i)), restCols: cols.filter((_, j) => !uj.has(j)) };
}

/**
 * frames[f] = [{cls, score, x1, y1, x2, y2}] → out[f] = [{id, cls, score, x1..y2}].
 */
export function byteTrack(frames, opt = {}) {
  const o = { ...TRACKER, ...opt };
  let tracked = [], lost = [], nextId = 1;
  const out = [];
  const iouCost = (t, d) => 1 - iou(t.box, d);
  const fused = (t, d) => 1 - iou(t.box, d) * d.score;

  frames.forEach((dets, index) => {
    const frame = index + 1;
    const valid = dets.filter((d) => d.x2 > d.x1 && d.y2 > d.y1);
    const high = valid.filter((d) => d.score >= o.high), low = valid.filter((d) => d.score > o.low && d.score < o.high);
    const fresh = tracked.filter((t) => !t.sure), pool = [...tracked.filter((t) => t.sure), ...lost];
    for (const t of pool) {
      t.kf.predict(t.state === "lost");
      t.box = t.kf.box();
    }
    const refound = [], hit = [];
    const take = (t, d) => {
      t.kf.update(toXyah(d));
      Object.assign(t, { box: t.kf.box(), score: d.score, cls: d.cls, last: frame, sure: true });
      (t.state === "lost" ? refound : hit).push(t);
      t.state = "tracked";
    };

    const a = match(pool, high, fused, o.match);
    a.pairs.forEach(([t, d]) => take(t, d));
    const b = match(a.restRows.filter((t) => t.state === "tracked"), low, iouCost, 0.5);
    b.pairs.forEach(([t, d]) => take(t, d));
    const gone = b.restRows;
    gone.forEach((t) => (t.state = "lost"));
    // Track mới thấy một lần: không thấy lại ngay ở frame sau thì bỏ.
    const c = match(fresh, a.restCols, fused, 0.7);
    c.pairs.forEach(([t, d]) => take(t, d));
    c.restRows.forEach((t) => (t.state = "removed"));
    for (const d of c.restCols) {
      if (d.score < o.fresh) continue;
      const kf = new Kalman(toXyah(d));
      hit.push({ id: nextId++, kf, box: kf.box(), score: d.score, cls: d.cls, start: frame, last: frame, sure: frame === 1, state: "tracked" });
    }

    tracked = [...new Set([...tracked.filter((t) => t.state === "tracked" && !refound.includes(t)), ...hit, ...refound])];
    lost = [...lost.filter((t) => t.state === "lost"), ...gone].filter((t) => frame - t.last <= o.buffer + 1);
    // Hai track trùng nhau: giữ track sống lâu hơn.
    const dropT = new Set(), dropL = new Set();
    for (const t of tracked) for (const l of lost) if (1 - iou(t.box, l.box) < 0.15) (t.last - t.start > l.last - l.start ? dropL.add(l) : dropT.add(t));
    tracked = tracked.filter((t) => !dropT.has(t));
    lost = lost.filter((t) => !dropL.has(t));
    out.push(tracked.filter((t) => t.sure).map((t) => ({ id: t.id, cls: t.cls, score: t.score, ...t.box })));
  });
  return out;
}
