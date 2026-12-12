// Xuất phiên ra CSV, và đọc CSV (review.csv).
import { stamp } from "./timer.js";

export const TIMESHEET_COLUMNS = ["clip_id", "dieu_kien", "bat_dau", "ket_thuc", "phut_nghi", "xong", "ghi_chu"];
const GROUP_CONDS = new Set(["baseline", "pilot", "doi_chung", "hieu_chuan"]);

function cell(v) {
  let s = v == null ? "" : String(v);
  // Chữ do người gõ bắt đầu bằng = + - @ bị Excel hiểu là công thức.
  if (typeof v === "string" && /^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
const table = (cols, rows) => [cols, ...rows.map((r) => cols.map((c) => r[c]))].map((r) => r.map(cell).join(",")).join("\n") + "\n";

const row = (s) => ({
  clip_id: s.clip_id, dieu_kien: s.dieu_kien, bat_dau: stamp(s.bat_dau), ket_thuc: stamp(s.ket_thuc),
  phut_nghi: (s.nghi_giay / 60).toFixed(2), xong: s.xong ? 1 : 0, ghi_chu: s.lan > 1 ? `${s.ghi_chu} [lần ${s.lan}]`.trim() : s.ghi_chu,
});

/** Đúng cột của logs/timesheet.csv, chỉ các phiên N1-02A. */
export const timesheetCsv = (sessions) => table(TIMESHEET_COLUMNS, sessions.filter((s) => s.group && GROUP_CONDS.has(s.dieu_kien)).sort((a, b) => a.bat_dau - b.bat_dau).map(row));

const EDIT_COLS = ["kf_added", "kf_changed", "kf_removed", "kf_kept", "tracks_added", "tracks_deleted", "id_merges", "id_splits", "label_changes"];
export function allCsv(sessions) {
  const cols = ["task", ...TIMESHEET_COLUMNS, "phut_lam", "thao_tac", ...EDIT_COLS, "ai_them_track", "ai_keo_track", "ai_om_sat", "ai_sua_qc", "mota", "idf1", "iou", "idsw", "url"];
  return table(cols, [...sessions].sort((a, b) => a.bat_dau - b.bat_dau).map((s) => ({
    task: s.task_name, ...row(s), phut_lam: s.phut_lam, thao_tac: s.edits?.total, ...s.edits,
    ai_them_track: s.assist?.added, ai_keo_track: s.assist?.extended, ai_om_sat: s.assist?.snapped, ai_sua_qc: s.assist?.fixed,
    mota: s.quality?.mota?.toFixed(4), idf1: s.quality?.idf1?.toFixed(4), iou: s.quality?.iou_mean?.toFixed(4), idsw: s.quality?.num_switches, url: s.url,
  })));
}

export function parseCsv(text) {
  const rows = [[]];
  let cur = "", quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') (cur += '"'), i++;
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\n") {
      rows[rows.length - 1].push(cur);
      cur = "";
      if (ch === "\n") rows.push([]);
    } else if (ch !== "\r") cur += ch;
  }
  if (cur || rows[rows.length - 1].length) rows[rows.length - 1].push(cur);
  const [head = [], ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ""])));
}
