"use strict";

// ------------------------------------------------------------------ tiện ích
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const COND = {
  hieu_chuan: "Hiệu chuẩn",
  baseline: "Gán tay",
  pilot: "Sửa nháp",
  doi_chung: "Đối chứng",
  nhap: "Bản nháp",
};
const COND_ORDER = ["hieu_chuan", "baseline", "pilot", "doi_chung"];
const COND_NOTE = {
  baseline: "Gán tay từ đầu trên task trống. Không mở bản nháp, timeline hay danh sách chỗ nghi ngờ.",
  pilot: "Sửa bản nháp. Mở timeline và danh sách chỗ nghi ngờ (review.csv) của clip trước khi bắt đầu.",
  doi_chung: "Gán tay như phiên baseline, dùng để đo mức nhanh lên do quen tay.",
  hieu_chuan: "Gán tay clip C00 để cả nhóm so kết quả và chốt guideline v1.",
};

const STEP_META = {
  done: { icon: "✓", text: "Đã xong" },
  missing: { icon: "○", text: "Chưa chạy" },
  stale: { icon: "!", text: "Cần chạy lại" },
  running: { icon: "↻", text: "Đang chạy" },
  error: { icon: "✕", text: "Lỗi" },
};
<<<<<<< HEAD
const STATE_TEXT = { done: "đã chạy", missing: "chưa chạy", stale: "cũ, cần chạy lại" };
const TABS = ["clips", "timer", "results"];
const SYNC_TEXT = {
  moi_nhat: "Đã kéo bản mới nhất",
  co_thay_doi: "Có thay đổi mới",
  chua_keo: "Đã sửa, chưa kéo về",
  chua_sua: "Chưa ai lưu trên CVAT",
  khong_thay: "Không thấy task trên CVAT",
};
=======
>>>>>>> d7b4eb8 (update UI)

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* chế độ riêng tư */ } },
};

const S = {
  ov: null,
<<<<<<< HEAD
  tab: TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : TABS.includes(store.get("ta.tab")) ? store.get("ta.tab") : "clips",
=======
  person: store.get("ta.person") || "",
  tab: ["#timer", "#clips"].includes(location.hash) ? location.hash.slice(1) : store.get("ta.tab") === "timer" ? "timer" : "clips",
  filter: "all",
  search: "",
>>>>>>> d7b4eb8 (update UI)
  job: null,
  jobPoll: null,
  dismissedJobId: null,
  lastRunningStep: null,
  failedStep: null,
  cvatOpen: new Set(),
  viewOpen: new Set(), // clip đang mở hàng "Xem"
  stepsOpen: new Set(), // clip đã xong nhưng đang mở lại dải các bước
  jobOpen: false, // log của việc đang chạy: đóng sẵn, tự mở khi lỗi
  planOpen: null, // clip đang mở ô "Tạo phiên"
  timer: null,
  timerAt: 0,
  finishing: false,
  autoPaused: false,
  pick: { clip: "", cond: "", ready: false, blind: false },
  cvatSel: {},
  add: { file: null, files: [], kind: null, uploading: false },
  pendingTab: null,
  res: null,
  changes: null,
  autoSync: store.get("ta.autoSync") === "1",
  autoTried: {},
  build: null,
  resFocus: null,
  resFilter: { clip: store.get("ta.resClip") || "" },
};

function freshBox(sel) {
  const host = $(sel);
  const box = document.createElement("div");
  host.replaceChildren(box);
  return box;
}

async function api(path, body, method) {
  const opts = body === undefined
    ? { method: method || "GET" }
    : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch { /* không phải JSON */ }
  if (!res.ok) {
    const d = data && data.detail;
    throw new Error(typeof d === "string" ? d : `Máy chủ báo lỗi ${res.status}.`);
  }
  return data;
}

let toastTimer = null;
function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast ${kind}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, kind === "err" ? 7000 : 3800);
}

const pad = (n) => String(Math.floor(n)).padStart(2, "0");
const fmtClock = (s) => `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`;
const fmtMin = (m) => (m == null || m === "" ? "—" : `${Number(m).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} phút`);
const fmtNum = (m, digits = 1) => (m == null || m === "" || Number.isNaN(Number(m))
  ? "—"
  : Number(m).toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const hhmm = (iso) => (iso ? iso.slice(11, 16) : "");

function fmtTimestamp(iso) {
  if (!iso) return "—";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]} ${m[4]}`;
}

// ------------------------------------------------------------------ tab & người dùng
function setTab(name) {
  S.tab = name;
  store.set("ta.tab", name);
  history.replaceState(null, "", `#${name}`);
<<<<<<< HEAD
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const t of TABS) $(`#tab-${t}`).hidden = name !== t;
  if (name === "timer") { loadTimer(); loadTimesheet(); }
  if (name === "results") { S.resScrolled = false; loadResults(); pollChanges(); }
}

=======
  for (const b of document.querySelectorAll(".tabs button")) {
    b.setAttribute("aria-selected", String(b.dataset.tab === name));
  }
  $("#tab-clips").hidden = name !== "clips";
  $("#tab-timer").hidden = name !== "timer";
  if (name === "timer") {
    loadTimer();
    loadTimesheet();
  }
}

function renderPeople() {
  const sel = $("#person");
  const people = S.ov ? S.ov.people : [];
  sel.innerHTML = `<option value="">Chọn người…</option>` +
    people.map((p) => `<option value="${esc(p)}" ${p === S.person ? "selected" : ""}>${esc(p)}</option>`).join("");
  $("#who-box").classList.toggle("needs-pick", !S.person);
}
>>>>>>> d7b4eb8 (update UI)

