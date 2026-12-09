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
    lastStop: null, // dòng timesheet vừa ghi
    syncJob: null, // việc kéo về + chấm đang theo dõi
    result: null, // dòng kết quả của phiên (/api/cvat/job/{id}/result)
    targets: null,
    resultError: "",
    hist: [], // các lần chấm của phiên, mới nhất trước (lưu trong trình duyệt theo task)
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
  const liveEls = new Set(); // [phần tử, hàm cập nhật]: các ô thời gian đổi mỗi giây

  function liveEl(el, fn) {
    liveEls.add([el, fn]);
    return el;
  }

  function pauseSeconds() {
    const t = S.timer;
    if (!t?.active) return 0;
    const extra = t.paused ? (Date.now() - S.timerAt) / 1000 : 0;
    return (t.pause_seconds || 0) + extra;
  }

  const hms = (s) => String(s || "").slice(11, 19) || "—"; // "2026-12-09 20:08:15" → "20:08:15"
  const nowHms = () => new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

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
      S.result, S.resultError, S.hist,
      [...S.seen], S.hideSeen, S.collapsed,
      t ? [t.active, t.clip_id, t.dieu_kien, t.paused, t.bat_dau, t.n_pauses, t.lan] : null,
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
    liveEls.clear();
    const small = S.collapsed || S.infoError === "notours";
    panel.replaceChildren(header(), ...(small ? [] : body()));
    panel.classList.toggle("collapsed", small);
    tick();
  }

  function header() {
    const i = S.info;
    const live = S.timer?.active;
    const other = live && !mine();
    const clock = live
      ? h("span", {
          class: `pill clock${S.timer.paused ? " paused" : ""}${other ? " other" : ""}`,
          title: other ? `Đang bấm giờ ${S.timer.clip_id} · ${COND[S.timer.dieu_kien] || S.timer.dieu_kien} ở job khác` : "Giờ làm của phiên này",
        })
      : null;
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
        note(`${i.clip_id} là clip đo và máy chủ đang chặn extension trên clip đo (ui.extension_thu: true trong cấu hình). Đặt false rồi chạy lại trackassist ui để dùng.`, "warn"),
        h("p", { class: "hint", text: "Bấm giờ và xem chỗ QC trên trang trackassist ui như quy trình đã chốt." }),
        h("div", { class: "row" }, button("Mở trackassist ui", () => openUi("timer"))),
      ];
    }
    return [timerBlock(), S.error ? note(S.error, "err") : null, resultBlock(), reviewBlock()].filter(Boolean);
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
      const done = S.result?.minutes; // phiên đã có dòng timesheet
      if (done != null && !i.measured) {
        box.append(
          h("p", { class: "hint", text: `Phiên đã ghi ${num(done, 1)} phút${S.result.xong === false ? " (chưa xong)" : ""}. Sửa tiếp: đồng hồ chạy tiếp từ ${num(done, 1)} phút, thời gian giữa hai lần không tính; kết thúc xong tool kéo về và chấm lại.` }),
          h("div", { class: "row" }, button("Sửa tiếp", reopen, "primary")),
        );
      } else if (done != null) {
        box.append(h("p", { class: "hint", text: `Phiên đã ghi ${num(done, 1)} phút. Clip đo chỉ bấm giờ một lần.` }));
      } else {
        box.append(
          h("p", { class: "hint", text: "Bấm khi ảnh của job đã tải xong. Đồng hồ nằm ở máy chủ: đóng tab không mất giờ." }),
          h("div", { class: "row" }, button(`Bắt đầu: ${sessionLabel(i)}`, start, "primary")),
        );
      }
      return box;
    }
    if (!mine()) {
      box.append(
        note(`Đang bấm giờ phiên ${t.clip_id} · ${COND[t.dieu_kien] || t.dieu_kien} ở job khác. Kết thúc phiên đó trước.`, "warn"),
        (() => {
          const c = h("b", { class: "num" });
          clockEls.add(c);
          return h("p", { class: "hint" }, `Phiên đó bắt đầu ${hms(t.bat_dau)}, đã làm `, c, t.paused ? " (đang nghỉ)." : ".");
        })(),
        h("div", { class: "row" }, button("Mở tab Bấm giờ", () => openUi("timer"))),
      );
      return box;
    }
    const big = h("div", { class: `bigclock${t.paused ? " paused" : ""}` });
    clockEls.add(big);
    box.append(
      big,
      timeDetails(),
      h("p", { class: "hint", text: `${t.lan > 1 ? `Lần sửa thứ ${t.lan}, giờ cộng dồn. ` : ""}${t.paused ? "Đang nghỉ, không tính giờ." : "Đang tính giờ làm."} Tối đa ${t.limit_minutes || 60} phút một phiên.` }),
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

  // Thanh tiến độ tới giới hạn phút và bảng giờ: bắt đầu, nghỉ, còn lại, giờ hiện tại.
  function timeDetails() {
    const t = S.timer, limit = (t.limit_minutes || 60) * 60;
    const bar = liveEl(h("div", { class: "tbar", role: "progressbar", "aria-label": "Giờ làm so với giới hạn" }, h("i")), (el) => {
      const p = workSeconds() / limit;
      el.firstChild.style.width = `${Math.min(1, p) * 100}%`;
      el.classList.toggle("near", p >= 0.8 && p < 1);
      el.classList.toggle("over", p >= 1);
      el.setAttribute("aria-valuenow", String(Math.round(p * 100)));
    });
    const dd = (fn) => liveEl(h("dd"), fn);
    return h(
      "div",
      { class: "times" },
      bar,
      h(
        "dl",
        { class: "tgrid" },
        h("dt", { text: t.lan > 1 ? "Bắt đầu lần này" : "Bắt đầu" }),
        h("dd", { text: hms(t.bat_dau) }),
        h("dt", { text: "Bây giờ" }),
        dd((el) => (el.textContent = nowHms())),
        h("dt", { text: "Nghỉ" }),
        dd((el) => (el.textContent = `${fmt(pauseSeconds())}${t.n_pauses ? ` · ${t.n_pauses} lần` : ""}`)),
        h("dt", { text: "Còn lại" }),
        dd((el) => {
          const left = limit - workSeconds();
          el.textContent = left >= 0 ? `${fmt(left)} / ${t.limit_minutes || 60}'` : `quá ${fmt(-left)}`;
          el.classList.toggle("bad", left < 0);
        }),
      ),
    );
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
    const what = r.lan > 1 ? `tổng ${num(r.phut_lam, 1)} phút sau ${r.lan} lần làm` : `${num(r.phut_lam, 1)} phút làm`;
    const out = [note(`Đã ghi ${what} của ${r.clip_id} · ${COND[r.dieu_kien] || r.dieu_kien} vào timesheet. Kết quả mới ở mục bên dưới.`, "ok")];
    if (r.sync?.skipped) out.push(h("p", { class: "hint", text: r.sync.skipped }));
    out.push(h("div", { class: "row" }, button("Ẩn", () => {
      S.lastStop = null;
      render();
    }, "ghost")));
    return out;
  }

  // ------------------------------------------------------------------ kết quả phiên

  const num = (v, d = 3) => (v == null ? "—" : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const pct = (v) => (v == null ? "—" : `${Math.round(v * 100)}%`);
  const signed = (v, d = 3) => (v == null ? "—" : `${v > 0 ? "+" : ""}${num(v, d)}`);
  const EDIT = { kf_added: "thêm keyframe", kf_changed: "sửa keyframe", kf_removed: "bỏ keyframe", tracks_added: "thêm track", tracks_deleted: "xoá track", id_merges: "nối ID", id_splits: "tách ID", label_changes: "đổi nhãn", tracks_created: "track", keyframes: "keyframe" };
  // Chỉ số chất lượng: [khoá, tên, số lẻ, cao hơn là tốt?]
  const QUAL = [["mota", "MOTA", 3, true], ["idf1", "IDF1", 3, true], ["iou_mean", "IoU TB", 3, true], ["num_switches", "IDSW", 0, false], ["num_false_positives", "Thừa", 0, false], ["num_misses", "Sót", 0, false], ["label_acc", "Đúng nhãn", 3, true]];

  function tile(value, label, sub) {
    return h("div", { class: "tile" }, h("b", { text: value }), h("span", { text: label }), sub ? h("small", { text: sub }) : null);
  }

  function good(delta, higher) {
    if (delta == null || delta === 0) return "";
    return (delta > 0) === higher ? "up" : "down";
  }

  function syncNote() {
    const j = S.syncJob;
    const text = { running: "Đang kéo bản đã sửa về và chấm…", ok: "Đã kéo về và chấm xong.", error: "Kéo về hoặc chấm bị lỗi: xem nhật ký ở trackassist ui (CVAT có đang chạy không?)." }[j.status];
    return note(text || j.status, j.status === "error" ? "err" : j.status === "ok" ? "ok" : "muted");
  }

  function resultBlock() {
    const i = S.info, r = S.result;
    const when = r?.danh_gia_luc ? `chấm lúc ${r.danh_gia_luc.slice(11, 16)} ${r.danh_gia_luc.slice(8, 10)}/${r.danh_gia_luc.slice(5, 7)}` : "";
    const box = h("div", { class: "block result" }, h("h3", {}, "Kết quả phiên ", when ? h("span", { class: "count", text: when }) : null));
    if (S.syncJob) box.append(syncNote());
    if (S.resultError) box.append(note(S.resultError, "err"));
    if (!r || !r.co_danh_gia) {
      const why = mine()
        ? "Đang bấm giờ. Bấm Kết thúc: tool tự kéo bản đã sửa về và chấm."
        : i.can_time
          ? "Chưa chấm. Kết thúc phiên bấm giờ để tool tự kéo về và chấm, hoặc Save trên CVAT rồi bấm Kéo về và chấm."
          : "Chưa chấm. Save trên CVAT (Ctrl+S) rồi bấm Kéo về và chấm.";
      if (S.syncJob?.status !== "running") box.append(h("p", { class: "hint", text: why }));
    } else {
      box.append(resultBody(r));
    }
    if (S.hist.length >= 2) box.append(historyBlock());
    const syncing = S.syncJob?.status === "running";
    box.append(
      h(
        "div",
        { class: "row" },
        button(syncing ? "Đang chấm…" : r?.co_danh_gia ? "Kéo về và chấm lại" : "Kéo về và chấm", syncNow, r?.co_danh_gia ? "" : "primary", {
          disabled: S.busy || syncing || mine(),
          title: mine() ? "Phiên đang bấm giờ: bấm Kết thúc để kéo về và chấm" : "Kéo bản đã Save mới nhất từ CVAT về rồi chấm lại",
        }),
        button("Tab Kết quả", () => openUi("results"), "ghost"),
      ),
    );
    return box;
  }

  function resultBody(r) {
    const wrap = h("div");
    const tiles = h("div", { class: "tiles" });
    if (r.minutes != null) tiles.append(tile(num(r.minutes, 1), "phút làm", r.xong === false ? "chưa xong" : r.xong ? "đã xong" : ""));
    tiles.append(tile(r.edits_total == null ? "—" : num(r.edits_total, 0), "thao tác"));
    if (r.kf_kept_ratio != null && r.dieu_kien !== "baseline") tiles.append(tile(pct(r.kf_kept_ratio), "keyframe nháp giữ nguyên"));
    wrap.append(tiles);
    const parts = Object.entries(r.edits || {}).filter(([k, v]) => v && EDIT[k] && k !== "tracks_created" && k !== "keyframes");
    if (parts.length) wrap.append(h("p", { class: "hint", text: parts.map(([k, v]) => `${num(v, 0)} ${EDIT[k]}`).join(" · ") }));

    if (r.an_chat_luong) {
      const why = r.an_ly_do === "cho_phien_khac" ? `Điểm so với GT ẩn tới khi mọi phiên trên ${r.clip_id} đã xong.` : r.dang_bam_gio ? "Điểm so với GT ẩn khi đang bấm giờ." : "Điểm so với GT ẩn tới khi kết thúc phiên bấm giờ.";
      wrap.append(note(why, "muted"));
    } else if (!r.co_gt || !r.quality) {
      wrap.append(h("p", { class: "hint", text: "Không có GT: chỉ đo công sửa." }));
    } else {
      const q = r.quality, d = r.draft;
      const table = h("table", { class: "qual" });
      table.append(h("tr", {}, h("th", { text: "So với GT" }), h("th", { text: "Phiên" }), d ? h("th", { text: "Nháp" }) : null, d ? h("th", { text: "Đổi" }) : null));
      for (const [k, name, dec, higher] of QUAL) {
        if (q[k] == null) continue;
        const delta = d && d[k] != null ? q[k] - d[k] : null;
        table.append(
          h(
            "tr",
            {},
            h("td", { text: name }),
            h("td", { class: "n", text: num(q[k], dec) }),
            d ? h("td", { class: "n dim", text: num(d[k], dec) }) : null,
            d ? h("td", { class: `n ${good(delta, higher)}`, text: signed(delta, dec) }) : null,
          ),
        );
      }
      wrap.append(table);
    }

    const b = r.vs_baseline, t = S.targets;
    if (b && t) {
      const lines = h("ul", { class: "cmp" });
      const line = (label, val, ok, need) => lines.append(h("li", {}, `${label}: `, h("b", { class: ok ? "up" : "down", text: val }), need ? h("span", { class: "dim", text: ` (cần ${need})` }) : null));
      if (b.minutes_pct != null) line("Thời gian so với gán tay", `${signed(b.minutes_pct * 100, 0)}%`, -b.minutes_pct >= t.time_reduction, `≤ −${Math.round(t.time_reduction * 100)}%`);
      if (b.edits_total_pct != null) line("Thao tác so với gán tay", `${signed(b.edits_total_pct * 100, 0)}%`, -b.edits_total_pct >= t.edit_reduction, `≤ −${Math.round(t.edit_reduction * 100)}%`);
      if (b.mota_delta != null) line("MOTA so với gán tay", signed(b.mota_delta), b.mota_delta >= -t.quality_drop, `≥ −${t.quality_drop}`);
      if (b.idf1_delta != null) line("IDF1 so với gán tay", signed(b.idf1_delta), b.idf1_delta >= -t.quality_drop);
      wrap.append(lines);
    } else if (r.dieu_kien === "pilot" && !r.an_chat_luong) {
      wrap.append(h("p", { class: "hint", text: "Chưa có phiên gán tay cùng clip để so." }));
    }
    if (r.can_cham_lai) wrap.append(note("Bản kéo về mới hơn lần chấm: bấm Kéo về và chấm lại.", "warn"));
    return wrap;
  }

  async function loadResult() {
    const jobId = S.jobId;
    if (!jobId || !S.info?.extension_allowed) return;
    const r = await api(`/api/cvat/job/${jobId}/result`);
    if (S.jobId !== jobId) return;
    if (r.ok) {
      S.result = r.data.row;
      S.targets = r.data.targets;
      S.resultError = "";
      S.hist = await recordHistory(S.info.task_name, S.result);
      if (S.jobId !== jobId) return;
    } else if (r.error !== "offline") {
      S.resultError = r.error;
    }
    render();
  }

  // Ghi lại mỗi lần chấm mới (khác giờ chấm) để so lần này với lần trước. Lần chấm lại mà số
  // không đổi (vd bấm Kéo về khi chưa sửa gì) chỉ cập nhật giờ, không thêm dòng.
  async function recordHistory(task, r) {
    const key = `hist:${task}`;
    const hist = await store.get(key, []);
    if (!r?.co_danh_gia || !r.danh_gia_luc) return hist;
    const q = r.quality || {};
    const snap = { t: r.danh_gia_luc, minutes: r.minutes, edits: r.edits_total, mota: q.mota ?? null, idf1: q.idf1 ?? null, idsw: q.num_switches ?? null, iou: q.iou_mean ?? null };
    const last = hist[0];
    if (last && last.t === snap.t) {
      // cùng lần chấm: điểm GT có thể vừa hết ẩn (kết thúc phiên) → bổ sung
      if (snap.mota != null && last.mota == null) hist[0] = snap;
      else return hist;
    } else {
      const same = last && ["minutes", "edits", "mota", "idf1", "idsw"].every((k) => last[k] === snap[k]);
      if (same) hist[0] = { ...last, t: snap.t };
      else hist.unshift(snap);
    }
    hist.length = Math.min(hist.length, 20);
    store.set(key, hist);
    return [...hist];
  }

  function historyBlock() {
    const hs = S.hist.slice(0, 6);
    const [cur, prev] = hs;
    const wrap = h("div", { class: "hist" }, h("h4", { text: `Các lần chấm (${S.hist.length})` }));
    const diffs = [];
    const add = (label, a, b, d, higher) => {
      if (a == null || b == null || a === b) return;
      diffs.push(h("span", {}, `${label} `, h("b", { class: good(a - b, higher), text: signed(a - b, d) })));
    };
    add("MOTA", cur.mota, prev.mota, 3, true);
    add("IDF1", cur.idf1, prev.idf1, 3, true);
    add("IDSW", cur.idsw, prev.idsw, 0, false);
    add("thao tác", cur.edits, prev.edits, 0, false);
    add("phút", cur.minutes, prev.minutes, 1, false);
    wrap.append(h("p", { class: "hint" }, "So với lần chấm trước: ", ...(diffs.length ? diffs.flatMap((x, i) => (i ? [" · ", x] : [x])) : ["không đổi"])));
    const table = h("table", { class: "qual" }, h("tr", {}, ...["Lúc", "Phút", "Thao tác", "MOTA", "IDF1"].map((x) => h("th", { text: x }))));
    for (const s of hs) {
      table.append(h("tr", {}, h("td", { text: `${s.t.slice(11, 16)} ${s.t.slice(8, 10)}/${s.t.slice(5, 7)}` }), h("td", { class: "n", text: num(s.minutes, 1) }), h("td", { class: "n", text: num(s.edits, 0) }), h("td", { class: "n", text: num(s.mota) }), h("td", { class: "n", text: num(s.idf1) })));
    }
    wrap.append(table);
    return wrap;
  }

  async function syncNow() {
    S.busy = true;
    S.resultError = "";
    render();
    const r = await api(`/api/cvat/job/${S.jobId}/sync`, "POST");
    S.busy = false;
    if (!r.ok) {
      S.resultError = r.error === "offline" ? "Mất kết nối trackassist ui." : r.error;
      render();
      return;
    }
    S.syncJob = r.data;
    render();
    followSync(r.data.id);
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
    for (const [el, fn] of liveEls) fn(el);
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

  // Frame CVAT đang hiện. Ô frame có thể đang chứa số gõ dở, nên đọc thanh trượt (giá trị thật) trước.
  function currentFrame() {
    const now = document.querySelector(".cvat-player-slider [role=slider]")?.getAttribute("aria-valuenow");
    const v = now ?? frameInput()?.value;
    return v === undefined || v === null || v === "" ? null : Number(v);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFrame(frame, ms) {
    for (let t = 0; t < ms; t += 100) {
      if (currentFrame() === frame) return true;
      await sleep(100);
    }
    return currentFrame() === frame;
  }

  // Gõ số vào ô frame của CVAT như người dùng. CVAT nhận số khi Enter hoặc khi rời ô, nhưng chỉ
  // sau khi React đã vẽ lại với số mới: Enter gửi quá sớm thì CVAT dùng số cũ (máy chậm hay gặp).
  async function jumpTo(frame) {
    S.jumpFail = null;
    const input = frameInput();
    if (!input || input.disabled) {
      S.jumpFail = frame;
      render();
      return;
    }
    if (currentFrame() === frame) return;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    input.focus();
    setValue.call(input, String(frame));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(250);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    let ok = await waitFrame(frame, 1500);
    if (!ok) {
      // Cách thứ hai: rời ô (onBlur của CVAT cũng chuyển frame).
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      input.blur();
      ok = await waitFrame(frame, 2500);
    }
    input.blur(); // trả phím tắt (D, F…) về cho CVAT
    if (!ok) {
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
    else loadResult(); // không kéo về được (vd đang có việc khác): vẫn hiện thời gian vừa ghi
  }

  async function reopen() {
    S.lastStop = null;
    S.syncJob = null;
    const st = await act("/api/timer/reopen", { clip_id: S.info.clip_id, dieu_kien: S.info.condition });
    if (st) setTimer(st);
    render();
    loadResult(); // điểm so với GT ẩn trong lúc làm tiếp, như tab Kết quả
  }

  async function cancel() {
    const again = (S.timer?.lan || 1) > 1;
    if (!confirm(again ? "Bỏ lần sửa này? Timesheet giữ như trước khi bấm Sửa tiếp (thay đổi trên CVAT thì vẫn còn)." : "Bỏ phiên bấm giờ này? Không ghi gì vào timesheet.")) return;
    const st = await act("/api/timer/cancel");
    if (st) setTimer(st);
    S.stopForm = false;
    render();
    loadResult();
  }

  async function followSync(id) {
    for (let n = 0; n < 300 && S.syncJob?.id === id; n++) {
      await sleep(2000);
      const r = await api(`/api/jobs/${id}`);
      if (!r.ok) return;
      S.syncJob = r.data;
      render();
      if (r.data.status !== "running") {
        loadResult();
        return;
      }
    }
  }

  function setTimer(t) {
    S.timer = t;
    S.timerAt = Date.now();
  }

  async function pollTimer() {
    const wasMine = mine();
    const r = await api("/api/timer");
    if (r.ok) {
      setTimer(r.data);
      // Phiên của job này vừa kết thúc ở nơi khác (vd trang trackassist ui): lấy lại kết quả.
      if (wasMine && !mine()) setTimeout(loadResult, 1500);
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
    Object.assign(S, {
      jobId, taskId: m ? Number(m[1]) : null, info: null, infoError: null, error: "", stopForm: false, jumpFail: null, activeRow: null,
      result: null, resultError: "", syncJob: null, lastStop: null,
    });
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
      if (S.info.extension_allowed) {
        pollTimer();
        loadResult();
      }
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
    // Kết quả có thể đổi do trang trackassist ui (Cập nhật, tự đồng bộ): làm mới thưa.
    setInterval(() => {
      if (!document.hidden && !S.collapsed && S.info?.extension_allowed && S.syncJob?.status !== "running") loadResult();
    }, 30000);
  })();
})();
