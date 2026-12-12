// Dữ liệu job đọc từ API CVAT → phiên và Clip.

const GROUP_TASK = /^N1-02A_([A-Z]\d{2})_(baseline|pilot|doi_chung|hieu_chuan|nhap)$/;
export const COND = {
  baseline: "gán tay", pilot: "sửa nháp", doi_chung: "đối chứng", hieu_chuan: "hiệu chuẩn", nhap: "bản nháp",
  tu_dau: "gán từ đầu", sua: "sửa bản có sẵn",
};
export const DRAFT_CONDS = new Set(["pilot", "nhap", "sua"]);

export const normHost = (origin) => origin.replace("://127.0.0.1", "://localhost");

/** Job đang mở là phiên nào. `measured`: phiên thí nghiệm của nhóm, giữ luật riêng. */
export function describeJob({ origin, job, taskName }) {
  const m = GROUP_TASK.exec(taskName || "");
  const base = { key: `${normHost(origin)}/jobs/${job.id}`, origin: normHost(origin), job_id: job.id, task_id: job.task_id, task_name: taskName || `Task ${job.task_id}` };
  if (!m) return { ...base, group: false, clip_id: base.task_name, condition: null, measured: false, can_time: true };
  // U.. là clip tự thêm, T.. là clip dò tham số: không thuộc thí nghiệm đo.
  return { ...base, group: true, clip_id: m[1], condition: m[2], measured: !/^[UT]/.test(m[1]), can_time: m[2] !== "nhap" };
}

/** Annotation của job → Clip (frame tính từ đầu job). Chỉ lấy track hình chữ nhật không xoay. */
export function toClip({ job, meta, labels, annotations }, clipId = "job") {
  const name = new Map(labels.map((l) => [l.id, l.name]));
  const start = job.start_frame, frames = job.stop_frame - job.start_frame + 1;
  const size = meta?.frames?.[0] || {};
  const skipped = { shapes: (annotations.shapes || []).length, tracks: 0 };
  const tracks = [];
  for (const t of annotations.tracks || []) {
    const shapes = t.shapes || [];
    if (!shapes.length || shapes.some((s) => s.type !== "rectangle" || s.rotation)) {
      skipped.tracks++;
      continue;
    }
    const boxes = shapes
      .map((s) => ({ f: s.frame - start, x1: s.points[0], y1: s.points[1], x2: s.points[2], y2: s.points[3], keyframe: true, outside: !!s.outside, occluded: !!s.occluded }))
      .sort((a, b) => a.f - b.f);
    tracks.push({ id: t.id, client_id: t.clientID, label: name.get(t.label_id) || `#${t.label_id}`, boxes, score: null, meta: {} });
  }
  // Đọc thẳng từ trang thì dùng đúng số CVAT hiện ở danh sách bên phải. Đọc qua API chỉ có ID cơ sở dữ liệu
  // rất lớn: đánh số 1..n theo thứ tự trong job cho dễ đọc.
  if (tracks.length && tracks.every((t) => t.client_id != null)) tracks.sort((a, b) => a.client_id - b.client_id).forEach((t) => Object.assign(t, { cvat_id: t.id, id: t.client_id }));
  else tracks.sort((a, b) => a.id - b.id).forEach((t, i) => Object.assign(t, { cvat_id: t.id, id: i + 1 }));
  return { clip_id: clipId, width: size.width || 0, height: size.height || 0, frames, start, tracks, skipped };
}

/** Phiên này có được dùng model trợ giúp không. mark: dùng thì phải ghi rõ trong ghi chú phiên. */
export function assistRule(info, cfg) {
  if (!info.group) return { on: true };
  if (!DRAFT_CONDS.has(info.condition)) return { on: false, why: `Phiên ${COND[info.condition]} của thí nghiệm không dùng trợ giúp, để đo đúng công gán bằng tay.` };
  if (!info.measured) return { on: true, mark: true };
  if (cfg?.assist_pilot) return { on: true, mark: true };
  return { on: false, why: `${info.clip_id} là clip đo: các phiên sửa nháp trước đó làm khi chưa có trợ giúp, nên mặc định tắt. Nhóm thống nhất dùng thì bật ở Lịch sử các phiên.` };
}
