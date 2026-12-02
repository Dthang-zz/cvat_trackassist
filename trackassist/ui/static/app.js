"use strict";

// ------------------------------------------------------------------ tiện ích
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const COND = { hieu_chuan: "Hiệu chuẩn", baseline: "Gán tay", pilot: "Sửa nháp", doi_chung: "Đối chứng" };
const COND_ORDER = ["hieu_chuan", "baseline", "pilot", "doi_chung"];
const COND_NOTE = {
  baseline: "Gán tay từ đầu trên task trống. Không mở bản nháp, timeline hay danh sách chỗ nghi ngờ.",
  pilot: "Sửa bản nháp. Mở timeline và danh sách chỗ nghi ngờ của clip trước khi bắt đầu.",
  doi_chung: "Gán tay như phiên baseline, để đo mức nhanh lên do quen tay.",
  hieu_chuan: "Gán tay clip C00 để cả nhóm so bản và chốt guideline v1.",
};
const STATE_TEXT = { done: "đã chạy", missing: "chưa chạy", stale: "cũ, cần chạy lại" };

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* chế độ riêng tư */ } },
};

const S = {
  ov: null,
  person: store.get("ta.person") || "",
  tab: ["#timer", "#clips"].includes(location.hash) ? location.hash.slice(1) : store.get("ta.tab") === "timer" ? "timer" : "clips",
  job: null,
  jobPoll: null,
  cvatOpen: new Set(),
  timer: null,
  timerAt: 0,
  finishing: false,
  autoPaused: false,
  pick: { clip: "", cond: "", ready: false, blind: false },
  cvatSel: {},
};

// Mỗi lần vẽ lại, thay hẳn khối con để các bộ nghe sự kiện cũ bị bỏ theo.
function freshBox(sel) {
  const host = $(sel);
  const box = document.createElement("div");
  host.replaceChildren(box);
  return box;
}

async function api(path, body) {
  const opts = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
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
  toastTimer = setTimeout(() => { t.hidden = true; }, kind === "err" ? 7000 : 3500);
}

const pad = (n) => String(Math.floor(n)).padStart(2, "0");
const fmtClock = (s) => `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`;
const fmtMin = (m) => (m == null || m === "" ? "—" : `${Number(m).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} phút`);
const hhmm = (iso) => (iso ? iso.slice(11, 16) : "");

// ------------------------------------------------------------------ tab, người
function setTab(name) {
  S.tab = name;
  store.set("ta.tab", name);
  history.replaceState(null, "", `#${name}`);
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  $("#tab-clips").hidden = name !== "clips";
  $("#tab-timer").hidden = name !== "timer";
  if (name === "timer") { loadTimer(); loadTimesheet(); }
}

function renderPeople() {
  const sel = $("#person");
  const people = S.ov ? S.ov.people : [];
  sel.innerHTML = `<option value="">chọn…</option>` + people.map((p) => `<option ${p === S.person ? "selected" : ""}>${esc(p)}</option>`).join("");
}

// ------------------------------------------------------------------ trạng thái máy
function renderEnv(cvat) {
  const ov = S.ov;
  if (!ov) return;
  const data = ov.data_root.ok
    ? `<span class="ok">Dữ liệu BDD100K: ${esc(ov.data_root.path)}</span>`
    : `<span class="bad">Chưa thấy nhãn BDD100K${ov.data_root.path ? ` trong ${esc(ov.data_root.path)}` : ""}. Khai báo DATA_ROOT trong file .env.</span>`;
  let cv = `<span>CVAT: đang kiểm…</span>`;
  if (cvat) {
    cv = cvat.ok
      ? `<span class="ok">CVAT ${esc(cvat.version || "")} đang chạy ở ${esc(cvat.host)}</span>`
      : `<span class="bad">Không kết nối được CVAT ở ${esc(cvat.host)}. Bật Docker Desktop rồi chạy <code>docker compose up -d</code> trong thư mục cvat.</span> <button id="cvat-retry">Kiểm lại</button>`;
  }
  $("#env").innerHTML = data + cv;
}

