// Popup: phiên đang bấm giờ, và bật extension cho trang CVAT không phải localhost.
import { api, el, hms, num } from "./page.js";

const $ = (id) => document.getElementById(id);
const PANEL = ["assist.js", "content.js"];
const DEFAULT = /^http:\/\/(localhost|127\.0\.0\.1):8080$/;

async function showTimer() {
  const t = (await api("timer")).data;
  const at = Date.now();
  if (!t?.active) {
    $("timer").replaceChildren(el("p", { text: "Không có phiên nào đang bấm giờ." }));
    return;
  }
  const clock = el("p", { class: `digits${t.paused ? " paused" : ""}` });
  const draw = () => (clock.textContent = hms(t.work_seconds + (t.paused ? 0 : (Date.now() - at) / 1000)));
  draw();
  setInterval(draw, 1000);
  const toggle = el("button", { type: "button", class: "btn", text: t.paused ? "Làm tiếp" : "Nghỉ" });
  toggle.addEventListener("click", async () => {
    await api(t.paused ? "resume" : "pause");
    location.reload();
  });
  const open = el("button", { type: "button", class: "btn primary", text: "Mở job" });
  open.addEventListener("click", () => chrome.tabs.create({ url: t.url }));
  $("timer").replaceChildren(el("p", { class: "strong", text: t.task_name }), clock, el("p", { class: "row" }, open, toggle), el("p", { class: "note", text: "Kết thúc phiên ở bảng trên trang job, để đếm được thao tác." }));
}

async function showSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url = null;
  try {
    url = new URL(tab?.url);
  } catch {
    /* trang của trình duyệt */
  }
  if (!url || !/^https?:$/.test(url.protocol)) return;
  const pattern = `${url.protocol}//${url.hostname}/*`;
  const id = `site-${url.hostname}`;
  if (DEFAULT.test(url.origin)) return;
  const on = (await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length > 0;
  const btn = el("button", { type: "button", class: "btn", text: on ? `Tắt trên ${url.hostname}` : `Dùng trên ${url.hostname}` });
  btn.addEventListener("click", async () => {
    if (on) {
      const all = await chrome.scripting.getRegisteredContentScripts();
      await chrome.scripting.unregisterContentScripts({ ids: all.map((x) => x.id).filter((x) => x === id || x === `${id}-page`) });
      await chrome.permissions.remove({ origins: [pattern] });
    } else {
      if (!(await chrome.permissions.request({ origins: [pattern] }))) return;
      await chrome.scripting.registerContentScripts([
        { id, matches: [pattern], js: PANEL, runAt: "document_idle" },
        { id: `${id}-page`, matches: [pattern], js: ["bridge.js"], runAt: "document_idle", world: "MAIN" },
      ]);
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"], world: "MAIN" });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: PANEL });
    }
    close();
  });
  $("site").replaceChildren(el("p", { class: "note", text: on ? "Bảng trackassist đang bật ở trang này." : "Nếu đây là CVAT của bạn, bật để hiện bảng trackassist trên job." }), el("p", { class: "row" }, btn));
}

$("history").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("history.html") }));
showTimer();
showSite();
