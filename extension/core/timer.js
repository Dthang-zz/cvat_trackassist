// Đồng hồ một phiên, cùng luật với trackassist/ui/timer.py. Hàm thuần: nhận trạng thái, trả trạng thái mới.
// Mốc thời gian lưu dạng mili giây, cắt về giây như bản Python.

export const MAX_MINUTES = 60;
export class TimerError extends Error {}

const sec = (ms) => Math.floor(ms / 1000) * 1000;
const two = (n) => String(n).padStart(2, "0");

/** "2026-12-09 20:08:15" theo giờ máy. */
export function stamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

function need(st) {
  if (!st) throw new TimerError("Chưa có phiên nào đang bấm giờ.");
  return st;
}
const isPaused = (st) => st.pauses.length > 0 && st.pauses[st.pauses.length - 1][1] == null;

export function seconds(st, now) {
  const t = sec(now);
  const pause = (st.nghi_truoc || 0) + st.pauses.reduce((s, [a, b]) => s + ((b ?? t) - a) / 1000, 0);
  return { work: Math.max((t - st.bat_dau) / 1000 - pause, 0), pause };
}

export function view(st, now) {
  if (!st) return { active: false, limit_minutes: MAX_MINUTES };
  const { work, pause } = seconds(st, now);
  return {
    active: true, key: st.key, clip_id: st.clip_id, dieu_kien: st.dieu_kien, task_name: st.task_name, url: st.url,
    bat_dau: stamp(st.bat_dau), paused: isPaused(st), n_pauses: st.pauses.length,
    work_seconds: work, pause_seconds: pause, limit_minutes: MAX_MINUTES, lan: st.lan || 1,
  };
}

/** session: {key, clip_id, dieu_kien, task_name, url, measured}. old: phiên đã ghi cùng key (nếu có). */
export function start(st, session, old, now) {
  if (st) throw new TimerError("Đang có một phiên bấm giờ. Kết thúc hoặc bỏ phiên đó trước.");
  if (old) throw new TimerError(session.measured ? "Phiên này đã ghi giờ. Clip đo chỉ bấm giờ một lần." : "Phiên này đã ghi giờ. Bấm Sửa tiếp để làm thêm, giờ cộng dồn.");
  return { ...session, bat_dau: sec(now), pauses: [], lan: 1, assist: null };
}

export function reopen(st, session, old, now) {
  if (st) throw new TimerError("Đang có một phiên bấm giờ. Kết thúc hoặc bỏ phiên đó trước.");
  if (session.measured) throw new TimerError(`${session.clip_id} là clip đo: mỗi phiên chỉ bấm giờ một lần theo thiết kế thí nghiệm.`);
  if (!old) throw new TimerError("Phiên này chưa ghi giờ: bấm Bắt đầu.");
  if (now < old.ket_thuc) throw new TimerError("Giờ máy đang trước lần kết thúc trước: kiểm lại đồng hồ máy.");
  // Khoảng giữa hai lần làm tính là nghỉ, nên phút làm = tổng các lần.
  return { ...session, bat_dau: old.bat_dau, pauses: [[old.ket_thuc, sec(now)]], nghi_truoc: old.nghi_giay, lan: (old.lan || 1) + 1, ghi_chu_truoc: old.ghi_chu, assist: old.assist || null };
}

export function pause(st, now) {
  if (isPaused(need(st))) throw new TimerError("Phiên đang nghỉ rồi.");
  return { ...st, pauses: [...st.pauses, [sec(now), null]] };
}

export function resume(st, now) {
  if (!isPaused(need(st))) throw new TimerError("Phiên không ở trạng thái nghỉ.");
  return { ...st, pauses: st.pauses.map(([a, b]) => [a, b ?? sec(now)]) };
}

/** Trả về dòng phiên để lưu. ghi_chu giữ riêng, phần "[lần N]" chỉ thêm khi xuất CSV. */
export function stop(st, { xong, ghi_chu = "" }, now) {
  need(st);
  const note = ghi_chu.split(/\s+/).filter(Boolean).join(" ");
  if (!xong && !note) throw new TimerError("Phiên chưa xong: ghi phần còn lại vào ghi chú.");
  const closed = isPaused(st) ? resume(st, now) : st;
  const { work, pause: rest } = seconds(closed, now);
  return {
    key: st.key, group: !!st.group, clip_id: st.clip_id, dieu_kien: st.dieu_kien, task_name: st.task_name, url: st.url, measured: !!st.measured,
    bat_dau: st.bat_dau, ket_thuc: sec(now), nghi_giay: rest, phut_lam: Math.round(work / 6) / 10, xong: !!xong,
    ghi_chu: [st.ghi_chu_truoc, note].filter(Boolean).join("; "), lan: st.lan || 1, assist: st.assist || null,
  };
}
