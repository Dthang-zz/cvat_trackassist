// Bộ máy gợi ý: tracker và phần dọn dẹp phải ra như Python.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { byteTrack } from "../core/bytetrack.js";
import { refine, toRawClip } from "../core/refine.js";
import { iou } from "../core/schema.js";

const load = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const cases = load(new URL("./fixtures/mau.json", import.meta.url));
const COCO = { 0: "pedestrian", 1: "bicycle", 2: "car", 3: "motorcycle", 5: "bus", 7: "truck" };
const det = ([, cls, score, b]) => ({ cls, score, x1: b[0], y1: b[1], x2: b[2], y2: b[3] });
const shape = (c) => c.tracks.map((t) => ({ id: t.id, label: t.label, boxes: t.boxes.map((b) => [b.f, b.x1, b.y1, b.x2, b.y2, !!b.outside, !!b.occluded]), meta: t.meta }));

function sameClip(got, want) {
  assert.equal(got.tracks.length, want.tracks.length, "số track");
  got.tracks.forEach((t, i) => {
    const w = want.tracks[i];
    assert.deepEqual([t.id, t.label, t.boxes.length], [w.id, w.label, w.boxes.length]);
    t.boxes.forEach((b, k) => {
      assert.deepEqual([b.f, !!b.outside, !!b.occluded], [w.boxes[k].f, w.boxes[k].outside, w.boxes[k].occluded]);
      for (const x of ["x1", "y1", "x2", "y2"]) assert.ok(Math.abs(b[x] - w.boxes[k][x]) < 0.011, `${x}: ${b[x]} / ${w.boxes[k][x]}`);
    });
    for (const k of ["stitched", "filled_gaps", "rider_rule", "raw_ids", "label_purity"]) assert.deepEqual(t.meta[k], w.meta?.[k], k);
  });
}

for (const c of cases.filter((x) => x.dets)) {
  test(`${c.name}: tracker như ByteTrack của ultralytics`, () => {
    const got = byteTrack(c.dets.map((fr) => fr.map(det)));
    got.forEach((fr, f) => {
      const want = c.bytetrack[f];
      assert.deepEqual(fr.map((t) => t.id).sort((a, b) => a - b), want.map((t) => t[0]).sort((a, b) => a - b), `ID ở frame ${f}`);
      for (const t of fr) {
        const w = want.find((x) => x[0] === t.id);
        assert.equal(t.cls, w[1]);
        assert.ok(iou(t, det(w)) > 0.999, `box ${t.id} frame ${f}`);
      }
    });
  });
  test(`${c.name}: dọn dẹp như trackassist refine`, () => sameClip(refine(c.raw, c.refine_cfg), c.pre));
}

if (process.env.TA_DETS) {
  for (const c of load(process.env.TA_DETS)) {
    test(`${c.name}: ảnh → bản nháp, so với raw.json và pre.json`, () => {
      const tracks = byteTrack(c.dets.map((fr) => fr.map(([cls, score, b]) => det([0, cls, score, b]))));
      const raw = toRawClip(tracks.map((fr) => fr.map((t) => ({ ...t, label: COCO[t.cls] }))), c);
      const n = (x) => x.tracks.reduce((s, t) => s + t.boxes.filter((b) => !b.outside).length, 0);
      console.log(c.name, "raw", raw.tracks.length, "/", c.raw.tracks.length, "track,", n(raw), "/", n(c.raw), "box; nháp", refine(raw, c.cfg).tracks.length, "/", c.pre.tracks.length, "track,", n(refine(raw, c.cfg)), "/", n(c.pre), "keyframe");
      assert.equal(raw.tracks.length, c.raw.tracks.length);
      sameClip(refine(c.raw, c.cfg), c.pre);
    });
  }
}

// ---- gợi ý
import { coverage, draftTracks, extendBoxes, followBoxes, guessMap, snapBox, toCvatTrack, withDense } from "../core/suggest.js";
import { denseBoxes } from "../core/schema.js";
const LABELS = ["pedestrian", "rider", "car", "truck", "bus", "motorcycle", "bicycle"].map((name, i) => ({ id: i + 1, name }));
// Một xe chạy đều từ x=100, 20 px mỗi frame, ở frame 2..21; bị che frame 10..14.
const moving = (f) => [2, 0.9, 100 + 20 * f, 200, 200 + 20 * f, 260];
const scan = { from: 0, width: 1280, height: 720, frames: Array.from({ length: 30 }, (_, f) => (f >= 2 && f <= 21 && !(f >= 10 && f <= 14) ? [moving(f)] : [])) };
const liveClip = (tracks) => withDense({ frames: 30, tracks });
const kf = (f, o = {}) => ({ f, x1: 100 + 20 * f, y1: 200, x2: 200 + 20 * f, y2: 260, keyframe: true, outside: false, ...o });