// ------------------------------------------------------------------ trạng thái DATA_ROOT & CVAT
function renderEnv(cvat) {
  const ov = S.ov;
  if (!ov) return;
<<<<<<< HEAD
  const data = ov.data_root.ok
    ? `<span class="ok" title="${esc(ov.data_root.path)}">Có dữ liệu BDD100K</span>`
    : `<span class="bad">Chưa thấy nhãn BDD100K${ov.data_root.path ? ` trong ${esc(ov.data_root.path)}` : ""}. Khai báo DATA_ROOT trong file .env.</span>`;
  let cv = `<span>CVAT: đang kiểm…</span>`;
  if (cvat) {
    cv = cvat.ok
      ? `<span class="ok" title="CVAT ${esc(cvat.version || "")} ở ${esc(cvat.host)}">CVAT đang chạy</span>`
      : `<span class="bad">Không kết nối được CVAT ở ${esc(cvat.host)}. Bật Docker Desktop rồi chạy <code>docker compose up -d</code> trong thư mục cvat.</span> <button class="btn small" id="cvat-retry">Kiểm lại</button>`;
=======
  const dr = ov.data_root || {};
  const dataPill = dr.ok
    ? `<span class="env-pill ok" title="${esc(dr.path)}"><span class="env-dot" aria-hidden="true"></span><span class="env-title">Dữ liệu BDD100K: Sẵn sàng</span></span>`
    : `<span class="env-pill bad" title="${esc(dr.path || "Chưa khai báo DATA_ROOT")}"><span class="env-dot" aria-hidden="true"></span><span class="env-title">Thiếu nhãn BDD100K</span><span class="env-hint">Khai báo DATA_ROOT trong tệp .env</span></span>`;

  let cvPill = `<span class="env-pill"><span class="env-dot" aria-hidden="true"></span><span>CVAT: Đang kiểm tra kết nối…</span></span>`;
  if (cvat) {
    cvPill = cvat.ok
      ? `<span class="env-pill ok" title="${esc(cvat.host)}"><span class="env-dot" aria-hidden="true"></span><span class="env-title">CVAT ${esc(cvat.version || "")}: Đã kết nối</span><span class="env-hint">${esc(cvat.host)}</span></span>`
      : `<span class="env-pill bad"><span class="env-dot" aria-hidden="true"></span><span class="env-title">Chưa kết nối CVAT</span><span class="env-hint">Khởi động CVAT trên Docker (${esc(cvat.host)}) rồi thử lại</span><button type="button" class="env-retry" id="cvat-retry">Kiểm lại</button></span>`;
>>>>>>> d7b4eb8 (update UI)
  }
  $("#env").innerHTML = dataPill + cvPill;
}

let lastCvat = null;
async function pingCvat() {
  try { lastCvat = await api("/api/cvat"); } catch { lastCvat = { ok: false, host: "localhost:8080" }; }
  renderEnv(lastCvat);
  if (!$("#add-panel").hidden) syncAdd();
}

<<<<<<< HEAD
// ------------------------------------------------------------------ bảng clip
// Phiên đã có số liệu (ghi giờ hoặc đã kéo về). Bản nháp tự do không bấm giờ nên luôn xem ở Kết quả.
const sessionStarted = (c, cond) => cond === "nhap" || c.sessions.some((s) => s.dieu_kien === cond) || c.exports.some((e) => e.dieu_kien === cond);

// Mở tab Bấm giờ với phiên này được chọn sẵn.
function openTimer(clip, cond) {
  const t = S.timer;
  if (t && t.active) {
    if (t.clip_id !== clip || t.dieu_kien !== cond) toast(`Đang bấm giờ ${t.clip_id} ${COND[t.dieu_kien]}. Kết thúc phiên đó trước.`, "err");
  } else {
    pickSession(clip, cond);
  }
  setTab("timer");
  window.scrollTo(0, 0);
}

// Đổi sang phiên khác thì hai ô xác nhận phải tích lại.
function pickSession(clip, cond) {
  const same = S.pick.clip === clip && S.pick.cond === cond;
  S.pick = { clip, cond, ready: same && S.pick.ready, blind: same && S.pick.blind };
}

// Cột phiên của bảng: Gán tay, Sửa nháp luôn có; điều kiện khác chỉ hiện khi có clip dùng tới.
function condCols() {
  const used = new Set(["baseline", "pilot"]);
  for (const c of S.ov.clips) for (const x of [...c.plan, ...c.sessions, ...c.exports]) used.add(x.dieu_kien);
  return [...COND_ORDER, "nhap"].filter((k) => used.has(k));
}

function sessionCells(c) {
  const cols = condCols();
  const has = (cond) => [...c.plan, ...c.sessions, ...c.exports].some((x) => x.dieu_kien === cond);
  const empty = cols.findIndex((k) => !has(k));
  const at = empty < 0 ? cols.length - 1 : empty; // "+ Tạo phiên" nằm ở ô đầu tiên còn trống
  return cols.map((cond, i) => {
    const s = c.sessions.find((x) => x.dieu_kien === cond);
    const e = c.exports.find((x) => x.dieu_kien === cond);
    const text = s ? `<b>${esc(fmtMin(s.minutes))}</b>${e ? ` <span class="ok" aria-label="đã kéo về">✓</span>` : ""}` : e ? "Đã kéo về" : "Chưa làm";
    const tip = sessionStarted(c, cond) ? "Xem kết quả" : "Mở Bấm giờ với phiên này";
    const cell = has(cond) ? `<button type="button" class="btn small cell ${s || e ? "" : "todo"}" data-act="result" data-key="${esc(`${c.clip_id}|${cond}`)}" title="${esc(`${c.clip_id} ${COND[cond]}: ${tip}`)}">${text}</button>` : "";
    return `<td>${cell}${i === at ? planEditor(c) : ""}</td>`;
  }).join("");
}

// Ô "Tạo phiên": thêm một phiên (clip + điều kiện) vào bảng phân công để nó hiện ở màn Bấm giờ.
function planEditor(c) {
  const planned = new Set(c.plan.map((p) => p.dieu_kien));
  const free = c.conds.filter((k) => !planned.has(k));
  if (S.planOpen !== c.clip_id) {
    return free.length ? `<button type="button" class="btn small" data-act="plan-open">+ Tạo phiên</button>` : "";
  }
  const logged = new Set([...c.sessions.map((s) => s.dieu_kien)]);
  const removable = c.plan.filter((p) => !logged.has(p.dieu_kien));
  return `<div class="plan-edit">
    ${free.length ? `<label class="field">Phiên mới<select data-role="plan-cond">${free.map((k) => `<option value="${k}">${COND[k]}</option>`).join("")}</select></label>
    <button type="button" class="btn primary" data-act="plan-add">Tạo phiên</button>` : ""}
    <button type="button" class="btn quiet" data-act="plan-close">Đóng</button>
    ${removable.length ? `<p class="note">Bỏ phiên chưa làm: ${removable.map((p) => `<button type="button" class="btn small danger" data-act="plan-remove" data-cond="${p.dieu_kien}">${COND[p.dieu_kien]} ×</button>`).join(" ")}</p>` : ""}
    ${c.user ? `<p class="note">Không có GT nên không có MOTA.</p>` : ""}
  </div>`;
=======
// ------------------------------------------------------------------ tổng quan & bộ lọc clip
const clipDoneAll = (c) => c.steps.every((s) => s.state === "done");
const clipNeedsWork = (c) => c.steps.some((s) => s.state !== "done");
const clipHasPerson = (c, person) => Boolean(
  person && (
    c.plan.some((p) => p.nguoi === person) ||
    c.sessions.some((s) => s.nguoi === person) ||
    c.exports.some((e) => e.nguoi === person)
  ),
);

function renderKpis(ov) {
  const clips = ov.clips || [];
  const total = clips.length;
  const doneCount = clips.filter(clipDoneAll).length;
  const needWork = clips.filter(clipNeedsWork);
  const withMissing = clips.filter((c) => c.steps.some((s) => s.state === "missing")).length;
  const withStale = clips.filter((c) => c.steps.some((s) => s.state === "stale")).length;
  const userCount = clips.filter((c) => c.user).length;
  const measuredCount = total - userCount;

  const totalPlan = clips.reduce((acc, c) => acc + c.plan.length, 0);
  const totalExports = clips.reduce((acc, c) => acc + c.exports.length, 0);
  const totalSessions = clips.reduce((acc, c) => acc + c.sessions.length, 0);

  const countEl = $("#tab-clips-count");
  countEl.hidden = total === 0;
  countEl.textContent = String(total);

  const kpis = [
    {
      cls: "",
      label: "Tổng số clip",
      val: total ? `${total}` : "Chưa có dữ liệu",
      empty: total === 0,
      sub: total ? `${measuredCount} clip thí nghiệm · ${userCount} tự thêm` : "Chưa có clip trong clips.csv hoặc runs/",
    },
    {
      cls: doneCount > 0 ? "kpi-done" : "",
      label: "Đã hoàn tất pipeline",
      val: total ? `${doneCount} / ${total}` : "Chưa có dữ liệu",
      empty: total === 0,
      sub: total ? "Đủ 4 bước Chuẩn bị → Track → Dọn dẹp → QC" : "Chưa có dữ liệu",
    },
    {
      cls: needWork.length > 0 ? "kpi-warn" : "",
      label: "Thiếu bước / cần chạy lại",
      val: total ? `${needWork.length}` : "Chưa có dữ liệu",
      empty: total === 0,
      sub: total
        ? (needWork.length ? `${withMissing} thiếu bước · ${withStale} có kết quả cũ` : "Tất cả clip đã chạy đủ 4 bước")
        : "Chưa có dữ liệu",
    },
    {
      cls: totalExports > 0 ? "kpi-done" : "",
      label: "Export & Phiên đã ghi",
      val: totalExports === 0 && totalSessions === 0
        ? "Chưa có dữ liệu"
        : (totalPlan ? `${totalExports} / ${totalPlan} export` : `${totalExports} export`),
      empty: totalExports === 0 && totalSessions === 0,
      sub: totalPlan
        ? `${totalSessions} phiên trong timesheet · ${totalPlan} phiên phân công`
        : (totalSessions ? `${totalSessions} phiên trong timesheet` : "Chưa có phiên phân công"),
    },
  ];

  $("#clip-kpis").innerHTML = kpis.map((k) => `
    <div class="kpi ${k.cls}">
      <span class="kpi-label">${esc(k.label)}</span>
      <strong class="kpi-val ${k.empty ? "is-empty" : ""}">${esc(k.val)}</strong>
      <span class="kpi-sub">${esc(k.sub)}</span>
    </div>`).join("");
}

function renderFilters(ov) {
  const clips = ov.clips || [];
  const counts = {
    all: clips.length,
    pending: clips.filter(clipNeedsWork).length,
    done: clips.filter(clipDoneAll).length,
    mine: clips.filter((c) => clipHasPerson(c, S.person)).length,
    user: clips.filter((c) => c.user).length,
  };
  if (S.filter === "mine" && !S.person) S.filter = "all";
  if (S.filter === "user" && counts.user === 0) S.filter = "all";

  const defs = [
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "pending", label: "Cần xử lý", count: counts.pending },
    { key: "done", label: "Đã xong 4 bước", count: counts.done },
    {
      key: "mine",
      label: S.person ? `Việc của ${S.person}` : "Việc của tôi",
      count: counts.mine,
      disabled: !S.person,
      title: S.person ? `Lọc clip có phân công cho ${S.person}` : "Chọn “Người thực hiện” ở góc trên để lọc",
    },
  ];
  if (counts.user > 0) defs.push({ key: "user", label: "Tự thêm", count: counts.user });

  $("#clip-filters").innerHTML = defs.map((f) => `
    <button type="button" class="filter-btn" data-filter="${f.key}"
      aria-pressed="${S.filter === f.key}"
      ${f.disabled ? "disabled" : ""}
      ${f.title ? `title="${esc(f.title)}"` : ""}>
      <span>${esc(f.label)}</span>
      <span class="f-num">${f.disabled ? "—" : f.count}</span>
    </button>`).join("");
}

function matchesSearch(c, q) {
  if (!q) return true;
  const hay = [
    c.clip_id,
    c.meta && c.meta.video_id,
    c.meta && c.meta.ghi_chu,
    c.meta && c.meta.scene,
    c.meta && c.meta.time_of_day,
    c.source && c.source.name,
    c.source && c.source.source,
    ...c.plan.map((p) => p.nguoi),
  ].filter(Boolean).join(" ").toLowerCase();
  return hay.includes(q);
}

function filteredClips(ov) {
  const q = S.search.trim().toLowerCase();
  return (ov.clips || []).filter((c) => {
    if (S.filter === "pending" && !clipNeedsWork(c)) return false;
    if (S.filter === "done" && !clipDoneAll(c)) return false;
    if (S.filter === "mine" && !clipHasPerson(c, S.person)) return false;
    if (S.filter === "user" && !c.user) return false;
    return matchesSearch(c, q);
  });
}

// ------------------------------------------------------------------ bảng / thẻ clip
function sessionChips(c) {
  if (c.user) return `<span class="clip-meta">Dữ liệu tự thêm (không dùng cho phiên đo)</span>`;
  const seen = new Set();
  const items = [];
  const add = (cond, who) => {
    const key = `${cond}|${who}`;
    if (seen.has(key)) return;
    seen.add(key);
    const s = c.sessions.find((x) => x.dieu_kien === cond && x.nguoi === who);
    const e = c.exports.find((x) => x.dieu_kien === cond && x.nguoi === who);
    const isMe = who === S.person;
    const tsBadge = s
      ? `<span class="${s.xong ? "st-ok" : "st-warn"}">${esc(fmtMin(s.minutes))}${s.xong ? "" : " (chưa xong)"}</span>`
      : `<span>Chưa bấm giờ</span>`;
    const expBadge = e
      ? `<span class="st-ok" title="${esc(e.file)}">✓ Đã có export</span>`
      : `<span>Chưa kéo export</span>`;
    items.push({
      cond,
      html: `<div class="session-card ${isMe ? "me" : ""}">
        <div class="session-top">
          <span class="session-who">${esc(COND[cond] || cond)} · ${esc(who)}</span>
          ${isMe ? `<span class="session-me-pill">Của bạn</span>` : ""}
        </div>
        <div class="session-meta">${tsBadge}<span>·</span>${expBadge}</div>
      </div>`,
    });
  };
  c.plan.forEach((p) => add(p.dieu_kien, p.nguoi));
  c.sessions.forEach((s) => add(s.dieu_kien, s.nguoi));
  c.exports.forEach((e) => add(e.dieu_kien, e.nguoi));
  items.sort((a, b) => COND_ORDER.indexOf(a.cond) - COND_ORDER.indexOf(b.cond));
  return items.length ? `<div class="chips">${items.map((i) => i.html).join("")}</div>` : `<span class="clip-meta">Chưa phân công phiên</span>`;
>>>>>>> d7b4eb8 (update UI)
}

function clipMeta(c) {
  const src = c.source;
  if (src) {
    const what = src.kind === "video"
<<<<<<< HEAD
      ? `giây ${src.start_s}–${Math.round((src.start_s + src.duration_s) * 10) / 10}, ${src.fps} ảnh/giây`
      : `${src.frames} ảnh${/\.zip$/i.test(src.source || "") ? " từ file zip" : ""}`;
    return `<span title="${esc(`${src.source}\n${what}`)}">${esc(src.name)}</span>`;
=======
      ? `Giây ${src.start_s}–${Math.round((src.start_s + src.duration_s) * 10) / 10} · ${src.fps} ảnh/giây`
      : src.kind === "dataset"
        ? `${src.frames} frame · ${src.sample_fps} FPS · ${src.split} (${src.sequence})`
        : `${src.frames} ảnh từ tệp .zip`;
    return `<strong>${esc(src.name)}</strong><br><span title="${esc(src.source)}">${esc(src.source)}</span><br>${esc(what)}`;
>>>>>>> d7b4eb8 (update UI)
  }
  if (!c.meta) return "Không có trong clips/clips.csv";
  const m = c.meta;
<<<<<<< HEAD
  const where = [m.time_of_day, m.scene].filter((x) => x && x !== "?").join(", ");
  const tip = [`Video ${m.video_id}`, `Frame ${m.frame_start}–${m.frame_end}`, where].filter(Boolean).join("\n");
  return `<span title="${esc(tip)}">${m.n_tracks_gt ? `${esc(m.n_tracks_gt)} track GT` : `frame ${esc(m.frame_start)}–${esc(m.frame_end)}`}</span>`;
=======
  const vid = m.video_id && m.video_id.length > 18 ? `${m.video_id.slice(0, 18)}…` : m.video_id;
  const lines = [
    `<span title="${esc(m.video_id)}">Video: ${esc(vid)}</span>`,
    `Frame ${esc(m.frame_start)}–${esc(m.frame_end)}${m.n_tracks_gt ? ` · ${esc(m.n_tracks_gt)} track GT` : ""}`,
  ];
  if (m.time_of_day || m.scene) lines.push(esc([m.time_of_day, m.scene].filter(Boolean).join(" · ")));
  if (m.ghi_chu) lines.push(`<span class="clip-note">${esc(m.ghi_chu)}</span>`);
  return lines.join("<br>");
}

function stepVisualState(c, s, job) {
  const busy = job && job.status === "running";
  if (busy && job.clip === c.clip_id && job.step === s.key) return "running";
  if (S.failedStep && S.failedStep.clip === c.clip_id && S.failedStep.step === s.key) return "error";
  return s.state;
>>>>>>> d7b4eb8 (update UI)
}

function clipRow(c, job) {
  const busy = job && job.status === "running";
  const dis = busy ? "disabled" : "";
<<<<<<< HEAD
  const segs = c.steps.map((s) => `
    <div class="stage">
      <button class="seg ${s.state}${s.key === runStep ? " running" : ""}" data-act="step" data-step="${s.key}" data-state="${s.state}" ${dis}
        title="${esc(s.label)}: ${esc(STATE_TEXT[s.state])}${s.detail ? `, ${esc(s.detail)}` : ""}. Bấm để chạy bước này.">${esc(s.label)}</button>
      <div class="seg-detail ${s.state === "stale" ? "stale" : ""}">${esc(s.state === "stale" ? "cũ, cần chạy lại" : (s.detail || "").split(", ")[0])}</div>
    </div>`).join("");
  const has = (f) => c.files.includes(f);
  const done = (k) => c.steps.find((s) => s.key === k).state !== "missing";
  const links = [];
  if (has("timeline.html")) links.push(`<a class="btn small" href="/files/${c.clip_id}/timeline.html" target="_blank" rel="noopener">Timeline</a>`);
  if (has("viz_pre.mp4")) links.push(`<a class="btn small" href="/files/${c.clip_id}/viz_pre.mp4" target="_blank" rel="noopener">Video bản nháp</a>`);
  else if (done("refine")) links.push(`<button class="btn small" data-act="viz" data-stage="pre" ${dis}>Vẽ video bản nháp</button>`);
  if (has("viz_raw.mp4")) links.push(`<a class="btn small" href="/files/${c.clip_id}/viz_raw.mp4" target="_blank" rel="noopener">Video track thô</a>`);
  else if (done("track")) links.push(`<button class="btn small" data-act="viz" data-stage="raw" ${dis}>Vẽ video track thô</button>`);
  if (has("review.csv")) links.push(`<a class="btn small" href="/files/${c.clip_id}/review.csv" target="_blank" rel="noopener">review.csv</a>`);
  for (const t of c.cvat || []) {
    if (t.url) links.push(`<a class="btn small" href="${esc(t.url)}" target="_blank" rel="noopener" title="${esc(t.name)}">CVAT: ${esc(COND[t.condition] || t.condition)}</a>`);
  }
  if ((c.cvat || []).length || c.exports.length || c.sessions.length) links.push(`<button class="btn small" data-act="result" data-clip-only="1">Xem kết quả</button>`);
  const pending = c.steps.some((s) => s.state !== "done");
  const open = S.cvatOpen.has(c.clip_id);
  const view = S.viewOpen.has(c.clip_id) && links.length > 0;
  const strip = pending || busy && job.clip === c.clip_id || S.stepsOpen.has(c.clip_id);
  const toSee = (c.steps.find((s) => s.key === "qc").detail || "").split(", ")[0];
  const cols = condCols().length + 3;
  let html = `<tr data-clip="${c.clip_id}">
    <td><div class="clip-id">${esc(c.clip_id)}</div><div class="clip-meta">${clipMeta(c)}</div></td>
    ${sessionCells(c)}
    <td class="steps">${strip ? `<div class="strip">${segs}</div>` : ""}${pending ? "" : `<button type="button" class="btn small cell" data-act="steps" aria-expanded="${strip}">${strip ? "Thu gọn" : `<span class="ok">✓</span> Xong ${c.steps.length} bước${toSee ? `, ${esc(toSee)}` : ""}`}</button>`}</td>
    <td><div class="row-actions">
      ${pending ? `<button class="btn primary" data-act="rest" ${dis}>Chạy tiếp</button>` : ""}
      ${links.length ? `<button class="btn" data-act="view" aria-expanded="${view}">Xem</button>` : ""}
      <button class="btn" data-act="cvat" aria-expanded="${open}">CVAT</button>
      ${c.user ? `<button class="btn quiet danger" data-act="delete" ${dis}>Xoá</button>` : ""}
    </div></td></tr>`;
  if (view) html += `<tr class="sub" data-clip="${c.clip_id}"><td colspan="${cols}"><div class="links across">${links.join("")}</div></td></tr>`;
  if (open) html += cvatRow(c, dis, cols);
=======
  const segs = c.steps.map((s) => {
    const vis = stepVisualState(c, s, job);
    const meta = STEP_META[vis] || STEP_META[s.state];
    const detail = vis === "error"
      ? "Bước này gặp lỗi — xem log ở cuối trang"
      : s.state === "stale"
        ? "Kết quả cũ (bước trước đã chạy lại)"
        : s.detail;
    const detailCls = vis === "error" ? "error" : s.state === "stale" ? "stale" : "";
    return `
      <div class="stage">
        <button type="button" class="seg ${s.state}${vis === "running" ? " running" : ""}${vis === "error" ? " error" : ""}"
          data-act="step" data-step="${s.key}" data-state="${s.state}" ${dis}
          title="Bấm để chạy bước ${esc(s.label)} (${esc(meta.text)})">
          <span class="seg-top">
            <span class="seg-name">${esc(s.label)}</span>
            <span class="seg-icon" aria-hidden="true">${meta.icon}</span>
          </span>
          <span class="seg-state">${esc(meta.text)}</span>
        </button>
        ${detail ? `<div class="seg-detail ${detailCls}">${esc(detail)}</div>` : ""}
      </div>`;
  }).join("");

  const has = (f) => c.files.includes(f);
  const done = (k) => c.steps.find((s) => s.key === k).state !== "missing";
  const links = [];
  if (has("timeline.html")) links.push(`<a class="res-link" href="/files/${c.clip_id}/timeline.html" target="_blank" rel="noopener">Timeline kiểm tra ↗</a>`);
  if (has("viz_pre.mp4")) links.push(`<a class="res-link" href="/files/${c.clip_id}/viz_pre.mp4" target="_blank" rel="noopener">Video bản nháp ↗</a>`);
  else if (done("refine")) links.push(`<button type="button" class="btn sm" data-act="viz" data-stage="pre" ${dis}>Vẽ video bản nháp</button>`);
  if (has("viz_raw.mp4")) links.push(`<a class="res-link" href="/files/${c.clip_id}/viz_raw.mp4" target="_blank" rel="noopener">Video track thô ↗</a>`);
  else if (done("track")) links.push(`<button type="button" class="btn sm" data-act="viz" data-stage="raw" ${dis}>Vẽ video track thô</button>`);
  if (has("review.csv")) links.push(`<a class="res-link" href="/files/${c.clip_id}/review.csv" target="_blank" rel="noopener">Danh sách nghi ngờ (CSV) ↗</a>`);
  for (const t of c.cvat || []) {
    if (t.url) {
      links.push(`<a class="res-link cvat-link" href="${esc(t.url)}" target="_blank" rel="noopener" title="${esc(t.name)}">CVAT: ${esc(COND[t.condition] || t.condition)} ${esc(t.person)} ↗</a>`);
    }
  }

  const pending = clipNeedsWork(c);
  const open = S.cvatOpen.has(c.clip_id);
  const myTask = (c.cvat || []).find((t) => t.url && t.person === S.person) || (c.cvat || []).find((t) => t.url);

  let primaryBtn = "";
  if (pending) {
    primaryBtn = `<button type="button" class="btn primary" data-act="rest" ${dis}>Chạy tiếp</button>`;
  } else if (myTask) {
    primaryBtn = `<a class="btn action-accent" href="${esc(myTask.url)}" target="_blank" rel="noopener">Mở CVAT ↗</a>`;
  }

  let html = `<tr data-clip="${c.clip_id}">
    <td data-label="Clip &amp; Nguồn">
      <div class="clip-head">
        <span class="clip-id">${esc(c.clip_id)}</span>
        ${c.user ? `<span class="tag user">Tự thêm</span>` : ""}
      </div>
      <div class="clip-meta">${clipMeta(c)}</div>
    </td>
    <td data-label="Phiên &amp; Export">${sessionChips(c)}</td>
    <td data-label="Pipeline (Chuẩn bị → Track → Dọn dẹp → QC)"><div class="strip">${segs}</div></td>
    <td data-label="Kết quả &amp; CVAT"><div class="links">${links.join("") || `<span class="clip-meta">Chưa có tệp kết quả</span>`}</div></td>
    <td data-label="Hành động"><div class="row-actions">
      ${primaryBtn}
      <button type="button" class="btn ${pending || myTask ? "" : "primary"}" data-act="cvat" aria-expanded="${open}">
        ${open ? "Đóng CVAT" : pending || myTask ? "Đẩy / Kéo CVAT" : "Đẩy lên CVAT"}
      </button>
      ${c.user ? `<button type="button" class="btn quiet danger sm" data-act="delete" ${dis}>Xoá clip</button>` : ""}
    </div></td>
  </tr>`;
  if (open) html += cvatRow(c, dis);
>>>>>>> d7b4eb8 (update UI)
  return html;
}

function cvatRow(c, dis, cols) {
  const p = c.plan.find((x) => !c.sessions.some((s) => s.dieu_kien === x.dieu_kien)) || c.plan[0];
  const sel = S.cvatSel[c.clip_id] || {};
  const conds = /^[CK]/.test(c.clip_id) ? c.conds : [...c.conds, "nhap"];
  const cond = conds.includes(sel.cond) ? sel.cond : p ? p.dieu_kien : c.user ? "nhap" : "pilot";
  const hasPre = c.steps.find((s) => s.key === "refine").state !== "missing";
  const hasImages = c.steps.find((s) => s.key === "prepare").state !== "missing";
<<<<<<< HEAD
  return `<tr class="sub" data-clip="${c.clip_id}"><td colspan="${cols}">
    <div class="cvat-form">
      <label class="field">Điều kiện<select data-role="cond">${conds.map((k) => `<option value="${k}" ${k === cond ? "selected" : ""}>${COND[k]}</option>`).join("")}</select></label>
      <button class="btn primary" data-act="push" ${dis || (hasImages ? "" : "disabled")}>Đẩy lên CVAT</button>
      <button class="btn" data-act="pull" ${dis}>Kéo bản đã sửa về</button>
=======
  return `<tr class="sub" data-clip="${c.clip_id}"><td colspan="5">
    <div class="cvat-drawer">
      <div class="cvat-form">
        <label class="field"><span>Điều kiện</span><select data-role="cond">${conds.map((k) => `<option value="${k}" ${k === cond ? "selected" : ""}>${COND[k]}</option>`).join("")}</select></label>
        <label class="field"><span>Người thực hiện</span><select data-role="person">${people.map((x) => `<option value="${esc(x)}" ${x === who ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
        <button type="button" class="btn primary" data-act="push" ${dis || (hasImages ? "" : "disabled")}>Đẩy lên CVAT</button>
        <button type="button" class="btn" data-act="pull" ${dis}>Kéo kết quả về</button>
      </div>
>>>>>>> d7b4eb8 (update UI)
      <p class="note" data-role="cvat-note">${cvatNote(cond, hasPre, hasImages)}</p>
    </div>
  </td></tr>`;
}

function cvatNote(cond, hasPre, hasImages) {
<<<<<<< HEAD
  if (!hasImages) return `<span class="warn">Chưa có ảnh: chạy bước Chuẩn bị trước.</span>`;
  if (cond === "pilot") return hasPre ? "Task có sẵn bản nháp." : `<span class="warn">Phiên sửa nháp cần pre.xml: chạy Dọn dẹp trước.</span>`;
  if (cond === "nhap") return hasPre ? "Task có sẵn bản nháp, không bấm giờ." : `<span class="warn">Cần bản nháp pre.xml: bấm Chạy tiếp trước.</span>`;
  return "Task trống, không có bản nháp.";
}

// Thứ tự dòng bảng Clip cố định (lưu trong trình duyệt): chạy bước nào cũng không làm dòng nhảy chỗ.
// Clip mới xuất hiện: còn bước chưa chạy thì chèn lên đầu, đã xong hết thì thêm xuống cuối.
function clipOrder(clips) {
  let saved = [];
  try { saved = JSON.parse(store.get("ta.clipOrder") || "[]"); } catch { saved = []; }
  const byId = new Map(clips.map((c) => [c.clip_id, c]));
  const kept = saved.filter((id) => byId.has(id));
  const fresh = clips.filter((c) => !kept.includes(c.clip_id));
  const unfinished = (c) => c.steps.some((s) => s.state !== "done");
  const order = [...fresh.filter(unfinished).map((c) => c.clip_id), ...kept, ...fresh.filter((c) => !unfinished(c)).map((c) => c.clip_id)];
  if (order.join() !== saved.join()) store.set("ta.clipOrder", JSON.stringify(order));
  return order.map((id) => byId.get(id));
=======
  if (!hasImages) return `<span class="warn">Chưa có ảnh: hãy chạy bước Chuẩn bị (hoặc bấm Chạy tiếp) trước khi đẩy lên CVAT.</span>`;
  if (cond === "pilot") return hasPre ? "Tạo task kèm bản nháp pre.xml (tên N1-02A_&lt;clip&gt;_pilot_&lt;người&gt;)." : `<span class="warn">Phiên sửa nháp cần bản nháp pre.xml: hãy chạy bước Dọn dẹp trước.</span>`;
  if (cond === "nhap") return hasPre ? "Tạo task kèm bản nháp pre.xml (tên N1-02A_&lt;clip&gt;_nhap_&lt;người&gt;). Khi kéo về lưu trong runs/&lt;clip&gt;/, không tính vào exports/." : `<span class="warn">Cần bản nháp pre.xml: bấm Chạy tiếp trước.</span>`;
  return "Tạo task trống không kèm bản nháp. Khi kéo về sẽ lưu thành exports/&lt;clip&gt;_&lt;điều kiện&gt;_&lt;người&gt;.zip.";
>>>>>>> d7b4eb8 (update UI)
}

function renderClips() {
  const ov = S.ov;
  if (!ov) return;
  renderKpis(ov);
  renderFilters(ov);

  const body = $("#clip-rows");
  const job = ov.job;
<<<<<<< HEAD
  $("#clip-head").innerHTML = `<tr><th>Clip</th>${condCols().map((k) => `<th>${COND[k]}</th>`).join("")}<th>Các bước của tool</th><th></th></tr>`;
=======
  const visible = filteredClips(ov);

>>>>>>> d7b4eb8 (update UI)
  if (!ov.clips.length) {
    body.innerHTML = `<tr><td colspan="5" class="empty">Chưa có clip nào trong hệ thống. Hãy điền danh sách trong <code>clips/clips.csv</code> hoặc bấm <strong>+ Thêm dữ liệu</strong> ở phía trên để thêm video/ảnh thử nghiệm.</td></tr>`;
  } else if (!visible.length) {
    body.innerHTML = `<tr><td colspan="5" class="empty">Không có clip nào khớp bộ lọc hiện tại. <button type="button" class="btn sm" id="reset-filters">Hiện tất cả clip</button></td></tr>`;
  } else {
<<<<<<< HEAD
    body.innerHTML = clipOrder(ov.clips).map((c) => clipRow(c, job)).join("");
=======
    body.innerHTML = visible.map((c) => clipRow(c, job)).join("");
>>>>>>> d7b4eb8 (update UI)
  }

  const notDone = ov.clips.filter(clipNeedsWork).length;
  $("#clips-hint").textContent = ov.has_clips_csv
<<<<<<< HEAD
    ? `${ov.clips.length} clip${notDone ? `, ${notDone} clip chưa chạy xong` : ""}`
    : "clips/clips.csv còn trống, nên bảng chỉ có các clip đã có thư mục trong runs/.";
  const busy = job && job.status === "running";
  for (const b of document.querySelectorAll("[data-global]")) b.disabled = busy;
=======
    ? `Đang theo dõi ${ov.clips.length} clip (${notDone} clip còn bước chưa xong hoặc cần chạy lại). Bấm từng ô bước nếu muốn chạy riêng bước đó.`
    : "Tệp clips/clips.csv chưa có dữ liệu, nên bảng chỉ hiển thị các clip đã có thư mục trong runs/.";

  const busy = job && job.status === "running";
  for (const b of document.querySelectorAll("[data-global]")) {
    b.disabled = busy || (b.dataset.global === "stats" && !ov.data_root.ok);
  }
>>>>>>> d7b4eb8 (update UI)
  if (!$("#add-panel").hidden) syncAdd();
}

async function run(action, params = {}) {
  try {
    const job = await api("/api/run", { action, ...params });
    if (S.failedStep && job.clip === S.failedStep.clip) S.failedStep = null;
    followJob(job);
    loadOverview();
  } catch (e) {
    toast(e.message, "err");
  }
}

$("#clip-filters").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-filter]");
  if (!btn || btn.disabled) return;
  S.filter = btn.dataset.filter;
  renderClips();
});

