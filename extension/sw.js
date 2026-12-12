// Service worker: giữ đồng hồ và dữ liệu phiên. Không gọi máy chủ nào.
import { createApi } from "./core/session.js";

const store = {
  get: async (k) => (await chrome.storage.local.get(k))[k],
  set: (k, v) => chrome.storage.local.set({ [k]: v }),
  remove: (k) => chrome.storage.local.remove(k),
};
const handle = createApi(store);

// Huy hiệu trên biểu tượng: số phút đang bấm, "II" khi nghỉ.
async function badge() {
  const { data: t } = await handle("timer");
  if (!t?.active) return chrome.action.setBadgeText({ text: "" });
  const min = Math.floor(t.work_seconds / 60);
  chrome.action.setBadgeText({ text: t.paused ? "II" : `${min}'` });
  chrome.action.setBadgeBackgroundColor({ color: min >= t.limit_minutes ? "#c0392b" : t.paused ? "#56636f" : "#1b2733" });
  chrome.action.setBadgeTextColor({ color: "#ffffff" });
}

// Trang CVAT chỉ được gọi các lệnh này; xoá phiên, nạp GT chỉ có ở trang của extension.
const FROM_PAGE = new Set(["timer", "job", "start", "reopen", "pause", "resume", "cancel", "stop", "recount", "review", "ai/plan", "ai/scan", "ai/set", "ai/accept", "ai/snap", "ai/used"]);

// Trang ẩn chạy model. Trang CVAT nhắn "model-open" rồi mới gửi ảnh thẳng cho nó.
let opening = null;
async function openModel() {
  if (await chrome.offscreen.hasDocument()) return;
  opening ??= chrome.offscreen
    .createDocument({ url: "offscreen.html", reasons: ["WORKERS"], justification: "Chạy model nhận diện vật trên máy này bằng GPU." })
    .finally(() => (opening = null));
  await opening;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const own = sender.url?.startsWith(chrome.runtime.getURL(""));
  if (msg?.type === "api") {
    if (!own && !FROM_PAGE.has(msg.path)) reply({ ok: false, error: "Không cho gọi lệnh này từ trang CVAT." });
    else handle(msg.path, msg.body).then(reply);
    return true;
  }
  if (msg?.type === "model-open") {
    openModel().then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === "css") {
    fetch(chrome.runtime.getURL("panel.css")).then((r) => r.text()).then(reply);
    return true;
  }
  if (msg?.type === "history") chrome.tabs.create({ url: chrome.runtime.getURL("history.html") });
  return false;
});

chrome.storage.onChanged.addListener((c) => c.timer && badge());
chrome.alarms.onAlarm.addListener(badge);
function schedule() {
  chrome.alarms.create("badge", { periodInMinutes: 1 });
  badge();
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