test("ghép nhãn theo tên, có dấu, số nhiều, và nhãn chung", () => {
  const m = guessMap([{ id: 1, name: "Xe ô tô" }, { id: 2, name: "Persons" }, { id: 3, name: "xe máy" }]);
  assert.deepEqual([m.car, m.pedestrian, m.motorcycle, m.rider, m.truck, m.dog], [1, 2, 3, 2, null, null]);
  assert.equal(guessMap([{ id: 4, name: "vehicle" }]).bus, 4);
  assert.equal(guessMap([{ id: 5, name: "car", type: "polygon" }]).car, null);
});

test("track nháp: một xe, đóng track khi vật bị che và khi ra khỏi ảnh", () => {
  const [t, ...rest] = draftTracks(scan, guessMap(LABELS), 30);
  assert.equal(rest.length, 0);
  // ByteTrack chỉ xác nhận vật mới từ frame thứ hai nó thấy (frame 3), như bản Python.
  assert.deepEqual([...denseBoxes(t, 30).keys()], scan.frames.flatMap((d, f) => (d.length && f > 2 ? [f] : [])));
  // quét một khúc giữa job dài: frame tính từ đầu job, và track không kéo tới cuối job
  const [p] = draftTracks({ ...scan, from: 100, frames: scan.frames.slice(0, 9) }, guessMap(LABELS), 500);
  assert.deepEqual([p.boxes[0].f, p.boxes.at(-1).f, p.boxes.at(-1).outside], [103, 109, true]);
  const cv = toCvatTrack(t, 3, 1000);
  assert.deepEqual([cv.frame, cv.shapes[0].frame, cv.label_id], [1003, 1003, 3]);
});

test("biết vật nào chưa gán, gán dở, gán đủ", () => {
  const [d] = draftTracks(scan, guessMap(LABELS), 30);
  assert.equal(coverage(d, liveClip([]), 30).state, "new");
  assert.equal(coverage(d, liveClip([{ ...d, client_id: 7 }]), 30).state, "done");
  const c = coverage(d, liveClip([{ id: 7, client_id: 7, boxes: [kf(2)] }]), 30); // người mới vẽ một box
  assert.deepEqual([c.state, c.by], ["extend", 7]);
  // track khác chỉ đi ngang qua, không có keyframe trên vật này
  assert.equal(coverage(d, liveClip([{ id: 8, client_id: 8, boxes: [kf(0, { x1: 900, x2: 1000 }), kf(29, { x1: 100, x2: 200 })] }]), 30).state, "new");
});

test("track một box bám theo vật: khớp vật ở mọi frame, giữ keyframe của người", () => {
  const [d] = draftTracks(scan, guessMap(LABELS), 30);
  const mine = { id: 7, client_id: 7, boxes: [kf(2, { y1: 198 })] };
  const [target] = liveClip([mine]);
  for (const boxes of [followBoxes(d, target, 30), extendBoxes(d, coverage(d, [target], 30).missing, target, 30)]) {
    assert.ok(!boxes.some((b) => b.f === 2));
    const merged = new Map([...mine.boxes, ...boxes.map((b) => ({ f: b.f, x1: b.points[0], y1: b.points[1], x2: b.points[2], y2: b.points[3], outside: b.outside, keyframe: true }))].map((b) => [b.f, b]));
    const got = denseBoxes({ boxes: [...merged.values()] }, 30);
    for (const [f, b] of denseBoxes(d, 30)) assert.ok(got.has(f) && iou(got.get(f), b) > 0.6, `frame ${f}`);
    assert.equal(got.has(25), false, "vật đã ra khỏi ảnh thì track cũng hết");
  }
  const done = liveClip([{ ...d, client_id: 7 }])[0];
  assert.deepEqual(followBoxes(d, done, 30), []);
});

test("ôm sát: chọn box khít nhất, không có thì thôi", () => {
  const m = guessMap(LABELS), dets = [[2, 0.9, 100, 100, 200, 200], [7, 0.8, 98, 99, 203, 204]];
  assert.deepEqual(snapBox({ x1: 90, y1: 90, x2: 215, y2: 212 }, dets, m, 3), { x1: 100, y1: 100, x2: 200, y2: 200 });
  assert.equal(snapBox({ x1: 600, y1: 90, x2: 700, y2: 212 }, dets, m, 3), null);
});
