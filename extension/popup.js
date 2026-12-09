// Popup (F4): máy chủ và CVAT có chạy không, phiên nào đang bấm giờ.
const COND = { baseline: "gán tay", pilot: "sửa nháp", doi_chung: "đối chứng", hieu_chuan: "hiệu chuẩn" };
const $ = (id) => document.getElementById(id);

const api = (path) =>
  new Promise((resolve) =>
    chrome.runtime.sendMessage({ type: "api", path, method: "GET" }, (r) => resolve(r || { ok: false, error: "offline" })),
  );

function show(id, text, kind) {
  $(id).textContent = text;
  $(id).className = kind || "";
}

function mmss(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

async function refresh() {
  const t = await api("/api/timer");
  if (!t.ok) {
    show("server", "chưa chạy", "bad");
    show("cvat", "không rõ", "dim");
    show("timer", "không rõ", "dim");
    $("help").hidden = false;
    $("open").disabled = $("open-timer").disabled = true;
    return;
  }
  $("help").hidden = true;
  $("open").disabled = $("open-timer").disabled = false;
  show("server", "đang chạy", "good");
  const d = t.data;
  if (d.active) {
    const what = `${d.clip_id} · ${COND[d.dieu_kien] || d.dieu_kien}`;
    show("timer", `${what} — ${mmss(d.work_seconds)}${d.paused ? " (nghỉ)" : ""}`, d.paused ? "dim" : "live");
  } else {
    show("timer", "không có phiên nào", "dim");
  }
  const c = await api("/api/cvat");
  if (c.ok && c.data.ok) show("cvat", `đang chạy${c.data.version ? ` (${c.data.version})` : ""}`, "good");
  else show("cvat", "không kết nối được: bật Docker Desktop và CVAT", "bad");
}

$("open").addEventListener("click", () => chrome.runtime.sendMessage({ type: "open" }));
$("open-timer").addEventListener("click", () => chrome.runtime.sendMessage({ type: "open", hash: "timer" }));
refresh();
setInterval(refresh, 3000);
