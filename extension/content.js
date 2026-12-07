// Bảng nổi trên trang job CVAT: nhận diện phiên (F1), bấm giờ (F2), chỗ QC (F3), kết quả sau phiên (F5).
// Không sửa gì trên CVAT ngoài việc gõ số vào ô frame khi người dùng bấm một chỗ QC.
// Mọi trạng thái thật nằm ở `trackassist ui`; bảng chỉ hiển thị và gửi lệnh qua service worker.

(() => {
  if (window.__trackassistPanel) return;
  window.__trackassistPanel = true;

  const JOB_PATH = /^\/tasks\/(\d+)\/jobs\/(\d+)\/?$/;
  const COND = { baseline: "gán tay", pilot: "sửa nháp", doi_chung: "đối chứng", hieu_chuan: "hiệu chuẩn", nhap: "bản nháp" };
  const RULE = {
    box_nhay: "Box nhảy",
    noi_id: "Máy nối ID",
    chong_track: "Chồng track",
    khuat_dai: "Vắng lâu",
    doi_lop: "Lớp không chắc",
    diem_thap: "Điểm thấp",
    lap_khoang: "Máy lấp khoảng",
    track_ngan: "Track ngắn",
    bat_dau_giua_anh: "Bắt đầu giữa ảnh",
    ket_thuc_giua_anh: "Dừng giữa ảnh",
    rider: "Rider",
  };
  const SEV = { cao: "Cao", vua: "Vừa", thap: "Thấp" };

  const S = {
    jobId: null,
    taskId: null,
    info: null, // trả lời của /api/cvat/job/{id}
    infoError: null, // "offline" | "notours" | chuỗi lỗi
    timer: null,
    timerAt: 0,
    busy: false,
    error: "",
    stopForm: false,
    stopDone: true,
    stopNote: "",
    lastStop: null, // dòng timesheet vừa ghi + việc đồng bộ
    syncJob: null,
    jumpFail: null, // frame không nhảy được bằng ô frame
    seen: new Set(),
    hideSeen: false,
    collapsed: false,
    pos: null,
    activeRow: null,
  };

  // ------------------------------------------------------------------ gọi máy chủ

  function api(path, method = "GET", body) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "api", path, method, body }, (r) => {
          if (chrome.runtime.lastError || !r) resolve({ ok: false, status: 0, error: "offline" });
          else resolve(r);
        });
      } catch {
        resolve({ ok: false, status: -1, error: "Extension vừa được nạp lại: tải lại trang này (F5)." });
      }
    });
  }

  function openUi(hash) {
    try {
      chrome.runtime.sendMessage({ type: "open", hash });
    } catch {
      /* extension đã nạp lại */
    }
  }

  const store = {
    async get(key, fallback) {
      try {
        const v = await chrome.storage.local.get(key);
        return v[key] ?? fallback;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        chrome.storage.local.set({ [key]: value });
      } catch {
        /* bỏ qua */
      }
    },
  };

  // ------------------------------------------------------------------ dựng DOM

  const host = document.createElement("div");
  host.id = "trackassist-panel-host";
  host.style.cssText = "all: initial; position: fixed; z-index: 2147483000;";
  const root = host.attachShadow({ mode: "open" });
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = chrome.runtime.getURL("panel.css");
  const panel = document.createElement("section");
  panel.className = "ta";
  panel.setAttribute("aria-label", "trackassist");
  root.append(css, panel);
  // Phím gõ trong bảng (ghi chú, Enter trên một chỗ QC) không được lọt ra thành phím tắt của CVAT.
  for (const ev of ["keydown", "keypress", "keyup"]) panel.addEventListener(ev, (e) => e.stopPropagation());

  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  const clockEls = new Set();

  function workSeconds() {
    const t = S.timer;
    if (!t?.active) return 0;
    const extra = t.paused ? 0 : (Date.now() - S.timerAt) / 1000;
    return (t.work_seconds || 0) + extra;
  }

  function fmt(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function sessionLabel(info) {
    return `${info.clip_id} · ${COND[info.condition] || info.condition}`;
  }

  function mine() {
    const t = S.timer, i = S.info;
    return !!(t?.active && i && t.clip_id === i.clip_id && t.dieu_kien === i.condition);
  }

  // ------------------------------------------------------------------ vẽ bảng

  let lastSig = "";

  function signature() {
    const t = S.timer;
    return JSON.stringify([
      S.jobId, S.info, S.infoError, S.busy, S.error, S.stopForm, S.lastStop, S.syncJob?.status, S.jumpFail,
      [...S.seen], S.hideSeen, S.collapsed,
      t ? [t.active, t.clip_id, t.dieu_kien, t.paused] : null,
    ]);
  }

  function render(force = false) {
    if (!S.jobId) {
      host.remove();
      return;
    }
    if (!host.isConnected) document.documentElement.append(host);
    placeHost();
    const sig = signature();
    if (!force && sig === lastSig) return;
    lastSig = sig;
    clockEls.clear();
    const small = S.collapsed || S.infoError === "notours";
    panel.replaceChildren(header(), ...(small ? [] : body()));
    panel.classList.toggle("collapsed", small);
    tick();
  }

  function header() {
    const i = S.info;
    const live = S.timer?.active;
    const clock = live && mine() ? h("span", { class: `pill clock${S.timer.paused ? " paused" : ""}` }) : null;
    if (clock) clockEls.add(clock);
    return h(
      "header",
      { class: "head", onpointerdown: startDrag, title: "Kéo để dời bảng" },
      h("span", { class: "brand", text: "trackassist" }),
      i ? h("span", { class: `pill${i.measured ? " measured" : ""}`, text: sessionLabel(i) }) : null,
      S.infoError === "notours" ? h("span", { class: "pill dim", text: "job ngoài tool", title: "Job này không do trackassist đẩy lên" }) : null,
      clock,
      S.infoError === "notours" ? null : h("button", {
        class: "icon",
        type: "button",
        title: S.collapsed ? "Mở bảng" : "Thu gọn",
        "aria-label": S.collapsed ? "Mở bảng" : "Thu gọn",
        text: S.collapsed ? "▴" : "▾",
        onpointerdown: (e) => e.stopPropagation(),
        onclick: () => {
          S.collapsed = !S.collapsed;
          store.set("collapsed", S.collapsed);
          render();
        },
      }),
    );
  }

  function body() {
    if (S.infoError === "offline") {
      return [
        note("Chưa kết nối được trackassist ui (127.0.0.1:8765).", "warn"),
        h("p", { class: "hint" }, "Mở terminal ở thư mục repo và chạy ", h("code", { text: "trackassist ui" }), "."),
        h("div", { class: "row" }, button("Thử lại", () => loadJob(true))),
      ];
    }
    if (S.infoError === "notours") {
      return [note("Job này không do trackassist đẩy lên (hoặc thuộc cấu hình khác đang chạy).", "muted")];
    }
    if (S.infoError) return [note(S.infoError, "err")];
    if (!S.info) return [note("Đang đọc job…", "muted")];
    const i = S.info;
    if (!i.extension_allowed) {
      return [
        note(`${i.clip_id} là clip đo. Extension tạm tắt trên clip đo tới hết giai đoạn thí nghiệm.`, "warn"),
        h("p", { class: "hint", text: "Bấm giờ và xem chỗ QC trên trang trackassist ui như quy trình đã chốt." }),
        h("div", { class: "row" }, button("Mở trackassist ui", () => openUi("timer"))),
      ];
    }
    return [timerBlock(), S.error ? note(S.error, "err") : null, reviewBlock()].filter(Boolean);
  }

  function note(text, kind) {
    return h("p", { class: `note ${kind}`, role: kind === "err" ? "alert" : null, text });
  }

  function button(label, onclick, kind = "", extra = {}) {
    return h("button", { type: "button", class: `btn ${kind}`, disabled: S.busy, onclick, ...extra, text: label });
  }

  function timerBlock() {
    const i = S.info, t = S.timer;
    const box = h("div", { class: "block" }, h("h3", { text: "Bấm giờ" }));
    if (S.lastStop && !t?.active) box.append(...stopResult());
    if (!i.can_time) {
      box.append(h("p", { class: "hint", text: i.condition === "nhap" ? "Bản nháp tự do của dữ liệu tự thêm: không bấm giờ." : "Phiên này không bấm giờ được." }));
      return box;
    }
    if (!t) {
      box.append(note("Đang đọc đồng hồ…", "muted"));
      return box;
    }
    if (!t.active) {
      box.append(
        h("p", { class: "hint", text: "Bấm khi ảnh của job đã tải xong. Đồng hồ nằm ở máy chủ: đóng tab không mất giờ." }),
        h("div", { class: "row" }, button(`Bắt đầu: ${sessionLabel(i)}`, start, "primary")),
      );
      return box;
    }
    if (!mine()) {
      box.append(
        note(`Đang bấm giờ phiên ${t.clip_id} · ${COND[t.dieu_kien] || t.dieu_kien} ở job khác. Kết thúc phiên đó trước.`, "warn"),
        h("div", { class: "row" }, button("Mở tab Bấm giờ", () => openUi("timer"))),
      );
      return box;
    }
    const big = h("div", { class: `bigclock${t.paused ? " paused" : ""}` });
    clockEls.add(big);
    box.append(
      big,
      h("p", { class: "hint", text: `${t.paused ? "Đang nghỉ, không tính giờ." : "Đang tính giờ làm."} Tối đa ${t.limit_minutes || 60} phút một phiên.` }),
    );
    if (S.stopForm) {
      box.append(stopForm());
      return box;
    }
    box.append(
      h(
        "div",
        { class: "row" },
        t.paused ? button("Làm tiếp", () => timerAct("/api/timer/resume"), "primary") : button("Nghỉ", () => timerAct("/api/timer/pause")),
        button("Kết thúc…", () => {
          S.stopForm = true;
          S.stopDone = true;
          S.stopNote = "";
          render();
        }, "primary"),
        button("Bỏ phiên", cancel, "ghost"),
      ),
    );
    return box;
  }

  function stopForm() {
    const done = h("input", { type: "checkbox", id: "ta-done" });
    done.checked = S.stopDone;
    const area = h("textarea", { id: "ta-note", rows: "2", placeholder: "Phần còn lại, vd: track 7–9 ở frame 30–49" });
    area.value = S.stopNote;
    area.addEventListener("input", () => (S.stopNote = area.value));
    area.addEventListener("keydown", (e) => e.stopPropagation()); // phím gõ không thành phím tắt CVAT
    done.addEventListener("change", () => (S.stopDone = done.checked));
    return h(
      "div",
      { class: "form" },
      note("Save trên CVAT (Ctrl+S) trước khi kết thúc: tool kéo bản đã lưu về để chấm.", "warn"),
      h("label", { class: "check", for: "ta-done" }, done, " Đã gán xong cả clip"),
      h("label", { class: "field", for: "ta-note" }, "Ghi chú (bắt buộc nếu chưa xong)", area),
      h(
        "div",
        { class: "row" },
        button("Ghi vào timesheet", stop, "primary"),
        button("Quay lại", () => {
          S.stopForm = false;
          render();
        }, "ghost"),
      ),
    );
  }

  function stopResult() {
    const r = S.lastStop;
    const out = [note(`Đã ghi ${r.phut_lam} phút làm của ${r.clip_id} · ${COND[r.dieu_kien] || r.dieu_kien} vào timesheet.`, "ok")];
    if (r.sync?.skipped) out.push(h("p", { class: "hint", text: r.sync.skipped }));
    const j = S.syncJob;
    if (j) {
      const text = { running: "Đang kéo bản đã sửa về và chấm…", ok: "Đã kéo bản đã sửa về và chấm xong.", error: "Kéo về hoặc chấm bị lỗi: xem nhật ký ở trackassist ui." }[j.status];
      out.push(note(text || j.status, j.status === "error" ? "err" : j.status === "ok" ? "ok" : "muted"));
    }
    out.push(
      h(
        "div",
        { class: "row" },
        button("Xem tab Kết quả", () => openUi("results")),
        button("Ẩn", () => {
          S.lastStop = null;
          S.syncJob = null;
          render();
        }, "ghost"),
      ),
    );
    return out;
  }

  function rowKey(r) {
    return `${r.track_id}|${r.frame_start}|${r.frame_end}|${r.rule}`;
  }

  function reviewBlock() {
    const rows = S.info.review;
    if (!rows) return null;
    const box = h("div", { class: "block" });
    const nSeen = rows.filter((r) => S.seen.has(rowKey(r))).length;
    const hide = h("input", { type: "checkbox", id: "ta-hide" });
    hide.checked = S.hideSeen;
    hide.addEventListener("change", () => {
      S.hideSeen = hide.checked;
      store.set("hideSeen", S.hideSeen);
      render();
    });
    box.append(
      h("h3", {}, "Chỗ QC cần soát ", h("span", { class: "count", text: `${nSeen}/${rows.length} đã xem` })),
      rows.length ? h("label", { class: "check small", for: "ta-hide" }, hide, " Ẩn chỗ đã xem") : h("p", { class: "hint", text: "Máy không báo chỗ nào." }),
    );
    if (S.jumpFail != null) {
      box.append(
        note(`Không gõ được vào ô frame của CVAT. Save (Ctrl+S) rồi mở lại job ở frame ${S.jumpFail}.`, "warn"),
        h("div", { class: "row" }, button(`Mở lại ở frame ${S.jumpFail}`, () => reloadAt(S.jumpFail)), button("Bỏ qua", () => {
          S.jumpFail = null;
          render();
        }, "ghost")),
      );
    }
    const list = h("ol", { class: "qc" });
    for (const r of rows) {
      const key = rowKey(r);
      const seen = S.seen.has(key);
      if (seen && S.hideSeen) continue;
      const f0 = Number(r.frame_start), f1 = Number(r.frame_end);
      const frames = f0 === f1 ? `frame ${f0}` : `frame ${f0}–${f1}`;
      const mark = h("input", { type: "checkbox", title: "Đánh dấu đã xem", "aria-label": "Đã xem" });
      mark.checked = seen;
      mark.addEventListener("click", (e) => e.stopPropagation());
      mark.addEventListener("change", () => {
        mark.checked ? S.seen.add(key) : S.seen.delete(key);
        store.set(`seen:${S.info.task_name}`, [...S.seen]);
        render();
      });
      const li = h(
        "li",
        {
          class: `sev-${r.severity}${seen ? " seen" : ""}${S.activeRow === key ? " active" : ""}`,
          "data-f0": f0,
          "data-f1": f1,
          tabindex: "0",
          title: `Bấm để tới frame ${f0}`,
          onclick: () => {
            S.activeRow = key;
            jumpTo(f0);
            render(true);
          },
          onkeydown: (e) => {
            e.stopPropagation();
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              S.activeRow = key;
              jumpTo(f0);
              render(true);
            }
          },
        },
        h("span", { class: "sev", text: SEV[r.severity] || r.severity }),
        h("span", { class: "what" }, h("b", { text: `#${r.track_id} ${r.label}` }), ` · ${RULE[r.rule] || r.rule} · ${frames}`, h("small", { text: r.message })),
        mark,
      );
      list.append(li);
    }
    box.append(list);
    return box;
  }

  function tick() {
    const sec = workSeconds();
    const over = S.timer?.active && sec / 60 >= (S.timer.limit_minutes || 60);
    for (const el of clockEls) {
      el.textContent = fmt(sec);
      el.classList.toggle("over", !!over);
    }
    // Tô các chỗ QC nằm ở frame CVAT đang mở.
    const cur = currentFrame();
    for (const li of panel.querySelectorAll("li[data-f0]")) {
      li.classList.toggle("here", cur != null && cur >= +li.dataset.f0 && cur <= +li.dataset.f1);
    }
  }

  // ------------------------------------------------------------------ frame CVAT

  function frameInput() {
    return document.querySelector(".cvat-player-frame-selector input");
  }

  function currentFrame() {
    const v = frameInput()?.value;
    return v === undefined || v === "" ? null : Number(v);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Gõ số vào ô frame của CVAT như người dùng: đặt giá trị, chờ React nhận, rồi Enter.
  async function jumpTo(frame) {
    S.jumpFail = null;
    const input = frameInput();
    if (!input || input.disabled) {
      S.jumpFail = frame;
      render();
      return;
    }
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    input.focus();
    setValue.call(input, String(frame));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(60);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    await sleep(60);
    input.blur();
    await sleep(700);
    if (currentFrame() !== frame) {
      S.jumpFail = frame;
      render();
    }
  }

  function reloadAt(frame) {
    const url = new URL(location.href);
    url.searchParams.set("frame", String(frame));
    location.assign(url.toString());
  }

  // ------------------------------------------------------------------ thao tác bấm giờ

  async function act(path, body) {
    S.busy = true;
    S.error = "";
    render();
    const r = await api(path, "POST", body);
    S.busy = false;
    if (!r.ok) {
      S.error = r.error === "offline" ? "Mất kết nối trackassist ui." : r.error;
      render();
      return null;
    }
    return r.data;
  }

  async function timerAct(path) {
    const st = await act(path);
    if (st) setTimer(st);
    render();
  }

  async function start() {
    S.lastStop = null;
    S.syncJob = null;
    const st = await act("/api/timer/start", { clip_id: S.info.clip_id, dieu_kien: S.info.condition });
    if (st) setTimer(st);
    if (st?.warning) S.error = st.warning;
    render();
  }

  async function stop() {
    if (!S.stopDone && !S.stopNote.trim()) {
      S.error = "Phiên chưa xong: ghi phần còn lại vào ghi chú.";
      render();
      return;
    }
    const row = await act("/api/timer/stop", { xong: S.stopDone, ghi_chu: S.stopNote });
    if (!row) return;
    S.stopForm = false;
    S.lastStop = row;
    S.syncJob = row.sync?.job || null;
    setTimer({ active: false, limit_minutes: S.timer?.limit_minutes });
    render();
    if (S.syncJob) followSync(S.syncJob.id);
  }

  async function cancel() {
    if (!confirm("Bỏ phiên bấm giờ này? Không ghi gì vào timesheet.")) return;
    const st = await act("/api/timer/cancel");
    if (st) setTimer(st);
    S.stopForm = false;
    render();
  }

  async function followSync(id) {
    for (let n = 0; n < 300 && S.syncJob?.id === id; n++) {
      await sleep(2000);
      const r = await api(`/api/jobs/${id}`);
      if (!r.ok) return;
      S.syncJob = r.data;
      render();
      if (r.data.status !== "running") return;
    }
  }

  function setTimer(t) {
    S.timer = t;
    S.timerAt = Date.now();
  }

  async function pollTimer() {
    const r = await api("/api/timer");
    if (r.ok) {
      setTimer(r.data);
      if (S.infoError === "offline") loadJob(true);
    } else if (r.error === "offline" || r.status <= 0) {
      S.infoError = r.status === -1 ? r.error : "offline";
    }
    render();
  }

  // ------------------------------------------------------------------ theo dõi trang

  async function loadJob(force = false) {
    const m = location.pathname.match(JOB_PATH);
    const jobId = m ? Number(m[2]) : null;
    if (!force && jobId === S.jobId) return;
    Object.assign(S, { jobId, taskId: m ? Number(m[1]) : null, info: null, infoError: null, error: "", stopForm: false, jumpFail: null, activeRow: null });
    if (!jobId) {
      render();
      return;
    }
    render();
    const r = await api(`/api/cvat/job/${jobId}`);
    if (S.jobId !== jobId) return; // đã sang job khác trong lúc chờ
    if (r.ok) {
      S.info = r.data;
      S.seen = new Set(await store.get(`seen:${r.data.task_name}`, []));
      if (S.info.extension_allowed) pollTimer();
    } else if (r.status === 404) {
      S.infoError = "notours"; // job ngoài tool: chỉ hiện một nhãn nhỏ
    } else {
      S.infoError = r.error === "offline" ? "offline" : r.error;
    }
    render();
  }

  // ------------------------------------------------------------------ kéo bảng

  function placeHost() {
    if (S.pos) {
      const w = host.offsetWidth || 340, hh = host.offsetHeight || 40;
      const x = Math.min(Math.max(0, S.pos.x), Math.max(0, innerWidth - w));
      const y = Math.min(Math.max(0, S.pos.y), Math.max(0, innerHeight - hh));
      Object.assign(host.style, { left: `${x}px`, top: `${y}px`, right: "auto", bottom: "auto" });
    } else {
      Object.assign(host.style, { left: "64px", bottom: "16px", top: "auto", right: "auto" });
    }
  }

  function startDrag(e) {
    if (e.button !== 0) return;
    const r = host.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev) => {
      S.pos = { x: ev.clientX - dx, y: ev.clientY - dy };
      placeHost();
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      if (S.pos) store.set("pos", S.pos);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    e.preventDefault();
  }

  addEventListener("resize", () => S.jobId && placeHost());

  // ------------------------------------------------------------------ chạy

  (async () => {
    S.pos = await store.get("pos", null);
    S.collapsed = await store.get("collapsed", false);
    S.hideSeen = await store.get("hideSeen", false);
    loadJob();
    setInterval(() => loadJob(), 1000); // CVAT là trang một-trang: URL đổi mà không tải lại
    setInterval(tick, 1000);
    setInterval(() => {
      if (document.hidden || !S.jobId) return;
      if (S.info?.extension_allowed) pollTimer();
      else if (S.infoError === "offline") loadJob(true); // tự nối lại khi bật trackassist ui
    }, 5000);
  })();
})();
