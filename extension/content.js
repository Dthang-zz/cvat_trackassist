// Bảng nổi trên trang job CVAT: trợ giúp AI (assist.js), bấm giờ, chỗ QC, kết quả phiên. Chạy độc lập, không cần máy chủ riêng.
// Đọc job qua API của chính CVAT bằng phiên đăng nhập sẵn có; dữ liệu phiên nằm ở service worker.

(() => {
  if (window.__trackassistPanel) return;
  window.__trackassistPanel = true;

  const JOB_PATH = /^\/tasks\/(\d+)\/jobs\/(\d+)\/?$/;
  const COND = { baseline: "gán tay", pilot: "sửa nháp", doi_chung: "đối chứng", hieu_chuan: "hiệu chuẩn", nhap: "bản nháp", tu_dau: "gán từ đầu", sua: "sửa bản có sẵn" };
  const RULE = {
    box_nhay: "Box nhảy", noi_id: "Máy nối ID", chong_track: "Chồng track", khuat_dai: "Vắng lâu", doi_lop: "Lớp không chắc", diem_thap: "Điểm thấp",
    bo_sot: "Vật bỏ sót", thieu_doan: "Track thiếu đoạn", lap_khoang: "Máy lấp khoảng", track_ngan: "Track ngắn", bat_dau_giua_anh: "Bắt đầu giữa ảnh", ket_thuc_giua_anh: "Dừng giữa ảnh", rider: "Rider",
  };
  const SEV = { cao: "Cao", vua: "Vừa", thap: "Thấp" };
  const EDIT = { kf_added: "thêm keyframe", kf_changed: "sửa keyframe", kf_removed: "bỏ keyframe", tracks_added: "thêm track", tracks_deleted: "xoá track", id_merges: "nối ID", id_splits: "tách ID", label_changes: "đổi nhãn" };
  // Chỉ số chất lượng: [khoá, tên, số lẻ, cao hơn là tốt]
  const QUAL = [["mota", "MOTA", 3, true], ["idf1", "IDF1", 3, true], ["iou_mean", "IoU TB", 3, true], ["num_switches", "IDSW", 0, false], ["num_false_positives", "Thừa", 0, false], ["num_misses", "Sót", 0, false], ["label_acc", "Đúng nhãn", 3, true]];
  const TARGETS = { time: 0.3, edits: 0.5, quality: 0.02 }; // configs/default.yaml, mục targets
  const USED = { added: "track thêm từ gợi ý", extended: "track kéo dài", snapped: "box ôm sát", fixed: "chỗ QC sửa nhanh" };
  const UNSAVED = "CVAT còn thay đổi chưa Save. Bấm Save (Ctrl+S) rồi thử lại.";

  const S = {
    jobId: null,
    job: null, // {origin, url, job, taskName}: phần không đổi của job
    labels: null,
    meta: null,
    st: null, // trạng thái từ service worker: {info, timer, row, counts, qc}
    timerAt: 0,
    loadError: "",
    busy: "",
    error: "",
    ok: "",
    stop: null, // {done, note, ask: null | "unsaved" | "empty" | "noread", at}
    scannedAt: 0,
    jumpFail: null,
    seen: new Set(),
    hideSeen: false,
    collapsed: false,
    pos: null,
    activeRow: null,
  };

  // ------------------------------------------------------------------ dữ liệu

  function send(msg) {
    return new Promise((resolve) => {
      const dead = { ok: false, dead: true, error: "Extension vừa được nạp lại: tải lại trang này (F5)." };
      try {
        chrome.runtime.sendMessage(msg, (r) => resolve(chrome.runtime.lastError || !r ? dead : r));
      } catch {
        resolve(dead);
      }
    });
  }
  const api = (path, body) => send({ type: "api", path, body });

  class CvatError extends Error {}

  async function cvat(path) {
    let r;
    try {
      r = await fetch(`/api/${path}`, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/vnd.cvat+json; version=2.0" } });
    } catch {
      throw new CvatError("CVAT không trả lời. Kiểm tra CVAT còn chạy không.");
    }
    if (r.status === 401) throw new CvatError("Chưa đăng nhập CVAT.");
    if (r.status === 403) throw new CvatError("Tài khoản này không có quyền đọc job.");
    if (!r.ok) throw new CvatError(`CVAT trả lỗi ${r.status} khi đọc ${path.split("?")[0]}.`);
    return r.json();
  }

  async function readJob(jobId) {
    const job = await cvat(`jobs/${jobId}`);
    // CVAT cũ chưa có task_name trong job.
    const taskName = job.task_name ?? (await cvat(`tasks/${job.task_id}`).then((t) => t.name, () => null));
    const { id, task_id, start_frame, stop_frame, dimension } = job;
    return { origin: location.origin, url: `${location.origin}/tasks/${task_id}/jobs/${id}`, taskName, job: { id, task_id, start_frame, stop_frame, dimension } };
  }

  /** Bản annotation đã Save. */
  async function readData(jobId) {
    const [annotations, meta, labels] = await Promise.all([cvat(`jobs/${jobId}/annotations`), cvat(`jobs/${jobId}/data/meta`), cvat(`labels?job_id=${jobId}&page_size=500`)]);
    return {
      annotations: { shapes: annotations.shapes.map(() => 0), tracks: annotations.tracks },
      meta: { frames: meta.frames.slice(0, 1) },
      labels: labels.results.map(({ id, name, type }) => ({ id, name, type })),
    };
  }

  // CVAT tự hỏi "có thay đổi chưa Save" khi sắp rời trang. Gửi đúng sự kiện đó để biết câu trả lời, trang không bị rời.
  function unsaved() {
    const e = document.createEvent("BeforeUnloadEvent");
    e.initEvent("beforeunload", false, true);
    dispatchEvent(e);
    return e.defaultPrevented || !!e.returnValue;
  }

  const store = {
    get: (key, fallback) => chrome.storage.local.get(key).then((v) => v[key] ?? fallback, () => fallback),
    set(key, value) {
      try {
        chrome.storage.local.set({ [key]: value });
      } catch {
        /* extension đã nạp lại */
      }
    },
  };

  // ------------------------------------------------------------------ dựng DOM

  const host = document.createElement("div");
  host.id = "trackassist-panel-host";
  host.style.cssText = "all: initial; position: fixed; z-index: 2147483000;";
  const root = host.attachShadow({ mode: "open" });
  const panel = document.createElement("section");
  panel.className = "ta";
  panel.setAttribute("aria-label", "trackassist");
  root.append(panel);
  // Phím gõ trong bảng không được lọt ra thành phím tắt của CVAT.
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

  const live = new Set(); // [phần tử, hàm cập nhật]: các ô đổi mỗi giây
  function liveEl(el, fn) {
    live.add([el, fn]);
    return el;
  }

  const num = (v, d = 3) => (v == null ? "–" : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const fmt = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };
  const hm = (ms) => new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const T = () => S.st?.timer;
  const mine = () => !!(T()?.active && T().key === S.st.info.key);
  const since = () => (Date.now() - S.timerAt) / 1000;
  const work = () => (T()?.active ? T().work_seconds + (T().paused ? 0 : since()) : 0);
  const rest = () => (T()?.active ? T().pause_seconds + (T().paused ? since() : 0) : 0);

  // ------------------------------------------------------------------ vẽ bảng

  let lastSig = "";

  function render(force = false) {
    if (!S.jobId) return host.remove();
    if (!host.isConnected) document.documentElement.append(host);
    if (panel.querySelector("select:focus, input[type=range]:active") && !force) return; // đang chọn dở
    const { timer, ...rest } = S.st || {};
    const sig = JSON.stringify([
      S.jobId, rest, S.loadError, S.busy, S.error, S.ok, S.stop && [S.stop.ask, S.stop.done], S.scannedAt, S.jumpFail, [...S.seen], S.hideSeen, S.collapsed, assist.sig(),
      timer && [timer.active, timer.key, timer.paused, timer.bat_dau, timer.n_pauses],
    ]);
    if (!force && sig === lastSig) return placeHost();
    lastSig = sig;
    const top = panel.scrollTop;
    live.clear();
    panel.replaceChildren(header(), ...(S.collapsed ? [] : body()));
    panel.classList.toggle("collapsed", S.collapsed);
    panel.scrollTop = top;
    tick();
    placeHost();
  }

  const sessionLabel = (i) => (i.group ? `${i.clip_id} · ${COND[i.condition]}` : i.task_name);

  function header() {
    const i = S.st?.info, t = T();
    const other = t?.active && !mine();
    return h(
      "header",
      { class: "head", onpointerdown: startDrag, title: "Kéo để dời bảng" },
      h("span", { class: "brand", text: "trackassist" }),
      i ? h("span", { class: `pill name${i.measured ? " measured" : ""}`, text: sessionLabel(i), title: i.task_name }) : null,
      t?.active ? liveEl(h("span", { class: `pill clock${t.paused ? " paused" : ""}${other ? " other" : ""}`, title: other ? `Đang bấm giờ ${t.task_name} ở job khác` : "Giờ làm của phiên này" }), (el) => {
        el.textContent = t.paused ? `nghỉ ${fmt(work())}` : fmt(work());
        el.classList.toggle("over", work() >= t.limit_minutes * 60);
      }) : null,
      h("button", {
        class: "icon", type: "button", "aria-expanded": String(!S.collapsed), "aria-label": S.collapsed ? "Mở bảng" : "Thu gọn", title: S.collapsed ? "Mở bảng" : "Thu gọn", text: S.collapsed ? "▴" : "▾",
        onpointerdown: (e) => e.stopPropagation(),
        onclick: () => {
          S.collapsed = !S.collapsed;
          store.set("collapsed", S.collapsed);
          render();
        },
      }),
    );
  }

  const note = (text, kind = "") => h("p", { class: `note ${kind}`, role: kind === "err" ? "alert" : null, text });
  const hint = (...kids) => h("p", { class: "hint" }, ...kids);
  const button = (label, onclick, kind = "", extra = {}) => h("button", { type: "button", class: `btn ${kind}`, disabled: !!S.busy, onclick, ...extra, text: label });
  const row = (...kids) => h("div", { class: "row" }, ...kids);
  const link = (label, onclick) => button(label, onclick, "ghost");

  function body() {
    if (S.loadError) return [h("div", { class: "block" }, note(S.loadError, "err"), row(button("Thử lại", () => loadJob(true), "primary")))];
    if (!S.st) return [h("div", { class: "block" }, hint("Đang đọc job…"))];
    return [
      S.error || S.ok || S.busy ? h("div", { class: "block msg", "aria-live": "polite" }, S.busy ? hint(S.busy) : S.error ? note(S.error, "err") : note(S.ok, "ok")) : null,
      assist.block(),
      timerBlock(),
      resultBlock(),
      qcBlock(),
      h("footer", { class: "block foot" }, link("Lịch sử các phiên", () => send({ type: "history" }))),
    ].filter(Boolean);
  }

  function timerBlock() {
    const { info: i, row: saved, counts: c } = S.st, t = T();
    const box = h("div", { class: "block" }, h("h3", { text: "Bấm giờ" }));
    if (!i.can_time) {
      box.append(hint("Bản nháp tự do của dữ liệu tự thêm: không bấm giờ."));
      return box;
    }
    if (t.active && !mine()) {
      box.append(
        note(`Đang bấm giờ ${t.task_name} ở job khác. Kết thúc phiên đó trước.`, "warn"),
        h("p", { class: "hint" }, `Phiên đó bắt đầu ${t.bat_dau.slice(11)}, đã làm `, liveEl(h("b", { class: "num" }), (el) => (el.textContent = fmt(work()))), t.paused ? " (đang nghỉ)." : "."),
        row(h("a", { class: "btn", href: t.url, text: "Mở job đó" }), t.paused ? null : button("Nghỉ", () => act("pause"))),
      );
      return box;
    }
    if (!t.active) {
      if (!saved) {
        const kind = i.group ? "" : c.tracks ? `Job có sẵn ${c.tracks} track: ghi là phiên sửa bản có sẵn. ` : "Job chưa có track: ghi là phiên gán từ đầu. ";
        box.append(hint(`${kind}Bấm khi ảnh của job đã tải xong. Đóng tab không mất giờ.`), row(button(i.group ? `Bắt đầu: ${sessionLabel(i)}` : "Bắt đầu bấm giờ", () => begin("start"), "primary")));
      } else if (!i.measured) {
        box.append(hint(`Phiên đã ghi ${num(saved.phut_lam, 1)} phút${saved.xong ? "" : " (chưa xong)"}. Sửa tiếp: đồng hồ chạy tiếp từ số này, thời gian giữa hai lần không tính.`), row(button("Sửa tiếp", () => begin("reopen"), "primary")));
      } else box.append(hint(`Phiên đã ghi ${num(saved.phut_lam, 1)} phút. Clip đo chỉ bấm giờ một lần.`));
      return box;
    }
    box.append(
      liveEl(h("div", { class: `bigclock${t.paused ? " paused" : ""}`, role: "timer" }), (el) => {
        el.textContent = fmt(work());
        el.classList.toggle("over", work() >= t.limit_minutes * 60);
      }),
      timeDetails(),
      hint(`${t.lan > 1 ? `Lần sửa thứ ${t.lan}, giờ cộng dồn. ` : ""}${t.paused ? "Đang nghỉ, không tính giờ." : "Đang tính giờ làm."} Tối đa ${t.limit_minutes} phút một phiên.`),
    );
    if (S.stop) box.append(stopForm());
    else {
      box.append(
        row(
          t.paused ? button("Làm tiếp", () => act("resume"), "primary") : button("Nghỉ", () => act("pause")),
          button("Kết thúc…", () => {
            S.stop = { done: true, note: "", ask: null };
            render();
          }, "primary"),
          button("Bỏ phiên", cancel, "ghost"),
        ),
      );
    }
    return box;
  }

  // Thanh tiến độ tới giới hạn phút và bảng giờ: bắt đầu, giờ hiện tại, nghỉ, còn lại.
  function timeDetails() {
    const t = T(), limit = t.limit_minutes * 60;
    const dd = (fn) => liveEl(h("dd"), fn);
    return h(
      "div",
      { class: "times" },
      liveEl(h("div", { class: "tbar", role: "progressbar", "aria-label": "Giờ làm so với giới hạn", "aria-valuemax": 100 }, h("i")), (el) => {
        const p = work() / limit;
        el.firstChild.style.width = `${Math.min(1, p) * 100}%`;
        el.classList.toggle("near", p >= 0.8 && p < 1);
        el.classList.toggle("over", p >= 1);
        el.setAttribute("aria-valuenow", String(Math.round(p * 100)));
      }),
      h(
        "dl",
        { class: "tgrid" },
        h("dt", { text: t.lan > 1 ? "Bắt đầu lần này" : "Bắt đầu" }), h("dd", { text: t.bat_dau.slice(11) }),
        h("dt", { text: "Bây giờ" }), dd((el) => (el.textContent = new Date().toLocaleTimeString("vi-VN", { hour12: false }))),
        h("dt", { text: "Nghỉ" }), dd((el) => (el.textContent = `${fmt(rest())}${t.n_pauses ? `, ${t.n_pauses} lần` : ""}`)),
        h("dt", { text: "Còn lại" }), dd((el) => {
          const left = limit - work();
          el.textContent = left >= 0 ? `${fmt(left)} / ${t.limit_minutes}'` : `quá ${fmt(-left)}`;
          el.classList.toggle("bad", left < 0);
        }),
      ),
    );
  }

  function stopForm() {
    const f = S.stop;
    if (f.ask) {
      const text = {
        unsaved: "CVAT còn thay đổi chưa Save. Bấm Save (Ctrl+S) trước, nếu không phần vừa sửa sẽ không được đếm.",
        empty: f.draft ? "Không có chỗ sửa nào so với lúc bắt đầu. Nếu bạn có sửa, hãy bấm Save trên CVAT rồi thử lại." : "Job chưa có track nào được Save. Bấm Save trên CVAT rồi thử lại.",
        noread: `${f.why} Ghi luôn thì phiên chỉ có thời gian, không có số thao tác.`,
      }[f.ask];
      return h(
        "div",
        { class: "form" },
        note(text, "warn"),
        row(
          button("Thử lại", () => finish(), "primary"),
          f.ask === "unsaved" ? null : button("Vẫn ghi", () => finish(f.ask)),
          button("Quay lại", () => {
            S.stop = null;
            render();
          }, "ghost"),
        ),
      );
    }
    const done = h("input", { type: "checkbox", id: "ta-done" });
    done.checked = f.done;
    done.addEventListener("change", () => (f.done = done.checked));
    const area = h("textarea", { id: "ta-note", rows: "2", placeholder: "Phần còn lại, vd: track 7–9 ở frame 30–49" });
    area.value = f.note;
    area.addEventListener("input", () => (f.note = area.value));
    return h(
      "div",
      { class: "form" },
      note("Save trên CVAT (Ctrl+S) trước khi kết thúc: extension đọc bản đã Save để đếm thao tác.", "warn"),
      h("label", { class: "check", for: "ta-done" }, done, "Đã gán xong cả clip"),
      h("label", { class: "field", for: "ta-note" }, "Ghi chú (bắt buộc nếu chưa xong)", area),
      row(
        button("Ghi phiên", () => finish(), "primary"),
        button("Quay lại", () => {
          S.stop = null;
          render();
        }, "ghost"),
      ),
    );
  }

  const good = (d, higher) => (d == null || d === 0 ? "" : d > 0 === higher ? "up" : "down");
  const signed = (v, d = 3) => (v == null ? "–" : `${v > 0 ? "+" : ""}${num(v, d)}`);
  const tile = (v, label, sub) => h("div", { class: "tile" }, h("b", { text: v }), h("span", { text: label }), sub ? h("small", { text: sub }) : null);
  const when = (ms) => `${hm(ms)} ${new Date(ms).getDate()}/${new Date(ms).getMonth() + 1}`;

  function resultBlock() {
    const r = S.st.row;
    if (!r) return null;
    const box = h("div", { class: "block result" }, h("h3", {}, "Kết quả phiên", r.checked_at ? h("span", { class: "count", text: `chấm lúc ${when(r.checked_at)}` }) : null));
    if (mine()) {
      box.append(hint("Đang bấm giờ. Bấm Kết thúc để đếm thao tác và chấm lại."));
      return box;
    }
    const e = r.edits, q = r.quality, d = q?.draft;
    const tiles = h("div", { class: "tiles" }, tile(num(r.phut_lam, 1), "phút làm", r.xong ? "đã xong" : "chưa xong"), tile(e ? num(e.total, 0) : "–", "thao tác"));
    if (e?.kept_ratio != null) tiles.append(tile(`${Math.round(e.kept_ratio * 100)}%`, "keyframe nháp giữ nguyên"));
    const parts = Object.entries(EDIT).filter(([k]) => e?.[k]).map(([k, label]) => `${num(e[k], 0)} ${label}`);
    if (e?.keyframes != null) parts.push(`${e.tracks_created} track`, `${e.keyframes} keyframe`);
    const ai = Object.entries(USED).filter(([k]) => r.assist?.[k]).map(([k, label]) => `${num(r.assist[k], 0)} ${label}`);
    box.append(
      tiles,
      parts.length ? hint(parts.join(" · ")) : "",
      ai.length ? hint(`Trong đó có trợ giúp AI: ${ai.join(", ")}.`) : "",
      e?.total === 0 ? note("Không có chỗ sửa nào được Save. Nếu bạn có sửa, bấm Save trên CVAT rồi Đếm lại.", "warn") : "",
    );
    if (q) {
      box.append(
        h("table", { class: "qual" },
          h("tr", {}, h("th", { text: "So với GT" }), h("th", { text: "Phiên" }), d ? h("th", { text: "Nháp" }) : null, d ? h("th", { text: "Đổi" }) : null),
          ...QUAL.filter(([k]) => q[k] != null).map(([k, name, dec, higher]) => h("tr", {}, h("td", { text: name }), h("td", { class: "n", text: num(q[k], dec) }), d ? h("td", { class: "n dim", text: num(d[k], dec) }) : null, d ? h("td", { class: `n ${good(q[k] - d[k], higher)}`, text: signed(q[k] - d[k], dec) }) : null))),
      );
    } else box.append(r.gt_lock ? note(r.gt_lock, "muted") : hint("Chưa có GT: nạp ở Lịch sử các phiên để xem MOTA, IDF1."));
    const b = r.vs;
    if (b) {
      const line = (label, v, text, ok, need) => (v == null ? null : h("li", {}, `${label}: `, h("b", { class: ok ? "up" : "down", text }), h("span", { class: "dim", text: ` (cần ${need})` })));
      const pct = (v) => `${signed(v * 100, 0)}%`;
      box.append(h("ul", { class: "cmp" },
        line("Thời gian so với gán tay", b.minutes_pct, pct(b.minutes_pct), -b.minutes_pct >= TARGETS.time, `≤ −${TARGETS.time * 100}%`),
        line("Thao tác so với gán tay", b.edits_pct, pct(b.edits_pct), -b.edits_pct >= TARGETS.edits, `≤ −${TARGETS.edits * 100}%`),
        line("MOTA so với gán tay", b.mota, signed(b.mota), b.mota >= -TARGETS.quality, `≥ −${num(TARGETS.quality, 2)}`),
        line("IDF1 so với gán tay", b.idf1, signed(b.idf1), b.idf1 >= -TARGETS.quality, `≥ −${num(TARGETS.quality, 2)}`)));
    } else if (r.group && r.dieu_kien === "pilot") box.append(hint("Chưa có phiên gán tay cùng clip để so."));
    if (r.hist?.length >= 2) box.append(historyTable(r.hist));
    box.append(row(button("Đếm lại", () => withData("recount", "Đang đếm lại…", "Đã đếm lại theo bản đang có trên CVAT."), "", { title: "Đọc bản mới Save trên CVAT rồi đếm và chấm lại" })));
    return box;
  }

  function historyTable(hist) {
    const [cur, prev] = hist;
    const diffs = [["MOTA", "mota", 3, true], ["IDF1", "idf1", 3, true], ["IDSW", "idsw", 0, false], ["thao tác", "edits", 0, false], ["phút", "minutes", 1, false]]
      .filter(([, k]) => cur[k] != null && prev[k] != null && cur[k] !== prev[k])
      .map(([label, k, dec, higher]) => h("span", {}, `${label} `, h("b", { class: good(cur[k] - prev[k], higher), text: signed(cur[k] - prev[k], dec) })));
    return h("div", { class: "hist" },
      h("h4", { text: `Các lần chấm (${hist.length})` }),
      hint("So với lần chấm trước: ", ...(diffs.length ? diffs.flatMap((x, i) => (i ? [" · ", x] : [x])) : ["không đổi"])),
      h("table", { class: "qual" },
        h("tr", {}, ...["Lúc", "Phút", "Thao tác", "MOTA", "IDF1"].map((x) => h("th", { text: x }))),
        ...hist.slice(0, 6).map((s) => h("tr", {}, h("td", { text: when(s.t) }), h("td", { class: "n", text: num(s.minutes, 1) }), h("td", { class: "n", text: num(s.edits, 0) }), h("td", { class: "n", text: num(s.mota) }), h("td", { class: "n", text: num(s.idf1) })))));
  }

  const rowKey = (r) => `${r.draft != null ? `ai${r.draft}` : r.cvat_id ?? `n${r.track_id}`}|${r.frame_start}|${r.frame_end}|${r.rule}`;

  function qcBlock() {
    const { qc, counts } = S.st;
    if (!qc) return null;
    const box = h("div", { class: "block" });
    if (qc.state === "off") {
      box.append(h("h3", { text: "Chỗ QC" }), hint(qc.note));
      return box;
    }
    const rows = qc.rows;
    const nSeen = rows.filter((r) => S.seen.has(rowKey(r))).length;
    box.append(
      h("h3", {}, "Chỗ QC", h("span", { class: "count", text: rows.length ? `${rows.length} chỗ, đã xem ${nSeen}` : "không thấy chỗ nào cần xem" })),
      hint(qc.state === "frozen" ? qc.note : `Quét ${counts.tracks} track lúc ${hm(S.scannedAt)}${S.live ? ", tính cả phần chưa Save" : ", chỉ tính phần đã Save"}.`, counts.skipped.shapes + counts.skipped.tracks ? ` Bỏ qua ${counts.skipped.shapes + counts.skipped.tracks} hình không phải track box.` : ""),
      row(
        qc.state === "live" ? button("Quét lại", () => rescan(true)) : null,
        rows.length ? link(S.hideSeen ? "Hiện cả chỗ đã xem" : "Ẩn chỗ đã xem", () => {
          S.hideSeen = !S.hideSeen;
          store.set("hideSeen", S.hideSeen);
          render();
        }) : null,
        S.st.info.group ? link(qc.imported ? "Thay review.csv" : "Nạp review.csv", pickReview) : null,
      ),
    );
    if (S.jumpFail != null) {
      box.append(
        note(`Không chuyển được frame trên CVAT. Save (Ctrl+S) rồi mở lại job ở frame ${S.jumpFail}.`, "warn"),
        row(button(`Mở lại ở frame ${S.jumpFail}`, () => reloadAt(S.jumpFail)), button("Bỏ qua", () => {
          S.jumpFail = null;
          render();
        }, "ghost")),
      );
    }
    const start = S.job.job.start_frame;
    const list = h("ol", { class: "qc" });
    for (const r of rows) {
      const key = rowKey(r), seen = S.seen.has(key);
      if (seen && S.hideSeen) continue;
      const f0 = r.frame_start + start, f1 = r.frame_end + start;
      const go = () => {
        S.activeRow = key;
        jumpTo(f0);
        render(true);
      };
      const mark = h("input", { type: "checkbox", title: "Đã xem", "aria-label": "Đã xem" });
      mark.checked = seen;
      mark.addEventListener("click", (e) => e.stopPropagation());
      mark.addEventListener("change", () => {
        mark.checked ? S.seen.add(key) : S.seen.delete(key);
        store.set(`seen:${S.st.info.key}`, [...S.seen]);
        render();
      });
      const fix = assist.fixes(r);
      list.append(
        h(
          "li",
          { class: `sev-${r.severity}${seen ? " seen" : ""}${S.activeRow === key ? " active" : ""}`, "data-f0": f0, "data-f1": f1, tabindex: "0", title: `Tới frame ${f0}`, onclick: go, onkeydown: (e) => e.key === "Enter" && e.target === e.currentTarget && go() },
          h("span", { class: "sev", text: SEV[r.severity] }),
          h("span", { class: "what" },
            h("b", { text: RULE[r.rule] || r.rule }),
            h("span", {}, ` ${r.label}${r.track_id != null ? ` #${r.track_id}` : ""}${r.from_draft ? " của bản nháp" : ""}, frame ${f0 === f1 ? f0 : `${f0}–${f1}`}`),
            h("small", { text: r.message }),
            fix.length ? h("span", { class: "fix" }, ...fix) : null),
          mark,
        ),
      );
    }
    box.append(list);
    return box;
  }

  function tick() {
    if (!host.isConnected) return;
    for (const [el, fn] of live) fn(el);
    const cur = currentFrame(); // tô các chỗ QC nằm ở frame đang mở
    for (const li of panel.querySelectorAll("li[data-f0]")) li.classList.toggle("here", cur != null && cur >= +li.dataset.f0 && cur <= +li.dataset.f1);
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

  /** Quét lại chỗ QC. Nối được với trang thì tính cả phần chưa Save. */
  async function rescan(loud = false) {
    if (!S.st) return;
    if (!assist.linked()) return loud ? withData("job", "Đang quét…", "") : null;
    const jobId = S.jobId;
    try {
      const r = await api("job", { ...S.job, data: await assist.readLive() });
      if (S.jobId !== jobId || !S.st) return;
      if (r.ok) apply(r.data, true);
      else if (loud) S.error = r.error;
    } catch (e) {
      if (loud) S.error = e.message;
    }
    render();
  }

  function reloadAt(frame) {
    const url = new URL(location.href);
    url.searchParams.set("frame", String(frame));
    location.assign(url.toString());
  }

  // ------------------------------------------------------------------ thao tác

  function apply(st, live = false) {
    S.st = st;
    if (st.counts) S.live = live;
    S.timerAt = Date.now();
    if (st.counts) S.scannedAt = Date.now();
  }

  /** Nghỉ, làm tiếp: chỉ đổi đồng hồ. */
  async function act(path) {
    S.error = S.ok = "";
    const r = await api(path);
    if (r.ok) {
      S.st.timer = r.data;
      S.timerAt = Date.now();
    } else S.error = r.error;
    render();
    return r.ok;
  }

  /** Đọc bản đã Save trên CVAT rồi gửi kèm lệnh. Trả về dữ liệu, hoặc null khi lỗi. */
  async function withData(path, busy, done, extra = {}) {
    const jobId = S.jobId;
    Object.assign(S, { busy, error: "", ok: "" });
    render();
    let r;
    try {
      r = await api(path, { ...S.job, data: await readData(jobId), ...extra });
    } catch (e) {
      r = { ok: false, error: e instanceof CvatError ? e.message : `Không đọc được job: ${e.message}` };
    }
    if (S.jobId !== jobId) return null;
    S.busy = "";
    if (r.ok && r.data.info) apply(r.data);
    if (r.ok) S.ok = done;
    else S.error = r.error;
    render();
    return r.ok ? r.data : null;
  }

  async function begin(path) {
    if (unsaved()) {
      S.error = UNSAVED;
      return render();
    }
    await withData(path, "Đang chụp bản hiện tại để so sau này…", "", { at: Date.now() });
  }

  // Giờ kết thúc là lúc bấm nút, không tính thời gian đọc CVAT.
  async function finish(confirmed = "") {
    const f = S.stop, at = Date.now();
    if (!f.done && !f.note.trim()) {
      S.error = "Phiên chưa xong: ghi phần còn lại vào ghi chú.";
      return render();
    }
    if (unsaved()) {
      f.ask = "unsaved";
      return render();
    }
    const jobId = S.jobId;
    Object.assign(S, { busy: "Đang đếm thao tác…", error: "", ok: "" });
    render();
    let data = null;
    if (confirmed !== "noread") {
      try {
        data = await readData(jobId);
      } catch (e) {
        Object.assign(f, { ask: "noread", why: e.message });
        S.busy = "";
        return render();
      }
    }
    const r = await api("stop", { ...S.job, data, xong: f.done, ghi_chu: f.note, at, confirmed: confirmed === "empty" });
    S.busy = "";
    if (S.jobId !== jobId) return;
    if (!r.ok) S.error = r.error;
    else if (r.data.confirm) Object.assign(f, { ask: "empty", draft: r.data.draft });
    else {
      S.stop = null;
      const keep = S.st;
      apply(r.data);
      if (!r.data.counts) Object.assign(S.st, { counts: keep.counts, qc: keep.qc });
      S.ok = "Đã lưu phiên.";
    }
    render();
  }

  async function cancel() {
    const again = (T()?.lan || 1) > 1;
    if (!confirm(again ? "Bỏ lần sửa này? Phiên giữ như trước khi bấm Sửa tiếp. Thay đổi trên CVAT vẫn còn." : "Bỏ phiên này? Thời gian đã bấm sẽ không được ghi.")) return;
    S.stop = null;
    await act("cancel");
  }

  function pickReview() {
    const input = h("input", { type: "file", accept: ".csv,text/csv" });
    input.addEventListener("change", async () => {
      const text = await input.files[0].text();
      await withData("review", "Đang đọc file…", "Đã thêm các chỗ chỉ máy biết: nối ID, lấp khoảng, lớp không chắc.", { text });
    });
    input.click();
  }

  // ------------------------------------------------------------------ theo dõi trang

  const assist = window.__trackassistAssist({
    S, h, hint, note, row, button, link, num, api, send, render, rescan,
    liveEl,
    say(text, bad = false) {
      S.error = bad ? text : "";
      S.ok = bad ? "" : text;
      render();
    },
  });

  async function loadJob(force = false) {
    const m = location.pathname.match(JOB_PATH);
    const jobId = m ? Number(m[2]) : null;
    if (!force && jobId === S.jobId) return;
    Object.assign(S, { jobId, job: null, st: null, loadError: "", busy: "", error: "", ok: "", stop: null, jumpFail: null, activeRow: null, seen: new Set() });
    render();
    const linking = assist.open(jobId);
    if (!jobId) return;
    try {
      const job = await readJob(jobId);
      const data = await readData(jobId);
      if (S.jobId !== jobId) return; // đã sang job khác trong lúc chờ
      Object.assign(S, { job, labels: data.labels, meta: data.meta });
      const r = await api("job", { ...job, data });
      if (S.jobId !== jobId) return;
      if (!r.ok) S.loadError = r.error;
      else {
        apply(r.data);
        S.seen = new Set(await store.get(`seen:${r.data.info.key}`, []));
        linking.then(() => S.jobId === jobId && assist.ready());
      }
    } catch (e) {
      if (S.jobId !== jobId) return;
      S.loadError = e instanceof CvatError ? e.message : `Không đọc được job: ${e.message}`;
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
    const css = await send({ type: "css" });
    if (typeof css !== "string") return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
    S.pos = await store.get("pos", null);
    S.collapsed = await store.get("collapsed", false);
    S.hideSeen = await store.get("hideSeen", false);
    // Đồng hồ hoặc phiên đổi ở tab khác: lấy lại, không hỏi định kỳ.
    chrome.storage.onChanged.addListener(async (c) => {
      if (!(c.timer || c.sessions) || !S.job || S.busy) return;
      const jobId = S.jobId;
      const r = await api("job", { ...S.job });
      if (!r.ok || S.jobId !== jobId || !S.st || S.busy) return;
      const { counts, qc } = S.st;
      apply({ ...r.data, info: S.st.info, counts, qc });
      render();
    });
    loadJob();
    setInterval(() => loadJob(), 1000); // CVAT là trang một-trang: URL đổi mà không tải lại
    setInterval(tick, 1000);
  })();
})();
