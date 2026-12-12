import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createApi } from "../core/session.js";

const [mau] = JSON.parse(fs.readFileSync(new URL("./fixtures/mau.json", import.meta.url), "utf8"));
const LABELS = ["pedestrian", "rider", "car", "truck", "bus", "motorcycle", "bicycle"].map((name, i) => ({ id: i + 1, name }));

const annotations = (clip) => ({
  shapes: [],
  tracks: clip.tracks.map((t) => ({
    id: 1000 + t.id, label_id: LABELS.find((l) => l.name === t.label).id,
    shapes: t.boxes.map((b) => ({ type: "rectangle", frame: b.f, points: [b.x1, b.y1, b.x2, b.y2], rotation: 0, outside: b.outside, occluded: b.occluded })),
  })),
});
function setup() {
  const mem = new Map();
  const clock = { t: new Date(2026, 11, 12, 8).getTime() };
  const store = { get: async (k) => structuredClone(mem.get(k)), set: async (k, v) => void mem.set(k, structuredClone(v)), remove: async (k) => void mem.delete(k) };
  const api = createApi(store, () => clock.t);
  const body = (taskName, clip, id = 1, extra = {}) => ({
    origin: "http://localhost:8080", url: `http://localhost:8080/tasks/1/jobs/${id}`, taskName, job: { id, task_id: 1, start_frame: 0, stop_frame: clip.frames - 1 },
    data: { meta: { frames: [{ width: clip.width, height: clip.height }] }, labels: LABELS, annotations: annotations(clip) }, ...extra,
  });
  const ok = async (p, b) => { const r = await api(p, b); assert.ok(r.ok, r.error); return r.data; };
  return { api, ok, body, clock, mem };
}
const empty = { ...mau.pre, tracks: [] };

test("job bất kỳ: bấm giờ, đếm thao tác khớp Python, chỗ QC quét lại được", async () => {
  const { ok, body, clock } = setup();
  let s = await ok("job", body("Lab 3", mau.pre));
  assert.equal(s.info.condition, "sua");
  assert.equal(s.qc.state, "live");
  await ok("start", body("Lab 3", mau.pre));
  clock.t += 12 * 60000;
  s = await ok("stop", body("Lab 3", mau.final, 1, { xong: true }));
  assert.equal(s.row.phut_lam, 12);
  const { kept_ratio, ...edits } = s.row.edits;
  assert.deepEqual(edits, mau.pilot);
  assert.ok(kept_ratio > 0 && kept_ratio < 1);
  assert.equal(s.timer.active, false);
});

test("không sửa gì: hỏi lại trước khi ghi, đồng hồ vẫn chạy", async () => {
  const { ok, body, clock } = setup();
  await ok("start", body("N1-02A_C07_pilot", mau.pre));
  clock.t += 60000;
  const r = await ok("stop", body("N1-02A_C07_pilot", mau.pre, 1, { xong: true }));
  assert.deepEqual(r, { confirm: "empty", draft: true });
  assert.equal((await ok("timer")).active, true);
  assert.equal((await ok("stop", body("N1-02A_C07_pilot", mau.pre, 1, { xong: true, confirmed: true }))).row.edits.total, 0);
});

