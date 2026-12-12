// node --test extension/tests/      (TA_REAL=<file của tao_mau.py --that> để thêm clip thật)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { countBaseline, countPilot } from "../core/edits.js";
import { checkClip } from "../core/qc.js";
import { evaluate } from "../core/mot.js";

const load = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const cases = load(new URL("./fixtures/mau.json", import.meta.url));
if (process.env.TA_REAL) cases.push(...load(process.env.TA_REAL));

const near = (a, b, what) => (b == null || a == null ? assert.equal(a, b, what) : assert.ok(Math.abs(a - b) < 1e-4, `${what}: JS ${a}, Python ${b}`));

for (const c of cases) {
  test(`${c.name}: đếm thao tác`, () => {
    assert.deepEqual(countPilot(c.pre, c.final), c.pilot);
    assert.deepEqual(countBaseline(c.final), c.baseline);
  });
  test(`${c.name}: chỗ QC`, () => {
    assert.deepEqual(checkClip(c.pre), c.qc_pre);
    assert.deepEqual(checkClip(c.final), c.qc_final);
  });
  if (c.gt) {
    test(`${c.name}: điểm so với GT`, () => {
      for (const [hyp, want] of [[c.pre, c.mot_pre], [c.final, c.mot_final]]) {
        const got = evaluate(c.gt, hyp, c.ignore);
        for (const k of ["mota", "idf1", "num_switches", "num_false_positives", "num_misses", "num_objects", "num_predictions", "label_acc"]) near(got[k], want[k], k);
        near(got.iou_mean, want.motp == null ? null : 1 - want.motp, "iou_mean");
      }
    });
  }
}
