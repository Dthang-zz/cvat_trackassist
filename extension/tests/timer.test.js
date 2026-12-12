import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "../core/timer.js";
import { allCsv, parseCsv, timesheetCsv } from "../core/csv.js";
import { describeJob, toClip } from "../core/cvat.js";

const t0 = new Date(2026, 11, 12, 8, 0, 0).getTime();
const min = (m) => t0 + m * 60000;
const ses = { key: "k", group: true, clip_id: "U01", dieu_kien: "pilot", task_name: "N1-02A_U01_pilot", url: "u", measured: false };
const measured = { ...ses, clip_id: "C01", measured: true };

test("một phiên: nghỉ không tính giờ, thời gian cắt về giây", () => {
  let st = T.start(null, ses, null, t0 + 400);
  st = T.pause(st, min(10));
  assert.equal(T.view(st, min(15)).work_seconds, 600);
  assert.equal(T.view(st, min(15)).paused, true);
  st = T.resume(st, min(15));
  const row = T.stop(st, { xong: true, ghi_chu: "  ok \n nhé " }, min(25));
  assert.equal(row.phut_lam, 20);
  assert.equal(row.nghi_giay, 300);
  assert.equal(row.ghi_chu, "ok nhé");
});

test("luật: một phiên một lúc, chưa xong phải ghi chú, kết thúc khi đang nghỉ", () => {
  const st = T.start(null, ses, null, t0);
  assert.throws(() => T.start(st, ses, null, t0), T.TimerError);
  assert.throws(() => T.stop(st, { xong: false }, min(1)), /ghi phần còn lại/);
  assert.throws(() => T.resume(st, min(1)), T.TimerError);
  assert.throws(() => T.pause(null, t0), /Chưa có phiên/);
  assert.equal(T.stop(T.pause(st, min(3)), { xong: true }, min(9)).phut_lam, 3);
});

test("sửa tiếp: giờ cộng dồn; clip đo thì không", () => {
  const one = T.stop(T.start(null, ses, null, t0), { xong: true, ghi_chu: "a" }, min(10));
  assert.throws(() => T.start(null, ses, one, min(20)), /Sửa tiếp/);
  const two = T.stop(T.reopen(null, ses, one, min(60)), { xong: true, ghi_chu: "b" }, min(65));
  assert.deepEqual([two.phut_lam, two.lan, two.ghi_chu], [15, 2, "a; b"]);
  assert.match(timesheetCsv([two]), /a; b \[lần 2\]/);
  assert.throws(() => T.reopen(null, measured, one, min(60)), /clip đo/);
  assert.throws(() => T.start(null, measured, one, min(60)), /một lần/);
});

test("CSV: đúng cột timesheet, chỉ phiên của nhóm, thoát ký tự", () => {
  const s = T.stop(T.start(null, measured, null, t0), { xong: true, ghi_chu: 'có "x", và y' }, min(9));
  const other = { ...s, group: false, clip_id: "Task khác", ghi_chu: "=1+1" };
  const rows = parseCsv(timesheetCsv([s, other]));
  assert.deepEqual(rows, [{ clip_id: "C01", dieu_kien: "pilot", bat_dau: "2026-12-12 08:00:00", ket_thuc: "2026-12-12 08:09:00", phut_nghi: "0.00", xong: "1", ghi_chu: 'có "x", và y' }]);
  assert.equal(parseCsv(allCsv([s, other]))[1].ghi_chu, "'=1+1");
});

test("nhận phiên theo tên task", () => {
  const d = (taskName) => describeJob({ origin: "http://127.0.0.1:8080", job: { id: 5, task_id: 2 }, taskName });
  assert.deepEqual([d("N1-02A_C07_pilot").measured, d("N1-02A_U01_pilot").measured, d("N1-02A_U01_nhap").can_time], [true, false, false]);
  assert.equal(d("Lab 3").group, false);
  assert.equal(d("Lab 3").key, "http://localhost:8080/jobs/5");
});

test("annotation CVAT → Clip: trừ frame đầu job, bỏ hình không phải box", () => {
  const sh = (frame, o = {}) => ({ type: "rectangle", frame, points: [1, 2, 11, 22], rotation: 0, outside: false, occluded: false, ...o });
  const c = toClip({
    job: { start_frame: 100, stop_frame: 149 }, meta: { frames: [{ width: 1280, height: 720 }] }, labels: [{ id: 7, name: "car" }],
    annotations: { shapes: [{}], tracks: [{ id: 900, label_id: 7, shapes: [sh(110), sh(100)] }, { id: 901, label_id: 7, shapes: [sh(100, { type: "polygon" })] }] },
  });
  assert.equal(c.frames, 50);
  assert.deepEqual(c.tracks.map((t) => [t.id, t.cvat_id, t.label, t.boxes.map((b) => b.f)]), [[1, 900, "car", [0, 10]]]);
  assert.deepEqual(c.skipped, { shapes: 1, tracks: 1 });
});