test("luật clip đo: gán tay không có QC, sửa nháp khoá danh sách, điểm ẩn tới khi đủ phiên", async () => {
  const { api, ok, body, clock } = setup();
  assert.equal((await ok("job", body("N1-02A_C07_baseline", empty, 2))).qc.state, "off");
  await ok("start", body("N1-02A_C07_pilot", mau.pre, 1));
  let s = await ok("job", body("N1-02A_C07_pilot", mau.final, 1));
  assert.equal(s.qc.state, "frozen");
  assert.deepEqual(s.qc.rows.filter((r) => r.rule === "box_nhay").length, mau.qc_pre.filter((r) => r.rule === "box_nhay").length);
  clock.t += 600000;
  s = await ok("stop", body("N1-02A_C07_pilot", mau.final, 1, { xong: true }));
  assert.equal(s.qc.state, "live");

  let h = await ok("set-gt", { key: s.row.key, clip: mau.gt, name: "gt.json" });
  assert.match(h.sessions[0].gt_lock, /C07/);
  assert.equal(h.sessions[0].quality, null);
  assert.match((await api("reopen", body("N1-02A_C07_pilot", mau.final, 1))).error, /clip đo/);
  assert.match((await api("start", body("N1-02A_C07_pilot", mau.pre, 9))).error, /một lần/);

  await ok("start", body("N1-02A_C07_baseline", empty, 2));
  clock.t += 900000;
  await ok("stop", body("N1-02A_C07_baseline", mau.gt, 2, { xong: true }));
  h = await ok("rescore");
  const q = Object.fromEntries(h.sessions.map((x) => [x.dieu_kien, x.quality]));
  assert.ok(Math.abs(q.pilot.mota - mau.mot_final.mota) < 1e-4);
  assert.equal(q.baseline.mota, 1);
});

test("đồng hồ ở job khác, bỏ phiên, sửa tiếp, đếm lại, xoá", async () => {
  const { api, ok, body, clock } = setup();
  await ok("start", body("Lab A", mau.pre, 1));
  assert.match((await api("start", body("Lab B", mau.pre, 2))).error, /Đang có một phiên/);
  assert.match((await api("stop", body("Lab B", mau.pre, 2, { xong: true }))).error, /job khác/);
  clock.t += 300000;
  await ok("stop", body("Lab A", mau.final, 1, { xong: true }));
  clock.t += 3600000;
  await ok("reopen", body("Lab A", mau.final, 1));
  clock.t += 60000;
  await ok("cancel");
  assert.equal((await ok("history")).sessions[0].phut_lam, 5);
  const s = await ok("recount", body("Lab A", mau.pre, 1));
  assert.equal(s.row.edits.total, 0);
  assert.equal((await ok("delete", { key: s.row.key })).sessions.length, 0);
});

test("review.csv: chỉ thêm luật cần thông tin lúc tạo nháp, chặn nhầm clip", async () => {
  const { api, ok, body } = setup();
  const csv = "clip_id,track_id,label,frame_start,frame_end,rule,severity,message\nC07,6,car,19,23,noi_id,cao,máy nối ID\nC07,6,car,21,22,box_nhay,cao,x\n";
  const before = (await ok("job", body("N1-02A_C07_pilot", mau.pre))).qc.rows.length;
  const s = await ok("review", body("N1-02A_C07_pilot", mau.pre, 1, { text: csv }));
  assert.equal(s.qc.rows.length, before + 1);
  assert.match((await api("review", body("N1-02A_C08_pilot", mau.pre, 3, { text: csv }))).error, /clip C07/);
  assert.match((await api("review", body("N1-02A_C07_pilot", mau.pre, 1, { text: "a,b\n1,2" }))).error, /review.csv/);
});

test("CVAT không trả lời: vẫn ghi được giờ", async () => {
  const { ok, body, clock } = setup();
  await ok("start", body("Lab A", mau.pre, 1));
  clock.t += 120000;
  const s = await ok("stop", { ...body("Lab A", mau.pre, 1), data: null, xong: true });
  assert.deepEqual([s.row.phut_lam, s.row.edits], [2, null]);
});

// ---- trợ giúp AI
const scanOf = (c) => ({ from: 0, width: 1280, height: 720, frames: c.dets.map((fr) => fr.map(([, cls, s, b]) => [cls, s, ...b])) });

test("trợ giúp AI: tắt ở phiên gán tay và clip đo, bật ở job khác; công tắc của nhóm", async () => {
  const { api, ok, body } = setup();
  const on = async (n, id) => (await ok("job", body(n, mau.pre, id))).info.assist;
  assert.deepEqual([(await on("Lab 3", 1)).on, (await on("N1-02A_U01_nhap", 2)).on, (await on("N1-02A_C07_baseline", 3)).on, (await on("N1-02A_C07_pilot", 4)).on], [true, true, false, false]);
  for (const id of [3, 4]) assert.equal((await api("ai/scan", body(id === 3 ? "N1-02A_C07_baseline" : "N1-02A_C07_pilot", mau.pre, id, { scan: scanOf(mau) }))).ok, false);
  await ok("set-cfg", { assist_pilot: true });
  assert.deepEqual([(await on("N1-02A_C07_baseline", 3)).on, (await on("N1-02A_C07_pilot", 4)).on], [false, true]);
});

