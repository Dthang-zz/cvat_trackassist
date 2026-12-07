// Service worker: nơi duy nhất gọi sang `trackassist ui`.
// Trang CVAT (content script) và popup chỉ nhắn tin tới đây; service worker có quyền
// host tới 127.0.0.1:8765 nên không vướng CORS, và máy chủ không phải mở thêm gì.

const SERVER = "http://127.0.0.1:8765";

// Chỉ các API extension cần. Mọi đường khác bị từ chối, kể cả khi trang CVAT bị lạ.
const ROUTES = [
  ["GET", /^\/api\/timer$/],
  ["POST", /^\/api\/timer\/(start|reopen|pause|resume|stop|cancel)$/],
  ["GET", /^\/api\/cvat$/],
  ["GET", /^\/api\/cvat\/job\/\d+(\/result)?$/],
  ["POST", /^\/api\/cvat\/job\/\d+\/sync$/],
  ["GET", /^\/api\/jobs\/\d+$/],
];

function allowed(method, path) {
  return ROUTES.some(([m, re]) => m === method && re.test(path));
}

async function call(method, path, body) {
  if (!allowed(method, path)) return { ok: false, status: 0, error: `Không cho gọi ${method} ${path}` };
  let r;
  try {
    r = await fetch(SERVER + path, {
      method,
      cache: "no-store",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    badge(null);
    return { ok: false, status: 0, error: "offline" };
  }
  let data = null;
  try {
    data = await r.json();
  } catch {
    /* không phải JSON */
  }
  if (r.ok && path.startsWith("/api/timer")) badge(path === "/api/timer" || data?.active !== undefined ? data : { active: false });
  const detail = data && (typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail));
  return { ok: r.ok, status: r.status, data, error: r.ok ? null : detail || `HTTP ${r.status}` };
}

// Huy hiệu trên biểu tượng: số phút đang bấm, "II" khi nghỉ, "!" khi máy chủ tắt.
function badge(timer) {
  if (timer === null) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }
  if (!timer.active) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }
  const min = Math.floor((timer.work_seconds || 0) / 60);
  const over = min >= (timer.limit_minutes || 60);
  chrome.action.setBadgeText({ text: timer.paused ? "II" : `${min}'` });
  chrome.action.setBadgeBackgroundColor({ color: over ? "#c0392b" : timer.paused ? "#56636f" : "#b7791f" });
  chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "api") {
    call(msg.method || "GET", String(msg.path || ""), msg.body).then(reply);
    return true; // trả lời bất đồng bộ
  }
  if (msg?.type === "open") {
    const hash = /^[a-z]+$/.test(msg.hash || "") ? `#${msg.hash}` : "";
    chrome.tabs.create({ url: `${SERVER}/${hash}` });
    reply({ ok: true });
  }
  return false;
});

// Giữ huy hiệu đúng cả khi không mở trang CVAT nào.
function schedule() {
  chrome.alarms.create("timer", { periodInMinutes: 1 });
  call("GET", "/api/timer");
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "timer") call("GET", "/api/timer");
});