let lastCvat = null;
async function pingCvat() {
  try { lastCvat = await api("/api/cvat"); } catch { lastCvat = { ok: false, host: "?" }; }
  renderEnv(lastCvat);
}

// ------------------------------------------------------------------ bảng clip
function sessionChips(c) {
  const seen = new Set();
  const items = [];
  const add = (cond, who) => {
    const key = `${cond}|${who}`;
    if (seen.has(key)) return;
    seen.add(key);
    const s = c.sessions.find((x) => x.dieu_kien === cond && x.nguoi === who);
    const e = c.exports.find((x) => x.dieu_kien === cond && x.nguoi === who);
    const tip = [s ? `timesheet: ${fmtMin(s.minutes)}${s.xong ? "" : " (chưa xong)"}` : "chưa có dòng timesheet", e ? `export: ${e.file}` : "chưa có export"].join("; ");
    items.push({ cond, html: `<span class="chip ${who === S.person ? "me" : ""}" title="${esc(tip)}">${esc(COND[cond] || cond)} ${esc(who)}${s ? ` <b>${esc(fmtMin(s.minutes))}</b>` : ""}${e ? ` <span class="ok" aria-label="đã có export">✓</span>` : ""}</span>` });
  };
  c.plan.forEach((p) => add(p.dieu_kien, p.nguoi));
  c.sessions.forEach((s) => add(s.dieu_kien, s.nguoi));
  c.exports.forEach((e) => add(e.dieu_kien, e.nguoi));
  items.sort((a, b) => COND_ORDER.indexOf(a.cond) - COND_ORDER.indexOf(b.cond));
  return items.length ? `<div class="chips">${items.map((i) => i.html).join("")}</div>` : `<span class="clip-meta">Không có phiên</span>`;
}

function clipMeta(c) {
  if (!c.meta) return "ngoài clips.csv";
  const m = c.meta;
  const vid = m.video_id && m.video_id.length > 17 ? `${m.video_id.slice(0, 17)}…` : m.video_id;
  const parts = [`<span title="${esc(m.video_id)}">${esc(vid)}</span>`, `frame ${esc(m.frame_start)}–${esc(m.frame_end)}`];
  if (m.n_tracks_gt) parts.push(`${esc(m.n_tracks_gt)} track GT`);
  if (m.time_of_day || m.scene) parts.push(esc([m.time_of_day, m.scene].filter(Boolean).join(", ")));
  return parts.join("<br>");
}

function clipRow(c, job) {
  const busy = job && job.status === "running";
  const runStep = busy && job.clip === c.clip_id ? job.step : null;
  const dis = busy ? "disabled" : "";
  const segs = c.steps.map((s) => `
    <div class="stage">
      <button class="seg ${s.state}${s.key === runStep ? " running" : ""}" data-act="step" data-step="${s.key}" data-state="${s.state}" ${dis}
        title="${esc(s.label)}: ${esc(STATE_TEXT[s.state])}${s.detail ? ` (${esc(s.detail)})` : ""}">${esc(s.label)}</button>
      <div class="seg-detail ${s.state === "stale" ? "stale" : ""}">${esc(s.state === "stale" ? "cũ, cần chạy lại" : s.detail)}</div>
    </div>`).join("");
  const has = (f) => c.files.includes(f);
  const done = (k) => c.steps.find((s) => s.key === k).state !== "missing";
  const links = [];
  if (has("timeline.html")) links.push(`<a href="/files/${c.clip_id}/timeline.html" target="_blank" rel="noopener">Timeline</a>`);
  if (has("viz_pre.mp4")) links.push(`<a href="/files/${c.clip_id}/viz_pre.mp4" target="_blank" rel="noopener">Video bản nháp</a>`);
  else if (done("refine")) links.push(`<button class="btn" data-act="viz" data-stage="pre" ${dis}>Vẽ video bản nháp</button>`);
  if (has("viz_raw.mp4")) links.push(`<a href="/files/${c.clip_id}/viz_raw.mp4" target="_blank" rel="noopener">Video track thô</a>`);
  else if (done("track")) links.push(`<button class="btn" data-act="viz" data-stage="raw" ${dis}>Vẽ video track thô</button>`);
  if (has("review.csv")) links.push(`<a href="/files/${c.clip_id}/review.csv" target="_blank" rel="noopener">review.csv</a>`);
  const pending = c.steps.some((s) => s.state !== "done");
  const open = S.cvatOpen.has(c.clip_id);
  let html = `<tr data-clip="${c.clip_id}">
    <td><div class="clip-id">${esc(c.clip_id)}</div><div class="clip-meta">${clipMeta(c)}</div></td>
    <td>${sessionChips(c)}</td>
    <td><div class="strip">${segs}</div></td>
    <td><div class="links">${links.join("") || `<span class="clip-meta">Chưa có gì để xem</span>`}</div></td>
    <td><div class="row-actions">
      ${pending ? `<button class="btn primary" data-act="rest" ${dis}>Chạy tiếp</button>` : ""}
      <button class="btn" data-act="cvat" aria-expanded="${open}">CVAT</button>
    </div></td></tr>`;
  if (open) html += cvatRow(c, dis);
  return html;
}