$("#clip-search").addEventListener("input", (ev) => {
  S.search = ev.target.value;
  renderClips();
});

$("#clip-rows").addEventListener("click", (ev) => {
  if (ev.target.closest("#reset-filters")) {
    S.filter = "all";
    S.search = "";
    $("#clip-search").value = "";
    renderClips();
    return;
  }
  const btn = ev.target.closest("[data-act]");
  if (!btn || btn.disabled) return;
  const clip = btn.closest("tr").dataset.clip;
  const act = btn.dataset.act;
  if (act === "step") {
    const step = btn.dataset.step;
    const label = $(".seg-name", btn)?.textContent.trim() || step;
    if (btn.dataset.state === "done" && !confirm(`Chạy lại bước ${label} của ${clip}? Các bước phía sau sẽ chuyển sang trạng thái “Cần chạy lại”.`)) return;
    run(step, { clip });
  } else if (act === "rest") {
    run("rest", { clip });
  } else if (act === "viz") {
    run("viz", { clip, stage: btn.dataset.stage });
  } else if (act === "result") {
    const cond = btn.dataset.clipOnly ? null : btn.dataset.key.split("|")[1];
    if (cond && !sessionStarted(S.ov.clips.find((x) => x.clip_id === clip), cond)) openTimer(clip, cond);
    else openResult(clip, cond ? btn.dataset.key : null);
  } else if (act === "view" || act === "steps") {
    const set = act === "view" ? S.viewOpen : S.stepsOpen;
    if (!set.delete(clip)) set.add(clip);
    renderClips();
  } else if (act === "plan-open" || act === "plan-close") {
    S.planOpen = act === "plan-open" ? clip : null;
    renderClips();
  } else if (act === "plan-add" || act === "plan-remove") {
    const cond = act === "plan-add" ? $("[data-role=plan-cond]", btn.closest("td")).value : btn.dataset.cond;
    if (act === "plan-remove" && !confirm(`Bỏ phiên ${clip} ${COND[cond]} khỏi bảng phân công?`)) return;
    api(act === "plan-add" ? "/api/plan" : "/api/plan/remove", { clip_id: clip, dieu_kien: cond }).then(async () => {
      toast(act === "plan-add" ? `Đã tạo phiên ${clip} ${COND[cond]}. Phiên này đã có ở màn Bấm giờ.` : `Đã bỏ phiên ${clip} ${COND[cond]}.`);
      S.planOpen = null;
      await loadOverview();
      if (!(S.timer && S.timer.active)) renderTimerForm();
    }, (e) => toast(e.message, "err"));
  } else if (act === "cvat") {
    if (S.cvatOpen.has(clip)) S.cvatOpen.delete(clip); else S.cvatOpen.add(clip);
    renderClips();
  } else if (act === "delete") {
<<<<<<< HEAD
    const c = S.ov.clips.find((x) => x.clip_id === clip);
    const tasks = (c && c.cvat) || [];
    if (!confirm(`Xoá ${clip} khỏi máy (ảnh, bản nháp, video, file đã tải lên)?`)) return;
    const withCvat = tasks.length > 0 && confirm(`Xoá luôn ${tasks.length} task của ${clip} trên CVAT (${tasks.map((t) => t.name).join(", ")})?\n\nNên xoá: mã ${clip} sẽ được dùng lại cho lần thêm dữ liệu sau, task cũ cùng tên sẽ làm bước đẩy lên CVAT bị lỗi.`);
    api(`/api/clips/${clip}?cvat=${withCvat ? 1 : 0}`, undefined, "DELETE").then((r) => {
      toast(`Đã xoá ${clip}${r.cvat_deleted.length ? ` và ${r.cvat_deleted.length} task trên CVAT` : ""}.`);
=======
    if (!confirm(`Xoá ${clip} khỏi máy (ảnh, bản nháp, video)? Task trên CVAT sẽ không bị xoá.`)) return;
    api(`/api/clips/${clip}`, undefined, "DELETE").then(() => {
      toast(`Đã xoá ${clip}.`);
>>>>>>> d7b4eb8 (update UI)
      loadOverview();
    }, (e) => toast(e.message, "err"));
  } else if (act === "push" || act === "pull") {
    const row = btn.closest("tr");
    const condition = $("[data-role=cond]", row).value;
    run(act === "push" ? "cvat_push" : "cvat_pull", { clip, condition });
  }
});

$("#clip-rows").addEventListener("change", (ev) => {
  const role = ev.target.dataset.role;
  if (role !== "cond") return;
  const clip = ev.target.closest("tr").dataset.clip;
  S.cvatSel[clip] = { ...(S.cvatSel[clip] || {}), [role]: ev.target.value };
  const c = S.ov.clips.find((x) => x.clip_id === clip);
  const hasPre = c.steps.find((s) => s.key === "refine").state !== "missing";
  const hasImages = c.steps.find((s) => s.key === "prepare").state !== "missing";
  $("[data-role=cvat-note]", ev.target.closest("tr")).innerHTML = cvatNote(ev.target.value, hasPre, hasImages);
});

for (const b of document.querySelectorAll("[data-global]")) {
  b.addEventListener("click", () => run(b.dataset.global));
}

// ------------------------------------------------------------------ thêm dữ liệu
const VIDEO_EXT = [".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"];
const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".bmp", ".webp"];
const fileKind = (name) => {
  const i = name.lastIndexOf(".");
  const ext = i < 0 ? "" : name.slice(i).toLowerCase();
  return VIDEO_EXT.includes(ext) ? "video" : ext === ".zip" ? "images" : IMAGE_EXT.includes(ext) ? "photo" : null;
};
const relPath = (f) => f.relPath || f.webkitRelativePath || f.name;
const byName = (a, b) => relPath(a).localeCompare(relPath(b), undefined, { numeric: true, sensitivity: "base" });
const hasAdd = () => Boolean(S.add.file || S.add.files.length);
const fmtSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

function openAdd(open) {
  $("#add-panel").hidden = !open;
  $("#add-toggle").setAttribute("aria-expanded", String(open));
  if (open) syncAdd();
}

// Nhận một hoặc nhiều file (chọn, kéo thả, hoặc cả thư mục). Nhiều ảnh → một clip, xếp theo tên.
function setAddFiles(list, dirName) {
  const all = [...(list || [])];
  if (all.length <= 1 && (!all.length || fileKind(all[0].name) !== "photo")) return setAddFile(all[0] || null);
  const photos = all.filter((f) => fileKind(f.name) === "photo").sort(byName);
  if (!photos.length) {
    toast("Không thấy ảnh .jpg/.png nào trong những gì bạn chọn.", "err");
    return;
  }
  if (photos.length < all.length && all.some((f) => fileKind(f.name) === "video" || fileKind(f.name) === "images")) {
    toast("Chọn một video hoặc một file .zip, hoặc chọn nhiều ảnh. Không trộn lẫn được.", "err");
    return;
  }
  S.add.file = null;
  S.add.files = photos;
  S.add.kind = "photos";
  const first = relPath(photos[0]);
  const dir = dirName || (first.includes("/") ? first.split("/").slice(-2)[0] : "");
  const size = photos.reduce((s, f) => s + f.size, 0);
  $("#drop").classList.add("has");
  $("#drop-main").textContent = `${photos.length} ảnh${dir ? ` trong ${dir}` : ""}`;
  $("#drop-sub").textContent = `${fmtSize(size)}, từ ${photos[0].name} đến ${photos[photos.length - 1].name}. Bấm để chọn lại.`;
  if (!$("#add-name").value.trim()) {
    $("#add-name").value = (dir || photos[0].name.replace(/\.[^.]+$/, "").replace(/[-_ ]?\d+$/, "")).slice(0, 80);
  }
  syncAdd();
}

function setAddFile(f) {
  const kind = f ? fileKind(f.name) : null;
  if (f && !kind) {
<<<<<<< HEAD
    toast("Chỉ nhận video (.mp4, .mov, .avi, .mkv, .webm), file .zip ảnh, hoặc ảnh .jpg/.png.", "err");
=======
    toast("Chỉ nhận video (.mp4, .mov, .avi, .mkv, .webm, .m4v) hoặc tệp .zip chứa ảnh.", "err");
>>>>>>> d7b4eb8 (update UI)
    return;
  }
  if (kind === "photo") return setAddFiles([f]);
  S.add.file = f;
  S.add.files = [];
  S.add.kind = kind;
  $("#drop").classList.toggle("has", Boolean(f));
<<<<<<< HEAD
  $("#drop-main").textContent = f ? f.name : "Kéo thả file hoặc thư mục ảnh vào đây, hoặc bấm để chọn";
  $("#drop-sub").textContent = f
    ? `${fmtSize(f.size)}, ${kind === "video" ? "video" : "ảnh trong file .zip"}. Bấm để chọn file khác.`
    : "Video, file .zip ảnh, hoặc nhiều ảnh .jpg/.png";
=======
  $("#drop-main").textContent = f ? `Đã chọn: ${f.name}` : "Kéo thả tệp vào đây, hoặc bấm để chọn tệp";
  $("#drop-sub").textContent = f
    ? `${fmtSize(f.size)} · ${kind === "video" ? "Tệp video" : "Tệp .zip chứa ảnh"}. Bấm để đổi tệp khác.`
    : "Hỗ trợ video (.mp4, .mov, .avi, .mkv, .webm, .m4v) hoặc tệp .zip chứa ảnh (.jpg, .png) — tối đa 4 GB";
>>>>>>> d7b4eb8 (update UI)
  if (f && !$("#add-name").value.trim()) $("#add-name").value = f.name.replace(/\.[^.]+$/, "").slice(0, 80);
  syncAdd();
}

function addParams() {
  const num = (id) => Number($(id).value);
  return {
    start: Math.max(0, num("#add-start") || 0),
    duration: num("#add-duration") || 10,
    fps: num("#add-fps") || 5,
    max: num("#add-max") || 300,
  };
}

function syncAdd() {
  const kind = S.add.kind || "video";
  for (const el of document.querySelectorAll("#add-panel [data-kind]")) el.hidden = el.dataset.kind !== (kind === "video" ? "video" : "images");
  const auto = $("#add-auto").checked;
  const p = addParams();
<<<<<<< HEAD
  const total = S.add.files.length;
  const n = kind === "video" ? Math.min(Math.round(p.duration * p.fps), 600) : Math.min(p.max, 600, total || 600);
  // Đo 02/12: 0,7 s/ảnh khi máy rảnh, khoảng 4 s/ảnh khi CVAT (Docker) chạy cùng lúc.
  const lo = Math.max(1, Math.ceil((n * 0.7) / 60));
  const hi = Math.max(lo, Math.ceil((n * 4) / 60));
  const cost = auto ? ` Track trên CPU mất khoảng ${lo === hi ? lo : `${lo}–${hi}`} phút.` : "";
  $("#add-summary").textContent = !hasAdd()
    ? ""
    : kind === "video"
      ? `Lấy ${n} ảnh, từ giây ${p.start} đến giây ${Math.round((p.start + n / p.fps) * 10) / 10}.${cost}`
      : kind === "photos"
        ? (n === total ? `Tải lên cả ${n} ảnh, xếp theo tên file.${cost}` : `Tải lên ${n} / ${total} ảnh đầu (xếp theo tên file); tăng "Lấy tối đa" để lấy hết.${cost}`)
        : `Lấy tối đa ${n} ảnh, xếp theo tên file.${cost}`;
  const warn = [];
  if (auto && lastCvat && !lastCvat.ok) warn.push("CVAT đang không kết nối được: dữ liệu vẫn được thêm và chạy tool, nhưng bước đẩy sẽ lỗi. Bật CVAT trước, hoặc bỏ tick để chỉ thêm dữ liệu.");
=======
  const n = kind === "video" ? Math.min(Math.round(p.duration * p.fps), 600) : Math.min(p.max, 600);
  // Đo thực tế: 0,7 s/ảnh khi máy rảnh, ~4 s/ảnh khi CVAT (Docker) chạy cùng lúc.
  const lo = Math.max(1, Math.ceil((n * 0.7) / 60));
  const hi = Math.max(lo, Math.ceil((n * 4) / 60));
  const cost = auto ? ` Ước lượng xử lý track trên CPU: khoảng ${lo === hi ? lo : `${lo}–${hi}`} phút.` : "";
  $("#add-summary").textContent = !S.add.file
    ? "Chọn một tệp video hoặc .zip để xem trước số ảnh dự kiến."
    : kind === "video"
      ? `Sẽ trích tối đa ${n} ảnh, từ giây ${p.start} đến giây ${Math.round((p.start + n / p.fps) * 10) / 10} (${p.fps} ảnh/giây).${cost}`
      : `Sẽ lấy tối đa ${n} ảnh từ tệp .zip (sắp xếp theo tên tệp).${cost}`;

  const warn = [];
  if (auto && !S.person) warn.push("Chưa chọn “Người thực hiện” ở góc trên — tên task CVAT cần biết người làm.");
  if (auto && lastCvat && !lastCvat.ok) warn.push("CVAT đang chưa kết nối: dữ liệu vẫn được thêm và chạy pipeline, nhưng bước đẩy lên CVAT sẽ báo lỗi.");
  const busy = S.ov && S.ov.job && S.ov.job.status === "running";
  if (busy) warn.push("Đang có tác vụ khác chạy nền. Đợi tác vụ hiện tại xong trước khi thêm dữ liệu.");

>>>>>>> d7b4eb8 (update UI)
  $("#add-warn").hidden = !warn.length;
  $("#add-warn").textContent = warn.join(" ");

  const go = $("#add-go");
<<<<<<< HEAD
  go.textContent = S.add.uploading ? "Đang tải lên…" : auto ? "Thêm và đẩy lên CVAT" : "Thêm dữ liệu";
  go.disabled = !hasAdd() || S.add.uploading || busy;
=======
  go.textContent = S.add.uploading ? "Đang tải tệp lên…" : auto ? "Thêm dữ liệu và đẩy lên CVAT" : "Chỉ thêm dữ liệu";
  go.disabled = !S.add.file || S.add.uploading || busy || (auto && !S.person);
>>>>>>> d7b4eb8 (update UI)
}

function uploadFile(file, onProgress, extra = "") {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/upload?name=${encodeURIComponent(file.name)}${extra}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let d = null;
      try { d = JSON.parse(xhr.responseText); } catch { /* không phải JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(d);
      else reject(new Error(d && typeof d.detail === "string" ? d.detail : `Tải lên lỗi ${xhr.status}.`));
    };
    xhr.onerror = () => reject(new Error("Mất kết nối với TrackAssist khi đang tải lên."));
    xhr.send(file);
  });
}

// Nhiều ảnh: tạo một thư mục trên máy chủ rồi gửi từng ảnh (4 ảnh cùng lúc), kèm số thứ tự để giữ đúng thứ tự.
async function uploadPhotos(files, onProgress) {
  const box = await api(`/api/upload/folder?name=${encodeURIComponent($("#add-name").value || "anh")}`, {});
  const total = files.reduce((s, f) => s + f.size, 0) || 1;
  const done = new Array(files.length).fill(0);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      await uploadFile(files[i], (r) => {
        done[i] = r * files[i].size;
        onProgress(done.reduce((s, x) => s + x, 0) / total);
      }, `&folder=${encodeURIComponent(box.upload)}&index=${i}`);
      done[i] = files[i].size;
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
  return { upload: box.upload };
}

function writeWaitTab(win, msg, done) {
  try {
    win.document.title = done ? "TrackAssist" : "Đang chuẩn bị task CVAT…";
    win.document.body.innerHTML = `<p style="font:16px/1.5 system-ui,sans-serif;margin:48px;max-width:60ch">${esc(msg)}</p>`;
  } catch { /* tab đã sang trang khác */ }
}

function finishPendingTab(job) {
  const p = S.pendingTab;
  if (!p || p.clip !== job.clip) return;
  S.pendingTab = null;
  if (!p.win || p.win.closed) return;
  const c = S.ov && S.ov.clips.find((x) => x.clip_id === job.clip);
  const task = c && (c.cvat || []).find((x) => x.condition === "nhap" && x.url);
  if (job.status === "ok" && task) {
    p.win.location.href = task.url;
    return;
  }
  writeWaitTab(p.win, job.status === "ok"
    ? `Đã thêm ${job.clip} nhưng chưa tìm thấy task trên CVAT. Quay lại tab TrackAssist để kiểm tra hoặc đẩy lại.`
    : `Có lỗi khi thêm ${job.clip} hoặc đẩy lên CVAT. Xem log ở cuối tab TrackAssist.`, true);
}

function resetAdd() {
  $("#add-file").value = "";
  $("#add-dir").value = "";
  $("#add-name").value = "";
  setAddFile(null);
}

async function submitAdd(ev) {
  ev.preventDefault();
  const f = S.add.file;
  if (!hasAdd()) return;
  const auto = $("#add-auto").checked;
  const win = auto ? window.open("", "_blank") : null;
  if (win) writeWaitTab(win, "Đang tải tệp lên và chạy pipeline. Tab này sẽ tự mở job CVAT khi xong; xem log tại tab TrackAssist.", false);
  S.add.uploading = true;
  $("#add-progress-wrap").hidden = false;
  $("#add-progress-label").textContent = "Đang tải tệp lên máy chủ…";
  $("#add-progress-pct").textContent = "0%";
  $("#add-progress > i").style.width = "0%";
  syncAdd();
  try {
<<<<<<< HEAD
    const bar = (r) => { $("#add-progress > i").style.width = `${Math.round(r * 100)}%`; };
=======
    const up = await uploadFile(f, (r) => {
      const pct = Math.round(r * 100);
      $("#add-progress > i").style.width = `${pct}%`;
      $("#add-progress-pct").textContent = `${pct}%`;
      if (pct >= 100) $("#add-progress-label").textContent = "Đang khởi chạy tác vụ xử lý…";
    });
>>>>>>> d7b4eb8 (update UI)
    const p = addParams();
    // Chỉ gửi số ảnh sẽ dùng, không gửi thừa.
    const up = S.add.kind === "photos" ? await uploadPhotos(S.add.files.slice(0, Math.min(p.max, 600)), bar) : await uploadFile(f, bar);
    const body = { upload: up.upload, name: $("#add-name").value, auto };
    if (S.add.kind === "video") Object.assign(body, { start: p.start, duration: p.duration, fps: p.fps });
    else body.max_frames = p.max;
    const job = await api("/api/clips/add", body);
    if (win) S.pendingTab = { win, clip: job.clip_id };
    followJob(job);
    toast(`Đang xử lý ${job.clip_id}${auto ? " và chuẩn bị đẩy lên CVAT" : ""}. Theo dõi tiến trình bên dưới.`);
    resetAdd();
    openAdd(false);
    loadOverview();
  } catch (e) {
    toast(e.message, "err");
    if (win) writeWaitTab(win, e.message, true);
  } finally {
    S.add.uploading = false;
    $("#add-progress-wrap").hidden = true;
    $("#add-progress > i").style.width = "0";
    syncAdd();
  }
}

$("#add-toggle").addEventListener("click", () => openAdd($("#add-panel").hidden));
$("#add-close").addEventListener("click", () => openAdd(false));
<<<<<<< HEAD
$("#add-file").addEventListener("change", (e) => setAddFiles(e.target.files));
$("#add-dir-btn").addEventListener("click", () => $("#add-dir").click());
$("#add-dir").addEventListener("change", (e) => setAddFiles(e.target.files));
=======
$("#add-reset").addEventListener("click", resetAdd);
$("#add-file").addEventListener("change", (e) => setAddFile(e.target.files[0] || null));
>>>>>>> d7b4eb8 (update UI)
$("#add-panel").addEventListener("input", syncAdd);
$("#add-panel").addEventListener("change", syncAdd);
$("#add-panel").addEventListener("submit", submitAdd);

const dropZone = $("#drop");
for (const t of ["dragenter", "dragover"]) dropZone.addEventListener(t, (e) => { e.preventDefault(); dropZone.classList.add("over"); });
for (const t of ["dragleave", "drop"]) dropZone.addEventListener(t, () => dropZone.classList.remove("over"));
// Kéo thả một thư mục: đọc các ảnh bên trong (cả thư mục con).
function readEntry(entry, path = "") {
  if (entry.isFile) {
    return new Promise((res) => entry.file((f) => { f.relPath = path + f.name; res([f]); }, () => res([])));
  }
  if (!entry.isDirectory) return Promise.resolve([]);
  const reader = entry.createReader();
  const read = () => new Promise((res) => reader.readEntries(res, () => res([])));
  return (async () => {
    const out = [];
    for (let batch = await read(); batch.length; batch = await read()) {
      for (const x of batch) out.push(...(await readEntry(x, `${path}${entry.name}/`)));
    }
    return out;
  })();
}

dropZone.addEventListener("drop", async (e) => {
  e.preventDefault();
  const dt = e.dataTransfer;
  if (!dt) return;
  const entries = [...(dt.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
  if (entries.some((x) => x.isDirectory)) {
    const files = (await Promise.all(entries.map((x) => readEntry(x)))).flat();
    const dir = entries.length === 1 && entries[0].isDirectory ? entries[0].name : "";
    setAddFiles(files, dir);
  } else {
    setAddFiles(dt.files);
  }
});
for (const t of ["dragover", "drop"]) window.addEventListener(t, (e) => e.preventDefault());

<<<<<<< HEAD
// ------------------------------------------------------------------ log việc
const STEP_LABEL = { import: "Nhận dữ liệu", prepare: "Chuẩn bị", track: "Track", refine: "Dọn dẹp", qc: "QC", cvat: "CVAT", eval: "Chấm", viz: "Vẽ video", report: "Báo cáo" };
let jobHide = null;

// Đóng/mở log và chừa chỗ ở đáy trang để thanh không che dòng cuối.
function layoutJob() {
  const box = $("#job");
  box.classList.toggle("collapsed", !S.jobOpen);
  $("#job-toggle").textContent = S.jobOpen ? "Thu gọn log" : "Mở log";
  $("#job-toggle").setAttribute("aria-expanded", String(S.jobOpen));
  document.body.style.paddingBottom = box.hidden ? "" : `${box.offsetHeight + 16}px`;
=======
// ------------------------------------------------------------------ log tác vụ
function setJobCollapsed(collapsed) {
  const box = $("#job");
  box.classList.toggle("collapsed", collapsed);
  $("#job-toggle").textContent = collapsed ? "Mở xem log" : "Thu gọn log";
  $("#job-toggle").setAttribute("aria-expanded", String(!collapsed));
>>>>>>> d7b4eb8 (update UI)
}

function showJob(job) {
  if (!job || (job.status !== "running" && S.dismissedJobId === job.id)) {
    $("#job").hidden = true;
    return;
  }
  const box = $("#job");
  box.hidden = false;
  const st = $("#job-state");
  st.textContent = { running: "Đang chạy", ok: "Hoàn tất", error: "Có lỗi" }[job.status] || job.status;
  st.className = `job-state ${job.status}`;
<<<<<<< HEAD
  // "Chạy tiếp C09: track → refine → qc" thì phần sau dấu hai chấm đã có ở ô bước.
  $("#job-title").textContent = job.n_steps > 1 ? job.title.replace(/: [a-z]+( → [a-z]+)*$/, "") : job.title;
  $("#job-step").textContent = job.status === "running" && job.n_steps > 1 && job.step ? `bước ${job.step_no}/${job.n_steps}: ${STEP_LABEL[job.step] || job.step}` : "";
  $("#job-time").textContent = `${Math.round(job.seconds)} s`;
  $("#job-close").hidden = job.status === "running";
=======
  $("#job-title").textContent = job.title;
  const stepEl = $("#job-step");
  if (job.status === "running" && job.step) {
    stepEl.hidden = false;
    stepEl.textContent = `bước: ${job.step}`;
  } else {
    stepEl.hidden = true;
  }
  $("#job-time").textContent = `${Math.round(job.seconds)} giây`;
  $("#job-close").hidden = job.status === "running";

>>>>>>> d7b4eb8 (update UI)
  if (job.log !== undefined) {
    const pre = $("#job-log");
    const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 30;
    pre.textContent = job.log || (job.status === "running" ? "Đang chờ đầu ra…" : "");
    if (atEnd) pre.scrollTop = pre.scrollHeight;
  }
  layoutJob();
}

function followJob(job) {
  clearTimeout(jobHide);
  S.job = job;
<<<<<<< HEAD
  S.jobOpen = false;
=======
  S.dismissedJobId = null;
  if (job.status === "running" && job.clip && job.step) {
    S.lastRunningStep = { clip: job.clip, step: job.step };
  }
>>>>>>> d7b4eb8 (update UI)
  showJob(job);
  clearInterval(S.jobPoll);
  S.jobPoll = job.status === "running" ? setInterval(pollJob, 1000) : null;
}

async function pollJob() {
  if (!S.job) return;
  try {
    const j = await api(`/api/jobs/${S.job.id}`);
<<<<<<< HEAD
    const moved = j.status === "running" && j.step !== S.job.step;
=======
    if (j.status === "running" && j.clip && j.step) {
      S.lastRunningStep = { clip: j.clip, step: j.step };
    }
>>>>>>> d7b4eb8 (update UI)
    S.job = j;
    if (j.status === "error") {
      if (S.lastRunningStep && S.lastRunningStep.clip === j.clip) S.failedStep = S.lastRunningStep;
      setJobCollapsed(false);
    } else if (j.status === "ok" && S.failedStep && S.failedStep.clip === j.clip) {
      S.failedStep = null;
    }
    showJob(j);
    if (moved) loadOverview(); // vạch "đang chạy" trong bảng theo kịp thanh tiến độ
    if (j.status !== "running") {
      clearInterval(S.jobPoll);
      S.jobPoll = null;
<<<<<<< HEAD
      if (j.status === "ok") {
        jobHide = setTimeout(() => { if (!S.jobOpen) hideJob(); }, 5000);
      } else {
        S.jobOpen = true;
        layoutJob();
        $("#job-log").scrollTop = $("#job-log").scrollHeight;
      }
=======
      toast(j.status === "ok" ? `Hoàn tất: ${j.title}` : `Lỗi khi chạy “${j.title}”. Xem log bên dưới.`, j.status === "ok" ? "" : "err");
>>>>>>> d7b4eb8 (update UI)
      await loadOverview();
      finishPendingTab(j);
      if (S.tab === "results") loadResults();
      pollChanges();
    }
  } catch (e) {
    clearInterval(S.jobPoll);
    S.jobPoll = null;
    toast(e.message, "err");
  }
}

function hideJob() {
  $("#job").hidden = true;
  layoutJob();
}

$("#job-close").addEventListener("click", hideJob);
$("#job-toggle").addEventListener("click", () => {
<<<<<<< HEAD
  S.jobOpen = !S.jobOpen;
  layoutJob();
  if (S.jobOpen) $("#job-log").scrollTop = $("#job-log").scrollHeight;
=======
  setJobCollapsed(!$("#job").classList.contains("collapsed"));
});

$("#job-close").addEventListener("click", () => {
  if (S.job && S.job.status !== "running") {
    S.dismissedJobId = S.job.id;
    $("#job").hidden = true;
  }
>>>>>>> d7b4eb8 (update UI)
});

// ------------------------------------------------------------------ bấm giờ
function workSeconds() {
  const t = S.timer;
  if (!t || !t.active) return 0;
  return t.work_seconds + (t.paused ? 0 : (performance.now() - S.timerAt) / 1000);
}

async function loadTimer() {
  try {
    S.timer = await api("/api/timer");
    S.timerAt = performance.now();
  } catch (e) {
    toast(e.message, "err");
  }
  renderTimer();
}

async function timerAction(path, body) {
  try {
    const res = await api(`/api/timer/${path}`, body ?? {});
    if (path === "start") S.pick = { clip: "", cond: "", ready: false, blind: false };
    if (path === "stop") {
      S.finishing = false;
      S.autoPaused = false;
<<<<<<< HEAD
      const sync = res.sync || {};
      const tail = sync.job ? " Đang kéo bản đã sửa từ CVAT về để chấm, xem ở tab Kết quả." : sync.skipped ? ` Chưa kéo về: ${sync.skipped}` : "";
      toast(`Đã ghi vào timesheet: ${res.clip_id} ${COND[res.dieu_kien]}, làm ${fmtMin(res.phut_lam)}.${tail}`, sync.skipped ? "err" : "");
      if (sync.job) followJob(sync.job);
=======
      toast(`Đã ghi timesheet: ${res.clip_id} (${COND[res.dieu_kien] || res.dieu_kien}) · ${res.nguoi} · ${fmtMin(res.phut_lam)}.`);
>>>>>>> d7b4eb8 (update UI)
      loadTimesheet();
      loadOverview();
      await loadTimer();
      return;
    }
    if (path === "cancel") {
      S.finishing = false;
      S.autoPaused = false;
    }
    S.timer = res;
    S.timerAt = performance.now();
    renderTimer();
    if (res.warning) toast(res.warning, "err");
    if (res.plan_added) { toast(`Đã tạo phiên ${res.clip_id} ${COND[res.dieu_kien]} và bắt đầu bấm giờ.`); loadOverview(); }
  } catch (e) {
    toast(e.message, "err");
  }
}

function planSessions() {
  if (!S.ov) return [];
  const done = new Map();
  for (const c of S.ov.clips) for (const s of c.sessions) done.set(`${s.clip_id}|${s.dieu_kien}`, s);
  const conds = new Map(S.ov.clips.map((c) => [c.clip_id, c.conds]));
  // Bỏ phiên không còn hợp lệ (vd đối chứng trên clip luyện tập) hoặc clip không có trong cấu hình đang chạy.
  return S.ov.plan
    .filter((p) => (conds.get(p.clip_id) || []).includes(p.dieu_kien))
    .map((p) => ({ ...p, done: done.get(`${p.clip_id}|${p.dieu_kien}`) }));
}

function renderTimerForm() {
  const left = freshBox("#timer-left");
<<<<<<< HEAD
  const mine = planSessions();
  const clips = S.ov ? S.ov.clips : [];
  const clipLabel = (c) => c.source && c.source.name ? `${c.clip_id} · ${c.source.name}` : c.meta && c.meta.video_id ? `${c.clip_id} · ${c.meta.video_id}` : c.clip_id;
  const pickClip = clips.find((c) => c.clip_id === S.pick.clip);
  const conds = pickClip ? pickClip.conds : COND_ORDER;
  if (S.pick.cond && !conds.includes(S.pick.cond)) S.pick.cond = "";
  if (pickClip && conds.length === 1) S.pick.cond = conds[0];
  const chips = mine.length
      ? `<div class="mine">${mine.map((p) => `<button type="button" data-clip="${esc(p.clip_id)}" data-cond="${esc(p.dieu_kien)}" class="${p.done ? "done" : ""}" ${p.done ? "disabled" : ""} aria-pressed="${S.pick.clip === p.clip_id && S.pick.cond === p.dieu_kien}" title="${p.done ? `đã ghi ${esc(fmtMin(p.done.minutes))}` : "chưa làm"}">${esc(p.clip_id)} ${esc(COND[p.dieu_kien])}</button>`).join("")}</div>`
      : `<p class="note">Chưa có phiên nào. Chọn clip và điều kiện bên dưới, hoặc bấm “+ Tạo phiên” ở tab Clip.</p>`;
  left.innerHTML = `
    <h2>Phiên mới</h2>
    <p class="note">Chọn phiên cần làm. Phiên gạch ngang đã ghi giờ.</p>
    ${chips}
    <div class="form-grid">
      <label class="field">Clip<select id="t-clip"><option value="">chọn…</option>${clips.map((c) => `<option value="${esc(c.clip_id)}" ${c.clip_id === S.pick.clip ? "selected" : ""}>${esc(clipLabel(c))}</option>`).join("")}</select></label>
      <label class="field">Điều kiện<select id="t-cond"><option value="">chọn…</option>${conds.map((k) => `<option value="${k}" ${k === S.pick.cond ? "selected" : ""}>${COND[k]}</option>`).join("")}</select></label>
    </div>
    <p class="cond-note" id="t-note" ${S.pick.cond ? "" : "hidden"}>${esc(COND_NOTE[S.pick.cond] || "")}</p>
    <div class="t-cvat" id="t-cvat"></div>
    <ul class="checks">
      <li><label><input type="checkbox" id="t-ready" ${S.pick.ready ? "checked" : ""}> Job đã mở trên CVAT và ảnh đã tải xong</label></li>
      <li><label><input type="checkbox" id="t-blind" ${S.pick.blind ? "checked" : ""}> Chưa xem GT hay bản gán khác trên clip này</label></li>
    </ul>
    <button class="btn primary" id="t-start" disabled>Bắt đầu bấm giờ</button>`;
  const sync = (ev) => {
    const clipChanged = ev && ev.target && ev.target.id === "t-clip";
    if (clipChanged) { pickSession($("#t-clip").value, ""); renderTimerForm(); return; }
    if (S.pick.cond !== $("#t-cond").value) {
      pickSession(S.pick.clip, $("#t-cond").value);
      $("#t-ready").checked = $("#t-blind").checked = false;
    }
=======
  const mine = mySessions();
  const clipIds = new Set([...(S.ov ? S.ov.clips.map((c) => c.clip_id) : []), ...(S.ov ? S.ov.plan.map((p) => p.clip_id) : [])]);
  const chips = !S.person
    ? `<div class="inline-alert warn">Chọn “Người thực hiện” ở góc trên để hiện danh sách phiên được phân công cho bạn.</div>`
    : mine.length
      ? `<div class="mine">${mine.map((p) => `
          <button type="button" data-clip="${esc(p.clip_id)}" data-cond="${esc(p.dieu_kien)}"
            class="${p.done ? "done" : ""}"
            aria-pressed="${S.pick.clip === p.clip_id && S.pick.cond === p.dieu_kien}"
            title="${p.done ? `Đã ghi ${esc(fmtMin(p.done.minutes))}` : "Bấm để chọn phiên này"}">
            <strong>${esc(p.clip_id)} · ${esc(COND[p.dieu_kien] || p.dieu_kien)}</strong>
            <span>${p.done ? `Đã ghi (${esc(fmtMin(p.done.minutes))})` : "Chưa thực hiện"}</span>
          </button>`).join("")}</div>`
      : `<p class="note">Không có phiên nào của ${esc(S.person)} trong bảng phân công.</p>`;

  left.innerHTML = `
    <h2>Chuẩn bị phiên làm việc</h2>
    <p class="note">Chọn nhanh một phiên được phân công bên dưới hoặc tự nhập mã clip và điều kiện.</p>
    ${chips}
    <div class="form-grid">
      <label class="field">
        <span>Mã clip</span>
        <input id="t-clip" list="t-clips" value="${esc(S.pick.clip)}" placeholder="Ví dụ: C01" autocomplete="off" maxlength="3">
        <datalist id="t-clips">${[...clipIds].sort().map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
      </label>
      <label class="field">
        <span>Điều kiện</span>
        <select id="t-cond">
          <option value="">Chọn điều kiện…</option>
          ${COND_ORDER.map((k) => `<option value="${k}" ${k === S.pick.cond ? "selected" : ""}>${COND[k]}</option>`).join("")}
        </select>
      </label>
    </div>
    <p class="cond-note" id="t-note" ${S.pick.cond ? "" : "hidden"}>${esc(COND_NOTE[S.pick.cond] || "")}</p>
    <div class="preview-strip" id="t-preview"></div>
    <ul class="checks" aria-label="Điều kiện bắt buộc trước khi bấm giờ">
      <li><label><input type="checkbox" id="t-ready" ${S.pick.ready ? "checked" : ""}><span><strong>Bước 1:</strong> Đã mở đúng job trên CVAT và toàn bộ ảnh đã tải xong</span></label></li>
      <li><label><input type="checkbox" id="t-blind" ${S.pick.blind ? "checked" : ""}><span><strong>Bước 2:</strong> Chưa xem nhãn chuẩn (GT) hay bản gán của người khác trên clip này</span></label></li>
    </ul>
    <button type="button" class="btn primary" id="t-start" disabled>Bắt đầu bấm giờ</button>`;

  const sync = () => {
    S.pick.clip = $("#t-clip").value.trim().toUpperCase();
    S.pick.cond = $("#t-cond").value;
>>>>>>> d7b4eb8 (update UI)
    S.pick.ready = $("#t-ready").checked;
    S.pick.blind = $("#t-blind").checked;
    const note = $("#t-note");
    note.hidden = !S.pick.cond;
    note.textContent = COND_NOTE[S.pick.cond] || "";
<<<<<<< HEAD
    for (const m of left.querySelectorAll(".mine button")) m.setAttribute("aria-pressed", String(m.dataset.clip === S.pick.clip && m.dataset.cond === S.pick.cond));
    $("#t-cvat").innerHTML = timerCvatHint(S.pick.clip, S.pick.cond);
    $("#t-start").disabled = !(/^[A-Z]\d{2}$/.test(S.pick.clip) && S.pick.cond && $("#t-ready").checked && $("#t-blind").checked);
=======
    $("#t-preview").innerHTML = `
      <span>Clip: <strong>${esc(S.pick.clip || "—")}</strong></span>
      <span>Điều kiện: <strong>${esc(COND[S.pick.cond] || "—")}</strong></span>
      <span>Người thực hiện: <strong>${esc(S.person || "Chưa chọn")}</strong></span>`;
    $("#t-start").disabled = !(
      S.person &&
      /^[A-Z]\d{2}$/.test(S.pick.clip) &&
      S.pick.cond &&
      $("#t-ready").checked &&
      $("#t-blind").checked
    );
>>>>>>> d7b4eb8 (update UI)
  };
  left.addEventListener("input", sync);
  left.addEventListener("change", sync);
  for (const b of left.querySelectorAll(".mine button")) {
    b.addEventListener("click", () => {
      pickSession(b.dataset.clip, b.dataset.cond);
      renderTimerForm();
    });
  }
  $("#t-start").addEventListener("click", () => timerAction("start", { clip_id: S.pick.clip, dieu_kien: S.pick.cond }));
  left.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act=t-push]");
    if (b && !b.disabled) run("cvat_push", { clip: S.pick.clip, condition: S.pick.cond });
  });
  sync();
}

// Task CVAT của phiên đang chọn: link mở job, hoặc nút đẩy task ngay tại đây.
function timerCvatHint(clip, cond) {
  const c = S.ov && S.ov.clips.find((x) => x.clip_id === clip);
  if (!c || !cond) return "";
  const t = (c.cvat || []).find((x) => x.condition === cond);
  if (t && t.url) return `<a class="btn" href="${esc(t.url)}" target="_blank" rel="noopener">Mở job CVAT ${esc(t.name)}</a>`;
  const done = (k) => c.steps.find((s) => s.key === k).state !== "missing";
  const busy = S.ov.job && S.ov.job.status === "running";
  const why = !done("prepare") ? "chưa có ảnh: chạy Chuẩn bị ở tab Clip" : cond === "pilot" && !done("refine") ? "chưa có bản nháp: chạy Dọn dẹp ở tab Clip" : "";
  return `<p class="note">Chưa có task CVAT cho phiên này.${why ? ` <span class="warn">(${why})</span>` : ""}</p>
    <button class="btn" data-act="t-push" ${why || busy ? "disabled" : ""}>Đẩy task ${esc(COND[cond])} lên CVAT</button>`;
}

function renderTimerActive() {
  const t = S.timer;
  const left = freshBox("#timer-left");
  left.innerHTML = `
    <h2>${S.finishing ? "Hoàn tất & Lưu phiên làm việc" : "Thông tin phiên đang bấm giờ"}</h2>
    <dl class="facts">
      <dt>Clip</dt><dd>${esc(t.clip_id)}</dd>
<<<<<<< HEAD
=======
      <dt>Người thực hiện</dt><dd>${esc(t.nguoi)}</dd>
>>>>>>> d7b4eb8 (update UI)
      <dt>Điều kiện</dt><dd>${esc(COND[t.dieu_kien] || t.dieu_kien)}</dd>
      <dt>Bắt đầu lúc</dt><dd>${esc(fmtTimestamp(t.bat_dau))}</dd>
    </dl>
    <p class="cond-note">${esc(COND_NOTE[t.dieu_kien] || "")}</p>
<<<<<<< HEAD
    <p class="note">Kết thúc khi đã Save trên CVAT và tự kiểm xong.</p>
=======
    <p class="note">Chỉ bấm “Kết thúc phiên” khi bạn đã Save lần cuối trên CVAT và tự kiểm xong. Đóng tab hoặc tắt trình duyệt không làm mất giờ.</p>
>>>>>>> d7b4eb8 (update UI)
    ${S.finishing ? `
    <div class="finish">
      <div class="radio" role="radiogroup" aria-label="Kết quả phiên">
        <label><input type="radio" name="xong" value="1" checked> Đã xong và tự kiểm</label>
        <label><input type="radio" name="xong" value="0"> Chưa xong</label>
      </div>
      <label class="field">
        <span>Ghi chú <span id="f-need">(không bắt buộc)</span></span>
        <textarea id="f-note" rows="2" placeholder="Ví dụ: còn track 7–9 ở frame 30–49 chưa kiểm"></textarea>
      </label>
      <div class="clock-actions">
        <button type="button" class="btn primary" id="f-save">Lưu vào timesheet</button>
        <button type="button" class="btn" id="f-back">Quay lại bấm giờ</button>
      </div>
    </div>` : ""}
<<<<<<< HEAD
    <p><button class="btn quiet" id="t-cancel">Bỏ phiên</button></p>`;
=======
    <p style="margin-top:14px"><button type="button" class="btn quiet danger sm" id="t-cancel">Huỷ phiên này (không ghi timesheet)</button></p>`;

>>>>>>> d7b4eb8 (update UI)
  if (S.finishing) {
    const need = () => {
      const notDone = left.querySelector("input[name=xong]:checked").value === "0";
      $("#f-need").textContent = notDone ? "(bắt buộc: mô tả phần còn lại)" : "(không bắt buộc)";
    };
    left.addEventListener("change", need);
    $("#f-save").addEventListener("click", () => {
      const xong = left.querySelector("input[name=xong]:checked").value === "1";
      timerAction("stop", { xong, ghi_chu: $("#f-note").value });
    });
    $("#f-back").addEventListener("click", () => {
      S.finishing = false;
      if (S.autoPaused) {
        S.autoPaused = false;
        timerAction("resume");
      } else {
        renderTimer();
      }
    });
    if (workSeconds() >= t.limit_minutes * 60) left.querySelector("input[name=xong][value='0']").checked = true;
    need();
  }
  $("#t-cancel").addEventListener("click", () => {
    if (confirm(`Huỷ phiên ${t.clip_id} (${COND[t.dieu_kien] || t.dieu_kien})? Thời gian đã bấm sẽ không được ghi.`)) {
      timerAction("cancel");
    }
  });
}

function renderTimer() {
  const t = S.timer;
  const active = t && t.active;
  if (active) renderTimerActive(); else renderTimerForm();
  const acts = $("#clock-actions");
  if (!active) {
    acts.innerHTML = "";
  } else {
    acts.innerHTML = `
      <button type="button" class="btn" id="c-pause" ${S.finishing ? "disabled" : ""}>${t.paused ? "Làm tiếp" : "Tạm nghỉ"}</button>
      <button type="button" class="btn primary" id="c-stop" ${S.finishing ? "disabled" : ""}>Kết thúc phiên</button>`;
    $("#c-pause").addEventListener("click", () => timerAction(t.paused ? "resume" : "pause"));
    $("#c-stop").addEventListener("click", () => {
      S.finishing = true;
      S.autoPaused = !t.paused;
      if (!t.paused) timerAction("pause"); else renderTimer();
    });
  }
  tick();
}

function tick() {
  const t = S.timer;
  const active = t && t.active;
  const clock = $("#clock");
  clock.classList.toggle("running", Boolean(active && !t.paused));
  clock.classList.toggle("paused", Boolean(active && t.paused && !S.finishing));
  clock.classList.toggle("finished", Boolean(active && S.finishing));

  const badge = $("#clock-badge");
  const sec = workSeconds();
  $("#digits").textContent = fmtClock(sec);
  const live = $("#tab-live");

  if (!active) {
<<<<<<< HEAD
    $("#clock-session").textContent = "Chưa bấm giờ";
    $("#clock-sub").textContent = "";
=======
    badge.textContent = "Chưa bắt đầu";
    $("#clock-session").textContent = "Chưa có phiên đang chạy";
    $("#clock-sub").textContent = "Thời gian làm việc thực tế (đã trừ lúc nghỉ).";
>>>>>>> d7b4eb8 (update UI)
    $("#limit").className = "limit";
    $("#limit > i").style.width = "0";
    $("#limit-pct").textContent = "0 / 60 phút";
    $("#clock-alert").hidden = true;
    live.hidden = true;
    document.title = "TrackAssist — N1-02A";
    return;
  }

  badge.textContent = S.finishing ? "✓ Đã kết thúc" : t.paused ? "❚❚ Đang nghỉ" : "● Đang làm";
  const limit = t.limit_minutes * 60;
<<<<<<< HEAD
  $("#clock-session").innerHTML = `<strong>${esc(t.clip_id)}</strong> ${esc(COND[t.dieu_kien] || t.dieu_kien)}`;
=======
  $("#clock-session").innerHTML = `<strong>${esc(t.clip_id)}</strong> · ${esc(COND[t.dieu_kien] || t.dieu_kien)} · ${esc(t.nguoi)}`;
>>>>>>> d7b4eb8 (update UI)
  const pauseMin = (t.pause_seconds + (t.paused ? (performance.now() - S.timerAt) / 1000 : 0)) / 60;
  $("#clock-sub").textContent = `${S.finishing ? "Đồng hồ đã dừng để ghi nhận kết quả. " : t.paused ? "Đang nghỉ. " : ""}Bắt đầu ${hhmm(t.bat_dau)}, đã nghỉ ${Math.round(pauseMin)} phút${t.n_pauses ? ` (${t.n_pauses} lần)` : ""}.`;

  const bar = $("#limit");
  const near = sec >= limit - 300 && sec < limit;
  const over = sec >= limit;
  bar.className = `limit ${over ? "over" : near ? "near" : ""}`;
  $("#limit > i").style.width = `${Math.min(100, (sec / limit) * 100)}%`;
  $("#limit-pct").textContent = `${Math.floor(sec / 60)} / ${t.limit_minutes} phút`;

  const alert = $("#clock-alert");
  if (over) {
    alert.hidden = false;
    alert.className = "alert";
    alert.textContent = `Đã chạm giới hạn ${t.limit_minutes} phút. Hãy dừng lại, chọn “Chưa xong” và ghi phần còn lại vào ghi chú.`;
  } else if (near) {
    alert.hidden = false;
    alert.className = "alert near";
    alert.textContent = `Sắp chạm giới hạn: còn ${Math.ceil((limit - sec) / 60)} phút tới mốc ${t.limit_minutes} phút.`;
  } else {
    alert.hidden = true;
  }

  live.hidden = false;
  live.className = `tab-live ${t.paused ? "paused" : ""}`;
  live.textContent = S.finishing ? "Xong" : t.paused ? "Nghỉ" : `${pad(sec / 60)}:${pad(sec % 60)}`;
  document.title = `${t.paused ? "Nghỉ" : fmtClock(sec)} · ${t.clip_id} — TrackAssist`;
}

async function loadTimesheet() {
  try {
    const ts = await api("/api/timesheet");
    $("#ts-problems").innerHTML = ts.problems.length
      ? `<div class="problems"><strong>Phát hiện vấn đề trong dữ liệu timesheet</strong><ul>${ts.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>`
      : "";

    const validMinutes = ts.rows.reduce((sum, r) => sum + (r.phut_lam != null ? Number(r.phut_lam) : 0), 0);
    $("#ts-summary").textContent = ts.rows.length
      ? `${ts.rows.length} phiên đã ghi · Tổng ${fmtMin(validMinutes)}`
      : "Chưa có dữ liệu";

    $("#ts-rows").innerHTML = ts.rows.length
<<<<<<< HEAD
      ? ts.rows.map((r) => `<tr>
          <td>${esc(r.clip_id)}</td><td>${esc(COND[r.dieu_kien] || r.dieu_kien)}</td>
          <td>${esc(r.bat_dau)}</td><td>${esc(r.ket_thuc)}</td>
          <td class="num">${esc(r.phut_nghi)}</td><td class="num">${esc(r.phut_lam ?? "—")}</td>
          <td>${r.xong === "1" ? "có" : "chưa"}</td><td>${esc(r.ghi_chu)}</td></tr>`).join("")
      : `<tr><td colspan="8" class="empty">Chưa có phiên nào. Phiên đầu tiên sẽ hiện ở đây sau khi bạn bấm “Ghi vào timesheet”.</td></tr>`;
=======
      ? ts.rows.map((r) => {
          const hasIssue = r.phut_lam == null;
          const status = r.xong === "1"
            ? `<span class="ts-badge done">✓ Đã xong</span>`
            : `<span class="ts-badge pending">Chưa xong</span>`;
          return `<tr class="${hasIssue ? "ts-row-bad" : ""}">
            <td><strong>${esc(r.clip_id)}</strong></td>
            <td>${esc(r.nguoi)}</td>
            <td>${esc(COND[r.dieu_kien] || r.dieu_kien)}</td>
            <td class="ts-time" title="${esc(r.bat_dau)}">${esc(fmtTimestamp(r.bat_dau))}</td>
            <td class="ts-time" title="${esc(r.ket_thuc)}">${esc(fmtTimestamp(r.ket_thuc))}</td>
            <td class="num">${esc(fmtNum(r.phut_nghi, 2))}</td>
            <td class="num"><strong>${esc(fmtNum(r.phut_lam, 1))}</strong></td>
            <td>${status}</td>
            <td>${esc(r.ghi_chu || "—")}</td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="9" class="empty">Chưa có dữ liệu timesheet. Sau khi hoàn thành phiên bấm giờ và bấm “Lưu vào timesheet”, lịch sử sẽ hiện tại đây.</td></tr>`;
>>>>>>> d7b4eb8 (update UI)
  } catch (e) {
    toast(e.message, "err");
  }
}

// Phiên đã bấm giờ ở extension: nhập từ file CSV, phiên đã có trong timesheet thì bỏ qua.
$("#ts-import").addEventListener("click", () => $("#ts-file").click());
$("#ts-file").addEventListener("change", async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = "";
  if (!file) return;
  try {
    const r = await api("/api/timesheet/import", { text: await file.text() });
    const part = (label, xs) => (xs.length ? `${label}: ${xs.join(", ")}.` : "");
    toast([part("Đã thêm", r.added), part("Đã có sẵn, bỏ qua", r.skipped), part("Cần kiểm lại", r.problems)].filter(Boolean).join(" ") || "File không có phiên nào.", r.problems.length ? "err" : "");
    loadTimesheet();
    loadOverview();
  } catch (e) {
    toast(e.message, "err");
  }
});

// ------------------------------------------------------------------ kết quả, đồng bộ CVAT
const num = (v, d = 3) => (v == null ? "—" : Number(v).toLocaleString("vi-VN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const signed = (v, d = 3) => (v == null ? "—" : `${v > 0 ? "+" : ""}${num(v, d)}`);
const fmtAge = (sec) => (sec == null ? "" : sec < 90 ? `${sec} giây trước` : sec < 5400 ? `${Math.round(sec / 60)} phút trước` : `${Math.round(sec / 3600)} giờ trước`);

async function loadResults() {
  try {
    S.res = await api("/api/results");
  } catch (e) {
    $("#res-hint").textContent = `Không đọc được kết quả: ${e.message}`;
    return;
  }
  renderResults();
}

async function pollChanges() {
  try {
    S.changes = await api("/api/cvat/changes");
  } catch {
    S.changes = { ok: false, tasks: [] };
  }
  const pending = S.changes.tasks.filter((t) => t.state === "co_thay_doi" || t.state === "chua_keo");
  const badge = $("#tab-sync");
  badge.hidden = !pending.length;
  badge.textContent = pending.length;
  if (S.tab === "results" && S.res) renderResults();
  // Tự cập nhật: mỗi lần một phiên, khi máy rảnh, job đã đứng yên đủ lâu và không phải phiên đang bấm giờ.
  const busy = (S.job && S.job.status === "running") || (S.ov && S.ov.job && S.ov.job.status === "running");
  if (S.autoSync && !busy) {
    // Phiên vừa tự cập nhật mà vẫn báo thay đổi (vd kéo về lỗi) thì đợi 5 phút mới thử lại, tránh lặp lỗi.
    const now = Date.now();
    const t = pending.find((x) => x.auto_ok && !(S.autoTried[x.key] > now - 300000));
    if (t) {
      S.autoTried[t.key] = now;
      run("sync", { clip: t.clip_id, condition: t.condition });
    }
  }
}

const changeOf = (key) => (S.changes && S.changes.tasks ? S.changes.tasks.find((t) => t.key === key) : null);

// Clip đo C/K: chưa xong mọi phiên trên clip thì chưa so các phiên với nhau (tránh ảnh hưởng phiên còn lại).
function hideForMe(r) {
  if (!/^[CK]/.test(r.clip_id) || !S.res) return false;
  return S.res.rows.some((x) => x.clip_id === r.clip_id && x.key !== r.key && !x.xong);
}

// Điểm so với GT được hiện không (cùng điều kiện với ô Chất lượng).
const qualityShown = (r) => Boolean(!r.an_chat_luong && !(hideForMe(r) && r.co_gt) && !r.chua_lam && r.co_danh_gia && r.co_gt && r.quality);

function iouCell(r) {
  if (!qualityShown(r) || r.quality.iou_mean == null) return "—";
  const d = r.draft && r.draft.iou_mean != null ? r.quality.iou_mean - r.draft.iou_mean : null;
  const sub = d == null ? "" : `<div class="sub-line" title="Bản nháp của máy: IoU TB ${num(r.draft.iou_mean)}">nháp ${num(r.draft.iou_mean)} <span class="${arrow(d, "higher")}">${signed(d)}</span></div>`;
  return `<span class="big">${num(r.quality.iou_mean)}</span>${sub}`;
}

function qualityCell(r) {
  if (r.an_chat_luong) return `<span class="hidden-q">${r.dang_bam_gio ? "Ẩn khi đang bấm giờ" : "Ẩn tới khi ghi giờ xong"}</span>`;
  if (hideForMe(r) && r.co_gt) return `<span class="hidden-q">Ẩn tới khi xong mọi phiên của ${esc(r.clip_id)}</span>`;
  if (r.chua_lam || !r.co_danh_gia) return "";
  if (!r.co_gt) return `<span class="hidden-q">Không có GT</span>`;
  const q = r.quality;
  return `<dl class="qual">
    <dt>MOTA</dt><dd>${num(q.mota)}</dd><dt>IDF1</dt><dd>${num(q.idf1)}</dd>
    <dt>IDSW</dt><dd>${num(q.num_switches, 0)}</dd><dt>Thừa / sót</dt><dd>${num(q.num_false_positives, 0)} / ${num(q.num_misses, 0)}</dd>
    ${q.label_acc != null ? `<dt>Đúng nhãn</dt><dd>${pct(q.label_acc)}</dd>` : ""}</dl>`;
}

const arrow = (v, better) => (v == null || Math.abs(v) < 0.0005 ? "" : (better === "higher" ? v >= 0 : v <= 0) ? "up" : "down");

function compareCell(r) {
  const lines = [];
  if (r.draft && r.quality) {
    const d = r.quality.mota - r.draft.mota;
    const di = r.quality.idf1 - r.draft.idf1;
    lines.push(`<span title="Bản nháp của máy: MOTA ${num(r.draft.mota)}, IDF1 ${num(r.draft.idf1)}">So với nháp: MOTA <span class="${arrow(d, "higher")}">${signed(d)}</span>, IDF1 <span class="${arrow(di, "higher")}">${signed(di)}</span></span>`);
  }
  const b = r.vs_baseline;
  if (b && !hideForMe(r)) {
    const t = S.res.targets;
    lines.push("<b>So với gán tay</b>");
    if (b.minutes_pct != null) lines.push(`<span>Thời gian <span class="${-b.minutes_pct >= t.time_reduction ? "up" : "down"}">${signed(b.minutes_pct * 100, 0)}%</span> (cần ≤ −${Math.round(t.time_reduction * 100)}%)</span>`);
    if (b.edits_total_pct != null) lines.push(`<span>Thao tác <span class="${-b.edits_total_pct >= t.edit_reduction ? "up" : "down"}">${signed(b.edits_total_pct * 100, 0)}%</span> (cần ≤ −${Math.round(t.edit_reduction * 100)}%)</span>`);
    if (b.mota_delta != null) lines.push(`<span>MOTA <span class="${b.mota_delta >= -t.quality_drop ? "up" : "down"}">${signed(b.mota_delta)}</span> (cần ≥ −${t.quality_drop})</span>`);
    if (b.idf1_delta != null) lines.push(`<span>IDF1 <span class="${b.idf1_delta >= -t.quality_drop ? "up" : "down"}">${signed(b.idf1_delta)}</span></span>`);
    if (b.iou_mean_delta != null) lines.push(`<span>IoU TB <span class="${arrow(b.iou_mean_delta, "higher")}">${signed(b.iou_mean_delta)}</span> (tham khảo)</span>`);
  } else if (r.dieu_kien === "pilot" && !b && !r.chua_lam) {
    lines.push(`<span class="hidden-q">Chưa có phiên gán tay để so</span>`);
  }
  return lines.length ? `<div class="cmp">${lines.join("")}</div>` : "";
}

function cvatCell(r) {
  const parts = [];
  const ch = changeOf(r.key);
  if (ch) {
    const age = ch.state === "co_thay_doi" || ch.state === "chua_keo" ? ` <span class="sub-line">lưu ${fmtAge(ch.idle_seconds)}</span>` : "";
    parts.push(`<span class="sync ${ch.state}">${esc(SYNC_TEXT[ch.state] || ch.state)}</span>${age}`);
  } else if (r.task) {
    parts.push(`<span class="sync">${S.changes && !S.changes.ok ? "Không hỏi được CVAT" : "Đang kiểm…"}</span>`);
  } else {
    parts.push(`<span class="sub-line">${r.chua_lam ? "Chưa đẩy task" : "Không có task"}</span>`);
  }
  if (r.can_cham_lai) parts.push(`<span class="sub-line down">Bản kéo về mới hơn lần chấm</span>`);
  if (r.danh_gia_luc) parts.push(`<span class="sub-line">Chấm lúc ${esc(r.danh_gia_luc.slice(11, 16))} ${esc(r.danh_gia_luc.slice(8, 10))}/${esc(r.danh_gia_luc.slice(5, 7))}</span>`);
  return parts.join("<br>");
}

function actionsCell(r) {
  const busy = S.job && S.job.status === "running";
  const dis = busy ? "disabled" : "";
  const a = [];
  if (r.task) {
    a.push(`<button class="btn ${(changeOf(r.key) || {}).state === "co_thay_doi" || (changeOf(r.key) || {}).state === "chua_keo" ? "primary" : ""}" data-res="sync" ${dis} title="Kéo bản mới nhất từ CVAT về rồi chấm lại">Cập nhật</button>`);
    if (r.task.url) a.push(`<a class="btn small" href="${esc(r.task.url)}" target="_blank" rel="noopener">Mở CVAT</a>`);
  } else if (r.can_cham_lai) {
    a.push(`<button class="btn" data-global-res="eval" ${dis}>Chấm lại</button>`);
  }
  if (r.export) {
    a.push(r.viz_export
      ? `<a class="btn small" href="/files/${esc(r.clip_id)}/${esc(r.viz_export)}" target="_blank" rel="noopener">Video bản đã sửa</a>`
      : `<button class="btn small" data-res="viz_export" ${dis}>Vẽ video bản đã sửa</button>`);
  }
  // Đáp án chỉ mở ở phiên đã kết thúc (hoặc bản nháp tự do), không bao giờ ở phiên chưa làm.
  if (r.gt_viz && !hideForMe(r) && !r.an_chat_luong && (r.xong === true || r.dieu_kien === "nhap")) {
    a.push(r.viz_gt
      ? `<a class="btn small" href="/files/${esc(r.clip_id)}/viz_gt.mp4" target="_blank" rel="noopener">Video GT (đáp án)</a>`
      : `<button class="btn small" data-res="viz_gt" ${dis}>Vẽ video GT</button>`);
  }
  return `<div class="links">${a.join("")}</div>`;
}

function sessionCell(r) {
  const who = `<div class="who-cond" title="${esc(r.export || "")}">${esc(r.clip_id)} <span>${esc(COND[r.dieu_kien] || r.dieu_kien)}</span></div>`;
  const sub = r.dang_bam_gio ? "đang bấm giờ" : r.chua_lam ? "chưa làm" : r.export ? "" : "chưa kéo về";
  return sub ? `${who}<div class="sub-line">${sub}</div>` : who;
}

const editsDetail = (e) => {
  const L = { kf_added: "thêm keyframe", kf_changed: "sửa keyframe", kf_removed: "bỏ keyframe", tracks_added: "thêm track", tracks_deleted: "xoá track", id_merges: "nối ID", id_splits: "tách ID", label_changes: "đổi nhãn", tracks_created: "track", keyframes: "keyframe" };
  return Object.entries(e).filter(([, v]) => v).map(([k, v]) => `${v} ${L[k] || k}`).join(", ");
};

// Mở tab Kết quả ở đúng clip (và làm nổi một phiên nếu có).
function openResult(clip, key) {
  S.resFilter = { ...S.resFilter, clip };
  store.set("ta.resClip", clip);
  S.resFocus = key || null;
  setTab("results");
}

function visibleRows(list) {
  const f = S.resFilter;
  return list.filter((r) => !f.clip || r.clip_id === f.clip);
}

function renderResults() {
  const R0 = S.res;
  if (!R0) return;
  const clips = [...new Set([...R0.rows, ...R0.nhap].map((r) => r.clip_id))].sort();
  if (S.resFilter.clip && !clips.includes(S.resFilter.clip)) clips.push(S.resFilter.clip);
  $("#res-clip").innerHTML = `<option value="">Tất cả</option>` + clips.map((c) => `<option ${c === S.resFilter.clip ? "selected" : ""}>${esc(c)}</option>`).join("");
  const R = { ...R0, rows: visibleRows(R0.rows), nhap: visibleRows(R0.nhap) };
  const n = R.rows.length + R.nhap.length;
  const off = S.changes && !S.changes.ok ? " Không hỏi được CVAT (đang tắt?) nên chưa biết phiên nào vừa được lưu." : "";
  const total = R0.rows.length + R0.nhap.length;
  const filt = n < total ? ` Đang lọc: hiện ${n}/${total} phiên.` : "";
  $("#res-hint").textContent = n
    ? `${R.rows.length} phiên, ${R.pairs} cặp gán tay và sửa nháp.${filt}${off}`
    : total ? `Không có phiên nào khớp bộ lọc (${total} phiên tất cả).${off}` : `Chưa có phiên nào. Đẩy task lên CVAT ở tab Clip, sửa xong thì bấm Cập nhật ở đây.${off}`;
  $("#auto-sync").checked = S.autoSync;
  const checks = R.checks.length
    ? `<div class="checks-box"><strong>Tiêu chí (trung vị ${R.pairs} cặp)</strong>${R.checks.map((c) => `<span class="${c.ok ? "ok" : "no"}">${esc(c.name)}</span>`).join("")}${R.report_html ? `<a class="btn small" href="/report" target="_blank" rel="noopener">Mở báo cáo</a>` : ""}</div>`
    : `<div class="checks-box"><span class="hidden-q">Tiêu chí hiện khi có clip đã đo cả gán tay và sửa nháp.</span>${R.report_html ? `<a class="btn small" href="/report" target="_blank" rel="noopener">Mở báo cáo</a>` : ""}</div>`;
  const problems = R.timesheet_problems.length ? `<div class="problems"><strong>Cần kiểm lại timesheet</strong><ul>${R.timesheet_problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : "";
  $("#res-checks").innerHTML = checks + problems;
  $("#res-rows").innerHTML = R.rows.length
    ? R.rows.map((r) => `<tr data-key="${esc(r.key)}" class="${r.key === S.resFocus ? "focus" : ""}">
        <td>${sessionCell(r)}</td>
        <td class="num"><span class="big">${r.minutes == null ? "—" : esc(fmtMin(r.minutes))}</span>${r.xong === false ? `<div class="sub-line down">chưa xong</div>` : ""}</td>
        <td class="num"><span class="big" title="${esc(editsDetail(r.edits))}">${r.edits_total == null ? "—" : num(r.edits_total, 0)}</span></td>
        <td class="num">${r.kf_kept_ratio == null ? "—" : pct(r.kf_kept_ratio)}</td>
        <td class="num">${iouCell(r)}</td>
        <td>${qualityCell(r)}</td>
        <td>${compareCell(r)}</td>
        <td>${cvatCell(r)}</td>
        <td>${actionsCell(r)}</td></tr>`).join("")
    : `<tr><td colspan="9" class="empty">Chưa có phiên nào.</td></tr>`;
  $("#res-nhap").innerHTML = R.nhap.length
    ? R.nhap.map((r) => `<tr data-key="${esc(r.key)}" class="${r.key === S.resFocus ? "focus" : ""}">
        <td>${sessionCell(r)}</td>
        <td class="num"><span class="big">${r.edits_total == null ? "—" : num(r.edits_total, 0)}</span></td>
        <td class="num">${r.kf_kept_ratio == null ? "—" : pct(r.kf_kept_ratio)}</td>
        <td class="num">${iouCell(r)}</td>
        <td class="sub-line">${esc(editsDetail(r.edits)) || "—"}</td>
        <td>${qualityCell(r)}${r.co_gt ? compareCell(r) : ""}</td>
        <td>${cvatCell(r)}</td>
        <td>${actionsCell(r)}</td></tr>`).join("")
    : `<tr><td colspan="8" class="empty">Chưa có bản nháp tự do nào.</td></tr>`;
  if (S.resFocus && !S.resScrolled) {
    const tr = document.querySelector(`#tab-results tr.focus`);
    if (tr) { tr.scrollIntoView({ block: "center" }); S.resScrolled = true; }
  }
}

$("#res-clip").addEventListener("change", (ev) => {
  S.resFilter.clip = ev.target.value;
  store.set("ta.resClip", S.resFilter.clip);
  S.resFocus = null;
  renderResults();
});

for (const id of ["#res-rows", "#res-nhap"]) {
  $(id).addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-res], [data-global-res]");
    if (!btn || btn.disabled) return;
    if (btn.dataset.globalRes) { run(btn.dataset.globalRes); return; }
    const [clip, condition] = btn.closest("tr").dataset.key.split("|");
    const act = btn.dataset.res;
    if (act === "viz_gt") run("viz_gt", { clip });
    else run(act, { clip, condition });
  });
}
$("#auto-sync").addEventListener("change", (ev) => {
  S.autoSync = ev.target.checked;
  store.set("ta.autoSync", S.autoSync ? "1" : "0");
  toast(S.autoSync ? "Bật tự cập nhật: phiên nào lưu trên CVAT và đứng yên 1 phút sẽ được kéo về và chấm lại." : "Tắt tự cập nhật.");
  if (S.autoSync) pollChanges();
});
$("#res-check").addEventListener("click", () => pollChanges().then(() => toast(S.changes.ok ? "Đã hỏi CVAT." : `Không hỏi được CVAT: ${S.changes.error || ""}`, S.changes.ok ? "" : "err")));

// ------------------------------------------------------------------ nạp dữ liệu
async function loadOverview() {
  try {
    S.ov = await api("/api/overview");
  } catch (e) {
    $("#clips-hint").textContent = `Không đọc được trạng thái: ${e.message}`;
    return;
  }
  if (S.build === null) S.build = S.ov.ui_build;
  else if (S.ov.ui_build && S.ov.ui_build !== S.build) $("#update-bar").hidden = false;
  renderEnv(lastCvat);
  const focus = document.activeElement;
  if (!(focus && focus.tagName === "SELECT" && focus.closest("#clip-rows"))) renderClips();
  const job = S.ov.job;
  if (job && job.status === "running" && (!S.job || S.job.id !== job.id)) {
    followJob(job);
  } else if (job && !S.job && job.status === "error" && S.dismissedJobId !== job.id) {
    api(`/api/jobs/${job.id}`).then((full) => {
      S.job = full;
      setJobCollapsed(true);
      showJob(full);
    }).catch(() => {});
  }
  if (S.tab === "timer" && !(S.timer && S.timer.active) && !document.activeElement?.closest("#timer-left")) {
    renderTimerForm();
  }
}

<<<<<<< HEAD
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => setTab(b.dataset.tab));
// Link dạng …/#timer hoặc …/#clips mở đúng màn hình, kể cả khi trang đang mở sẵn.
=======
$("#person").addEventListener("change", (ev) => {
  S.person = ev.target.value;
  store.set("ta.person", S.person);
  renderPeople();
  renderClips();
  syncAdd();
  if (!(S.timer && S.timer.active)) renderTimerForm();
});

