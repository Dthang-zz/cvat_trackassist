// MOTA, IDF1, IDSW… so với GT, theo trackassist/eval/mot_metrics.py và py-motmetrics.
// Khớp theo IoU ≥ iouThr, không phân biệt lớp. GT thấp hơn minHeight px thành vùng bỏ qua.
import { bh, denseBoxes, iou } from "./schema.js";
import { assign, assignSparse } from "./hungarian.js";

export function evaluate(gt, hyp, ignore = {}, iouThr = 0.5, minHeight = 15) {
  const n = gt.frames;
  const gtD = gt.tracks.map((t) => [t.id, denseBoxes(t, n)]), hypD = hyp.tracks.map((t) => [t.id, denseBoxes(t, n)]);
  const gtLabel = new Map(gt.tracks.map((t) => [t.id, t.label])), hypLabel = new Map(hyp.tracks.map((t) => [t.id, t.label]));
  const prev = new Map(); // đối tượng → track khớp gần nhất
  const oc = new Map(), hc = new Map(), tp = new Map();
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  let matches = 0, switches = 0, fp = 0, miss = 0, dsum = 0, sameLabel = 0;

  for (let f = 0; f < n; f++) {
    const ign = (ignore[f] || []).map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 }));
    const g = [], h = [];
    for (const [id, d] of gtD) if (d.has(f)) (bh(d.get(f)) < minHeight ? ign.push(d.get(f)) : g.push([id, d.get(f)]));
    for (const [id, d] of hypD) {
      if (!d.has(f)) continue;
      const b = d.get(f);
      if (ign.some((r) => iou(b, r) >= 0.5) && !g.some(([, x]) => iou(b, x) >= iouThr)) continue;
      h.push([id, b]);
    }
    const dist = g.map(([, a]) => h.map(([, b]) => { const v = iou(a, b); return v >= iouThr ? 1 - v : NaN; }));
    g.forEach(([o], i) => { inc(oc, o); h.forEach(([x], j) => { if (Number.isFinite(dist[i][j])) inc(tp, `${o}|${x}`); }); });
    h.forEach(([x]) => inc(hc, x));

    const usedG = new Set(), usedH = new Set();
    const hit = (i, j) => {
      usedG.add(i);
      usedH.add(j);
      dsum += dist[i][j];
      if (gtLabel.get(g[i][0]) === hypLabel.get(h[j][0])) sameLabel++;
    };
    g.forEach(([o], i) => {
      if (!prev.has(o)) return;
      const j = h.findIndex(([x], k) => !usedH.has(k) && x === prev.get(o));
      if (j >= 0 && Number.isFinite(dist[i][j])) (matches++, hit(i, j));
    });
    if (g.length && h.length) {
      const rest = dist.map((row, i) => row.map((v, j) => (usedG.has(i) || usedH.has(j) ? NaN : v)));
      for (const [i, j] of assignSparse(rest)) {
        const o = g[i][0], x = h[j][0];
        if (prev.has(o) && prev.get(o) !== x) switches++;
        else matches++;
        prev.set(o, x);
        hit(i, j);
      }
    }
    miss += g.length - usedG.size;
    fp += h.length - usedH.size;
  }

  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const nObj = sum(oc), nPred = sum(hc), det = matches + switches;
  const idtp = idTruePositives(oc, hc, tp);
  const div = (a, b) => (b ? a / b : null);
  return {
    mota: nObj ? 1 - (miss + switches + fp) / nObj : null,
    idf1: div(2 * idtp, nObj + nPred),
    iou_mean: det ? 1 - dsum / det : null,
    num_switches: switches, num_false_positives: fp, num_misses: miss,
    num_objects: nObj, num_predictions: nPred, label_acc: div(sameLabel, det),
    n_gt_tracks: gt.tracks.length, n_hyp_tracks: hyp.tracks.length,
  };
}

// Ghép track GT với track dự đoán một lần cho cả clip, tổng số frame trùng lớn nhất.
function idTruePositives(oc, hc, tp) {
  const os = [...oc.keys()], hs = [...hc.keys()];
  if (!os.length || !hs.length) return 0;
  const m = os.map((o) => hs.map((h) => tp.get(`${o}|${h}`) || 0));
  return assign(m, true).reduce((s, [i, j]) => s + m[i][j], 0);
}