test("trợ giúp AI: quét, nhận, bỏ gợi ý, đổi độ chắc; phiên ghi lại phần của máy", async () => {
  const { ok, body, clock } = setup();
  const name = "Lab 3";
  let p = await ok("ai/scan", body(name, empty, 1, { scan: scanOf(mau) }));
  const open = p.tracks.filter((t) => t.open);
  assert.ok(open.length > 3 && open.every((t) => t.cover.state === "new" && t.boxes.length));
  assert.equal((await ok("job", body(name, empty))).qc.rows.filter((r) => r.rule === "bo_sot").length, open.length);
  assert.equal((await ok("ai/accept", body(name, empty, 1))).add.length, open.length);
  const one = await ok("ai/accept", body(name, empty, 1, { ids: [open[0].id] }));
  assert.equal(one.add.length, 1);
  p = await ok("ai/set", body(name, empty, 1, { dismiss: open[0].id }));
  assert.equal(p.tracks.filter((t) => t.open).length, open.length - 1);
  p = await ok("ai/set", body(name, empty, 1, { restore: true }));
  assert.equal(p.tracks.filter((t) => t.open).length, open.length);
  assert.equal((await ok("ai/set", body(name, empty, 1, { min: 0.99 }))).tracks.filter((t) => t.open).length, 0);
  p = await ok("ai/set", body(name, empty, 1, { min: 0.15, map: { car: null } }));
  assert.ok(!p.tracks.some((t) => t.label === "car"));

  await ok("ai/used", body(name, empty, 1, { used: { added: 5 } })); // chưa bấm giờ: không tính
  await ok("start", body(name, empty));
  await ok("ai/used", body(name, empty, 1, { used: { added: 3, snapped: 1 } }));
  await ok("ai/used", body(name, empty, 1, { used: { added: -1 } }));
  clock.t += 60000;
  const s = await ok("stop", body(name, mau.final, 1, { xong: true }));
  assert.deepEqual(s.row.assist, { added: 2, extended: 0, snapped: 1, fixed: 0 });
  assert.equal(s.row.ghi_chu, "");
});

test("phiên của nhóm có trợ giúp thì ghi chú nói rõ; so với gán tay; lần chấm", async () => {
  const { ok, body, clock } = setup();
  await ok("set-cfg", { assist_pilot: true });
  for (const [n, id, pre, fin, used] of [["N1-02A_C07_baseline", 1, empty, mau.final, null], ["N1-02A_C07_pilot", 2, mau.pre, mau.final, { added: 1 }]]) {
    await ok("start", body(n, pre, id));
    if (used) await ok("ai/used", body(n, pre, id, { used }));
    clock.t += (id === 1 ? 20 : 10) * 60000;
    await ok("stop", body(n, fin, id, { xong: true }));
  }
  const h = await ok("history");
  assert.deepEqual(h.sessions.map((s) => s.ghi_chu).sort(), ["", "[trợ giúp AI]"]);
  await ok("set-gt", { key: h.sessions[0].key, clip: mau.gt });
  let s = await ok("recount", body("N1-02A_C07_pilot", mau.final, 2));
  assert.equal(s.row.vs.minutes_pct, -0.5);
  assert.ok(Math.abs(s.row.quality.draft.mota - mau.mot_pre.mota) < 1e-4 && s.row.vs.mota === 0);
  assert.equal(s.row.hist.length, 1, "số không đổi thì không thêm dòng");
  s = await ok("recount", body("N1-02A_C07_pilot", mau.pre, 2));
  assert.equal(s.row.hist.length, 2);
});