for (const b of document.querySelectorAll(".tabs button")) {
  b.addEventListener("click", () => setTab(b.dataset.tab));
}

>>>>>>> d7b4eb8 (update UI)
window.addEventListener("hashchange", () => {
  const h = location.hash.slice(1);
  if (TABS.includes(h) && h !== S.tab) setTab(h);
});
<<<<<<< HEAD
$("#env").addEventListener("click", (ev) => { if (ev.target.id === "cvat-retry") pingCvat(); });
$("#update-reload").addEventListener("click", () => location.reload());
=======

$("#env").addEventListener("click", (ev) => {
  if (ev.target.id === "cvat-retry") pingCvat();
});
>>>>>>> d7b4eb8 (update UI)

setTab(S.tab);
loadOverview().then(() => loadTimer());
pingCvat();
setInterval(tick, 500);
setInterval(() => { if (document.visibilityState === "visible" && !S.jobPoll) { loadOverview(); if (S.tab === "results") loadResults(); } }, 5000);
// Hỏi CVAT mỗi 30 giây (kể cả khi không mở tab Kết quả) để hiện số phiên có thay đổi mới và tự cập nhật nếu bật.
pollChanges();
setInterval(() => { if (document.visibilityState === "visible") pollChanges(); }, 30000);
setInterval(() => { if (document.visibilityState === "visible") loadTimer(); }, 30000);
