// Trang Lịch sử: mọi phiên đã ghi, xuất CSV, nạp GT, ngưỡng QC.
import { api, el, num } from "./page.js";
import { allCsv, timesheetCsv } from "./core/csv.js";
import { COND } from "./core/cvat.js";
import { FileError, readGtFile } from "./core/gtfile.js";
import { QC_DEFAULTS } from "./core/qc.js";
import { stamp } from "./core/timer.js";

const $ = (id) => document.getElementById(id);
const QC_LABEL = {
  jump_ratio: "Box nhảy khi dời quá (× cỡ box)", size_ratio: "Box nhảy khi diện tích đổi quá (lần)", overlap_iou: "Chồng track khi IoU trên", overlap_min_frames: "Chồng track trong ít nhất (frame)",
  short_len: "Track ngắn khi dưới (frame)", border_margin: "Coi là sát mép ảnh trong (px)",
};
let data = { sessions: [], cfg: {} };
let gtFor = null;

function say(text, kind = "note") {
  $("msg").textContent = text;
  $("msg").className = kind;
}

async function run(path, body, done) {
  const r = await api(path, body);
  if (!r.ok) return say(r.error, "err");
  data = r.data;
  if (done) say(done);
  render();
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const button = (text, onclick, cls = "link") => el("button", { type: "button", class: cls, text, onclick });

function sessionRow(s) {
  const e = s.edits, q = s.quality;
  const detail = e && (e.keyframes != null ? `${e.tracks_created} track, ${e.keyframes} keyframe` : `thêm ${e.kf_added}, sửa ${e.kf_changed}, bỏ ${e.kf_removed} keyframe; thêm ${e.tracks_added}, xoá ${e.tracks_deleted} track`);
  const quality = q
    ? [el("td", { class: "n" }, num(q.mota), s.has_ignore || !s.group ? null : el("span", { class: "sub", text: "thiếu ignore.json" })), el("td", { class: "n", text: num(q.idf1) }), el("td", { class: "n", text: num(q.iou_mean) })]
    : [el("td", { colspan: 3 }, el("span", { class: "note", text: s.has_gt ? s.gt_lock || "Chưa chấm được: job chưa đọc được hoặc khác số frame." : "Chưa có GT" }))];
  return el(
    "tr",
    {},
    el("td", { class: "who" },
      el("a", { href: s.url, target: "_blank", rel: "noopener", text: s.group ? `${s.clip_id} ${COND[s.dieu_kien]}` : s.task_name }),
      el("span", { class: "sub", text: [s.group ? null : COND[s.dieu_kien], s.xong ? null : "chưa xong", s.lan > 1 ? `${s.lan} lần làm` : null, s.assist ? `trợ giúp AI: ${s.assist.added} track, ${s.assist.snapped} box ôm sát` : null, s.ghi_chu].filter(Boolean).join(", ") })),
    el("td", { class: "n" }, `${num(s.phut_lam, 1)} phút`, el("span", { class: "sub", text: `${stamp(s.bat_dau).slice(11, 16)} ngày ${stamp(s.bat_dau).slice(8, 10)}/${stamp(s.bat_dau).slice(5, 7)}` })),
    el("td", {}, el("b", { text: e ? num(e.total, 0) : "–" }), e?.total === 0 ? el("span", { class: "sub warn", text: "không có chỗ sửa nào được Save" }) : el("span", { class: "sub", text: detail || "chưa đọc được bản đã gán" })),
    ...quality,
    el("td", {}, el("div", { class: "acts" },
      button(s.has_gt ? "Thay GT" : "Nạp GT", () => {
        gtFor = s.key;
        $("gt-file").value = "";
        $("gt-file").click();
      }),
      button("Xoá phiên", () => {
        const name = s.group ? `${s.clip_id} ${COND[s.dieu_kien]}` : s.task_name;
        if (confirm(`Xoá phiên ${name} (${num(s.phut_lam, 1)} phút) khỏi extension? Không lấy lại được. Annotation trên CVAT vẫn còn.`)) run("delete", { key: s.key }, `Đã xoá phiên ${name}.`);
      }, "link danger"))),
  );
}

function render() {
  const all = data.sessions, group = all.filter((s) => s.group);
  const total = all.reduce((a, s) => a + s.phut_lam, 0);
  $("summary").textContent = all.length ? `${all.length} phiên, tổng ${total < 60 ? `${num(total, 1)} phút` : `${num(total / 60, 1)} giờ`} làm.` : "Chưa có phiên nào. Mở một job trên CVAT rồi bấm Bắt đầu bấm giờ ở bảng trackassist.";
  $("csv-group").hidden = !group.length;
  $("csv-all").hidden = !all.length;
  $("list").replaceChildren(
    ...(all.length
      ? [el("table", {}, el("thead", {}, el("tr", {}, ...[["Phiên"], ["Thời gian", "n"], ["Thao tác"], ["MOTA", "n"], ["IDF1", "n"], ["IoU", "n"], [""]].map(([t, c]) => el("th", { class: c, text: t })))), el("tbody", {}, ...all.map(sessionRow)))]
      : []),
  );
  $("assist-pilot").checked = !!data.cfg.assist_pilot;
  $("qc").querySelector(".fields").replaceChildren(
    ...Object.entries(QC_LABEL).map(([k, label]) => el("label", {}, label, el("input", { name: k, type: "number", step: "any", min: 0, required: true, value: data.cfg.qc?.[k] ?? QC_DEFAULTS[k] }))),
  );
}

$("gt-file").addEventListener("change", async (e) => {
  const got = {}, names = [];
  try {
    for (const f of e.target.files) {
      const r = await readGtFile(f);
      Object.assign(got, r);
      if (r.clip) names.push(f.name);
    }
  } catch (err) {
    return say(err instanceof FileError ? err.message : `Không đọc được file: ${err.message}`, "err");
  }
  if (got.clip || got.ignore) await run("set-gt", { key: gtFor, ...got, name: names[0] }, got.clip ? "Đã nạp GT." : "Đã nạp vùng bỏ qua.");
});
const today = () => stamp(Date.now()).slice(0, 10);
$("csv-group").addEventListener("click", () => download(`timesheet_extension_${today()}.csv`, timesheetCsv(data.sessions)));
$("csv-all").addEventListener("click", () => download(`trackassist_${today()}.csv`, allCsv(data.sessions)));
$("qc").addEventListener("submit", (e) => {
  e.preventDefault();
  run("set-cfg", { qc: Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, Number(v)])) }, "Đã lưu ngưỡng. Bấm Quét lại trên job để áp dụng.");
});
$("assist-pilot").addEventListener("change", (e) => run("set-cfg", { assist_pilot: e.target.checked }, e.target.checked ? "Đã bật trợ giúp AI cho phiên sửa nháp của clip đo. Tải lại trang job để áp dụng." : "Đã tắt trợ giúp AI cho clip đo."));
$("qc-reset").addEventListener("click", () => run("set-cfg", { qc: {} }, "Đã trở về ngưỡng mặc định."));
chrome.storage.onChanged.addListener((c) => (c.sessions || c.timer) && !document.activeElement?.closest("#qc") && run("history"));
run("rescore");