function cvatRow(c, dis) {
  const p = c.plan.find((x) => x.nguoi === S.person);
  const sel = S.cvatSel[c.clip_id] || {};
  const cond = sel.cond || (p ? p.dieu_kien : "pilot");
  const who = sel.person || (p ? p.nguoi : S.person);
  const people = S.ov.people;
  const hasPre = c.steps.find((s) => s.key === "refine").state !== "missing";
  const hasImages = c.steps.find((s) => s.key === "prepare").state !== "missing";
  return `<tr class="sub" data-clip="${c.clip_id}"><td colspan="5">
    <div class="cvat-form">
      <label class="field">Điều kiện<select data-role="cond">${COND_ORDER.map((k) => `<option value="${k}" ${k === cond ? "selected" : ""}>${COND[k]}</option>`).join("")}</select></label>
      <label class="field">Người làm<select data-role="person">${people.map((x) => `<option ${x === who ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
      <button class="btn primary" data-act="push" ${dis || (hasImages ? "" : "disabled")}>Đẩy lên CVAT</button>
      <button class="btn" data-act="pull" ${dis}>Kéo bản đã sửa về</button>
      <p class="note" data-role="cvat-note">${cvatNote(cond, hasPre, hasImages)}</p>
    </div></td></tr>`;
}

function cvatNote(cond, hasPre, hasImages) {
  if (!hasImages) return `<span class="warn">Chưa có ảnh: chạy bước Chuẩn bị trước.</span>`;
  if (cond === "pilot") return hasPre ? "Tạo task kèm bản nháp pre.xml. Tên task: N1-02A_&lt;clip&gt;_pilot_&lt;người&gt;." : `<span class="warn">Phiên sửa nháp cần pre.xml: chạy Dọn dẹp trước.</span>`;
  return "Tạo task trống (không kèm bản nháp). Kéo về sẽ lưu vào exports/&lt;clip&gt;_&lt;điều kiện&gt;_&lt;người&gt;.zip.";
}

function renderClips() {
  const ov = S.ov;
  const body = $("#clip-rows");
  const job = ov.job;
  if (!ov.clips.length) {
    body.innerHTML = `<tr><td colspan="5" class="empty">Chưa có clip nào. Điền clips/clips.csv sau khi chọn clip (W1-09), rồi bấm Chuẩn bị ở từng dòng.</td></tr>`;
  } else {
    body.innerHTML = ov.clips.map((c) => clipRow(c, job)).join("");
  }
  const notDone = ov.clips.filter((c) => c.steps.some((s) => s.state !== "done")).length;
  $("#clips-hint").textContent = ov.has_clips_csv
    ? `${ov.clips.length} clip, ${notDone} clip còn bước chưa chạy. Bấm vào một bước để chạy riêng bước đó.`
    : "clips/clips.csv còn trống, nên bảng chỉ có các clip đã có thư mục trong runs/.";
  const busy = job && job.status === "running";
  for (const b of document.querySelectorAll("[data-global]")) b.disabled = busy || (b.dataset.global === "stats" && !ov.data_root.ok);
}

async function run(action, params = {}) {
  try {
    const job = await api("/api/run", { action, ...params });
    followJob(job);
    loadOverview();
  } catch (e) {
    toast(e.message, "err");
  }
}

$("#clip-rows").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-act]");
  if (!btn || btn.disabled) return;
  const clip = btn.closest("tr").dataset.clip;
  const act = btn.dataset.act;
  if (act === "step") {
    const step = btn.dataset.step;
    const label = btn.textContent.trim();
    if (btn.dataset.state === "done" && !confirm(`Chạy lại bước ${label} của ${clip}? Các bước sau sẽ thành cũ.`)) return;
    run(step, { clip });
  } else if (act === "rest") {
    run("rest", { clip });
  } else if (act === "viz") {
    run("viz", { clip, stage: btn.dataset.stage });
  } else if (act === "cvat") {
    if (S.cvatOpen.has(clip)) S.cvatOpen.delete(clip); else S.cvatOpen.add(clip);
    renderClips();
  } else if (act === "push" || act === "pull") {
    const row = btn.closest("tr");
    const condition = $("[data-role=cond]", row).value;
    const person = $("[data-role=person]", row).value;
    run(act === "push" ? "cvat_push" : "cvat_pull", { clip, condition, person });
  }
});

$("#clip-rows").addEventListener("change", (ev) => {
  const role = ev.target.dataset.role;
  if (role !== "cond" && role !== "person") return;
  const clip = ev.target.closest("tr").dataset.clip;
  S.cvatSel[clip] = { ...(S.cvatSel[clip] || {}), [role]: ev.target.value };
  if (role !== "cond") return;
  const c = S.ov.clips.find((x) => x.clip_id === clip);
  const hasPre = c.steps.find((s) => s.key === "refine").state !== "missing";
  const hasImages = c.steps.find((s) => s.key === "prepare").state !== "missing";
  $("[data-role=cvat-note]", ev.target.closest("tr")).innerHTML = cvatNote(ev.target.value, hasPre, hasImages);
});

for (const b of document.querySelectorAll("[data-global]")) b.addEventListener("click", () => run(b.dataset.global));

// ------------------------------------------------------------------ log việc
function showJob(job) {
  const box = $("#job");
  box.hidden = false;
  const st = $("#job-state");
  st.textContent = { running: "đang chạy", ok: "xong", error: "lỗi" }[job.status];
  st.className = `job-state ${job.status}`;
  $("#job-title").textContent = job.title;
  $("#job-time").textContent = `${Math.round(job.seconds)} s`;
  if (job.log !== undefined) {
    const pre = $("#job-log");
    const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 30;
    pre.textContent = job.log;
    if (atEnd) pre.scrollTop = pre.scrollHeight;
  }
}

function followJob(job) {
  S.job = job;
  showJob(job);
  clearInterval(S.jobPoll);
  S.jobPoll = job.status === "running" ? setInterval(pollJob, 1000) : null;
}

async function pollJob() {
  if (!S.job) return;
  try {
    const j = await api(`/api/jobs/${S.job.id}`);
    S.job = j;
    showJob(j);
    if (j.status !== "running") {
      clearInterval(S.jobPoll);
      S.jobPoll = null;
      toast(j.status === "ok" ? `Xong: ${j.title}` : `Lỗi khi chạy ${j.title}. Xem log ở cuối trang.`, j.status === "ok" ? "" : "err");
      loadOverview();
    }
  } catch (e) {
    clearInterval(S.jobPoll);
    S.jobPoll = null;
    toast(e.message, "err");
  }
}

$("#job-toggle").addEventListener("click", () => {
  const box = $("#job");
  const collapsed = box.classList.toggle("collapsed");
  $("#job-toggle").textContent = collapsed ? "Mở log" : "Thu gọn log";
  $("#job-toggle").setAttribute("aria-expanded", String(!collapsed));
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
      toast(`Đã ghi vào timesheet: ${res.clip_id} ${COND[res.dieu_kien]} ${res.nguoi}, làm ${fmtMin(res.phut_lam)}.`);
      loadTimesheet();
      loadOverview();
      await loadTimer();
      return;
    }
    if (path === "cancel") { S.finishing = false; S.autoPaused = false; }
    S.timer = res;
    S.timerAt = performance.now();
    renderTimer();
    if (res.warning) toast(res.warning, "err");
  } catch (e) {
    toast(e.message, "err");
  }
}

function mySessions() {
  if (!S.ov || !S.person) return [];
  const done = new Map();
  for (const c of S.ov.clips) for (const s of c.sessions) done.set(`${s.clip_id}|${s.nguoi}|${s.dieu_kien}`, s);
  return S.ov.plan
    .filter((p) => p.nguoi === S.person)
    .map((p) => ({ ...p, done: done.get(`${p.clip_id}|${p.nguoi}|${p.dieu_kien}`) }));
}

function renderTimerForm() {
  const left = freshBox("#timer-left");
  const mine = mySessions();
  const clipIds = new Set([...(S.ov ? S.ov.clips.map((c) => c.clip_id) : []), ...(S.ov ? S.ov.plan.map((p) => p.clip_id) : [])]);
  const chips = !S.person
    ? `<p class="note warn">Chọn “Bạn là” ở góc trên để thấy các phiên của bạn.</p>`
    : mine.length
      ? `<div class="mine">${mine.map((p) => `<button type="button" data-clip="${esc(p.clip_id)}" data-cond="${esc(p.dieu_kien)}" class="${p.done ? "done" : ""}" aria-pressed="${S.pick.clip === p.clip_id && S.pick.cond === p.dieu_kien}" title="${p.done ? `đã ghi ${esc(fmtMin(p.done.minutes))}` : "chưa làm"}">${esc(p.clip_id)} ${esc(COND[p.dieu_kien])}</button>`).join("")}</div>`
      : `<p class="note">Bảng phân công không có phiên nào của ${esc(S.person)}.</p>`;
  left.innerHTML = `
    <h2>Phiên mới</h2>
    <p class="note">Phiên của ${esc(S.person || "bạn")} theo bảng phân công. Phiên đã ghi bị gạch.</p>
    ${chips}
    <div class="form-grid">
      <label class="field">Clip<input id="t-clip" list="t-clips" value="${esc(S.pick.clip)}" placeholder="C01" autocomplete="off" maxlength="3">
        <datalist id="t-clips">${[...clipIds].sort().map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
      <label class="field">Điều kiện<select id="t-cond"><option value="">chọn…</option>${COND_ORDER.map((k) => `<option value="${k}" ${k === S.pick.cond ? "selected" : ""}>${COND[k]}</option>`).join("")}</select></label>
    </div>
    <p class="cond-note" id="t-note" ${S.pick.cond ? "" : "hidden"}>${esc(COND_NOTE[S.pick.cond] || "")}</p>
    <ul class="checks">
      <li><label><input type="checkbox" id="t-ready" ${S.pick.ready ? "checked" : ""}> Job đã mở trên CVAT và ảnh đã tải xong</label></li>
      <li><label><input type="checkbox" id="t-blind" ${S.pick.blind ? "checked" : ""}> Chưa xem GT hay bản gán của người khác trên clip này</label></li>
    </ul>
    <button class="btn primary" id="t-start" disabled>Bắt đầu bấm giờ</button>`;
  const sync = () => {
    S.pick.clip = $("#t-clip").value.trim().toUpperCase();
    S.pick.cond = $("#t-cond").value;
    S.pick.ready = $("#t-ready").checked;
    S.pick.blind = $("#t-blind").checked;
    const note = $("#t-note");
    note.hidden = !S.pick.cond;
    note.textContent = COND_NOTE[S.pick.cond] || "";
    $("#t-start").disabled = !(S.person && /^[A-Z]\d{2}$/.test(S.pick.clip) && S.pick.cond && $("#t-ready").checked && $("#t-blind").checked);
  };
  left.addEventListener("input", sync);
  left.addEventListener("change", sync);
  for (const b of left.querySelectorAll(".mine button")) {
    b.addEventListener("click", () => {
      S.pick = { ...S.pick, clip: b.dataset.clip, cond: b.dataset.cond };
      renderTimerForm();
    });
  }
  $("#t-start").addEventListener("click", () => timerAction("start", { clip_id: S.pick.clip, nguoi: S.person, dieu_kien: S.pick.cond }));
  sync();
}

function renderTimerActive() {
  const t = S.timer;
  const left = freshBox("#timer-left");
  left.innerHTML = `
    <h2>Đang bấm giờ</h2>
    <dl class="facts">
      <dt>Clip</dt><dd>${esc(t.clip_id)}</dd>
      <dt>Người</dt><dd>${esc(t.nguoi)}</dd>
      <dt>Điều kiện</dt><dd>${esc(COND[t.dieu_kien] || t.dieu_kien)}</dd>
      <dt>Bắt đầu</dt><dd>${esc(hhmm(t.bat_dau))}</dd>
    </dl>
    <p class="cond-note">${esc(COND_NOTE[t.dieu_kien] || "")}</p>
    <p class="note">Dừng khi đã Save lần cuối trên CVAT và tự kiểm xong. Đóng trang này không làm mất giờ.</p>
    ${S.finishing ? `
    <div class="finish">
      <div class="radio" role="radiogroup" aria-label="Kết quả phiên">
        <label><input type="radio" name="xong" value="1" checked> Đã xong và tự kiểm</label>
        <label><input type="radio" name="xong" value="0"> Chưa xong</label>
      </div>
      <label class="field">Ghi chú <span id="f-need">(không bắt buộc)</span><textarea id="f-note" rows="2" placeholder="Ví dụ: còn track 7–9 ở frame 30–49"></textarea></label>
      <div class="clock-actions">
        <button class="btn primary" id="f-save">Ghi vào timesheet</button>
        <button class="btn" id="f-back">Quay lại bấm giờ</button>
      </div>
    </div>` : ""}
    <p><button class="btn quiet" id="t-cancel">Bỏ phiên này (không ghi timesheet)</button></p>`;
  if (S.finishing) {
    const need = () => {
      const notDone = left.querySelector("input[name=xong]:checked").value === "0";
      $("#f-need").textContent = notDone ? "(bắt buộc: ghi phần còn lại)" : "(không bắt buộc)";
    };
    left.addEventListener("change", need);
    $("#f-save").addEventListener("click", () => {
      const xong = left.querySelector("input[name=xong]:checked").value === "1";
      timerAction("stop", { xong, ghi_chu: $("#f-note").value });
    });
    $("#f-back").addEventListener("click", () => {
      S.finishing = false;
      if (S.autoPaused) { S.autoPaused = false; timerAction("resume"); } else renderTimer();
    });
    if (workSeconds() >= t.limit_minutes * 60) left.querySelector("input[name=xong][value='0']").checked = true;
    need();
  }
  $("#t-cancel").addEventListener("click", () => {
    if (confirm(`Bỏ phiên ${t.clip_id} ${COND[t.dieu_kien]}? Thời gian đã bấm sẽ không được ghi.`)) timerAction("cancel");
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
      <button class="btn" id="c-pause">${t.paused ? "Làm tiếp" : "Nghỉ"}</button>
      <button class="btn primary" id="c-stop" ${S.finishing ? "disabled" : ""}>Kết thúc phiên</button>`;
    $("#c-pause").addEventListener("click", () => timerAction(t.paused ? "resume" : "pause"));
    // Kết thúc = dừng đồng hồ ngay; thời gian điền form tính là nghỉ, không cộng vào thời gian làm.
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
  clock.classList.toggle("paused", Boolean(active && t.paused));
  const sec = workSeconds();
  $("#digits").textContent = fmtClock(sec);
  const live = $("#tab-live");
  if (!active) {
    $("#clock-session").textContent = "Chưa bấm giờ";
    $("#clock-sub").textContent = "Thời gian làm, đã trừ lúc nghỉ.";
    $("#limit").className = "limit";
    $("#limit > i").style.width = "0";
    $("#clock-alert").hidden = true;
    live.hidden = true;
    document.title = "trackassist";
    return;
  }
  const limit = t.limit_minutes * 60;
  $("#clock-session").innerHTML = `<strong>${esc(t.clip_id)}</strong> ${esc(COND[t.dieu_kien] || t.dieu_kien)}, ${esc(t.nguoi)}`;
  const pauseMin = (t.pause_seconds + (t.paused ? (performance.now() - S.timerAt) / 1000 : 0)) / 60;
  $("#clock-sub").textContent = `${t.paused ? "Đang nghỉ. " : ""}Bắt đầu ${hhmm(t.bat_dau)}, đã nghỉ ${Math.round(pauseMin)} phút${t.n_pauses ? ` (${t.n_pauses} lần)` : ""}.`;
  const bar = $("#limit");
  bar.className = `limit ${sec >= limit ? "over" : sec >= limit - 300 ? "near" : ""}`;
  $("#limit > i").style.width = `${Math.min(100, (sec / limit) * 100)}%`;
  const alert = $("#clock-alert");
  if (sec >= limit) {
    alert.hidden = false;
    alert.textContent = `Đã đủ ${t.limit_minutes} phút. Dừng lại, chọn “Chưa xong” và ghi phần còn lại vào ghi chú. Không làm vội.`;
  } else if (sec >= limit - 300) {
    alert.hidden = false;
    alert.textContent = `Còn ${Math.ceil((limit - sec) / 60)} phút tới giới hạn ${t.limit_minutes} phút.`;
  } else {
    alert.hidden = true;
  }
  live.hidden = false;
  live.textContent = t.paused ? "nghỉ" : `${pad(sec / 60)}:${pad(sec % 60)}`;
  document.title = `${t.paused ? "Nghỉ" : fmtClock(sec)} ${t.clip_id} – trackassist`;
}

async function loadTimesheet() {
  try {
    const ts = await api("/api/timesheet");
    $("#ts-problems").innerHTML = ts.problems.length
      ? `<div class="problems"><strong>Cần kiểm lại timesheet</strong><ul>${ts.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>`
      : "";
    $("#ts-rows").innerHTML = ts.rows.length
      ? ts.rows.map((r) => `<tr>
          <td>${esc(r.clip_id)}</td><td>${esc(r.nguoi)}</td><td>${esc(COND[r.dieu_kien] || r.dieu_kien)}</td>
          <td>${esc(r.bat_dau)}</td><td>${esc(r.ket_thuc)}</td>
          <td class="num">${esc(r.phut_nghi)}</td><td class="num">${esc(r.phut_lam ?? "—")}</td>
          <td>${r.xong === "1" ? "có" : "chưa"}</td><td>${esc(r.ghi_chu)}</td></tr>`).join("")
      : `<tr><td colspan="9" class="empty">Chưa có phiên nào. Phiên đầu tiên sẽ hiện ở đây sau khi bạn bấm “Ghi vào timesheet”.</td></tr>`;
  } catch (e) {
    toast(e.message, "err");
  }
}

// ------------------------------------------------------------------ nạp dữ liệu
async function loadOverview() {
  try {
    S.ov = await api("/api/overview");
  } catch (e) {
    $("#clips-hint").textContent = `Không đọc được trạng thái: ${e.message}`;
    return;
  }
  renderPeople();
  renderEnv(lastCvat);
  // Đang mở một ô chọn trong bảng thì đừng vẽ lại (ô chọn sẽ bị đóng).
  const focus = document.activeElement;
  if (!(focus && focus.tagName === "SELECT" && focus.closest("#clip-rows"))) renderClips();
  const job = S.ov.job;
  if (job && job.status === "running" && (!S.job || S.job.id !== job.id)) followJob(job);
  if (S.tab === "timer" && !(S.timer && S.timer.active) && !document.activeElement.closest("#timer-left")) renderTimerForm();
}

$("#person").addEventListener("change", (ev) => {
  S.person = ev.target.value;
  store.set("ta.person", S.person);
  renderClips();
  if (!(S.timer && S.timer.active)) renderTimerForm();
});
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => setTab(b.dataset.tab));
$("#env").addEventListener("click", (ev) => { if (ev.target.id === "cvat-retry") pingCvat(); });

setTab(S.tab);
loadOverview().then(() => loadTimer());
pingCvat();
setInterval(tick, 500);
setInterval(() => { if (document.visibilityState === "visible" && !S.jobPoll) loadOverview(); }, 5000);
setInterval(() => { if (document.visibilityState === "visible") loadTimer(); }, 30000);
