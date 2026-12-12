// Trợ giúp bằng model trên trang job: quét ảnh, vẽ khung gợi ý trên canvas, nhận gợi ý, ôm sát box, sửa nhanh chỗ QC.
// content.js tạo đối tượng này và đặt khối "Trợ giúp AI" vào bảng. Sửa annotation qua bridge.js.
window.__trackassistAssist ??= (ctx) => {
  const { S, h, hint, note, row, button, link, num, api, send, render, liveEl, rescan, say } = ctx;
  const NAME = { pedestrian: "người đi bộ", rider: "người đi xe", car: "ô tô", truck: "xe tải", bus: "xe buýt", motorcycle: "xe máy", bicycle: "xe đạp", "traffic light": "đèn giao thông", "stop sign": "biển dừng", train: "tàu", dog: "chó", cat: "mèo" };
  const LIMIT = 300, SAME = 0.4;
  const KEYS = { accept: "Alt+A", all: "Alt+Shift+A", snap: "Alt+S", follow: "Alt+T", hide: "Alt+G" };

  const A = {
    linked: null, // null: đang tìm, true: nối được với CVAT, false: không
    page: null, // trạng thái mới nhất của trang: frame, box đang chọn, box ở frame này
    plan: null,
    scan: null, // {done, total, stop, text}
    hidden: false,
    undo: null, // {steps, at, used}
    noModel: false,
  };
  const ready = () => A.linked && !!A.plan?.scan;
  const start = () => S.job.job.start_frame;
  const labelName = (id) => S.labels?.find((l) => l.id === id)?.name ?? "?";

  // ------------------------------------------------------------------ nói chuyện với bridge.js

  let seq = 0;
  const waiting = new Map();
  document.addEventListener("trackassist:answer", (e) => {
    const { id, data, error } = JSON.parse(e.detail);
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    error ? w.no(new Error(error)) : w.ok(data);
  });
  function ask(op, args = {}, ms = 60000) {
    return new Promise((ok, no) => {
      const id = ++seq;
      waiting.set(id, { ok, no });
      setTimeout(() => waiting.delete(id) && no(new Error("CVAT không trả lời.")), ms);
      document.dispatchEvent(new CustomEvent("trackassist:ask", { detail: JSON.stringify({ id, op, args: { jobId: S.jobId, ...args } }) }));
    });
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let planTimer = null;
  document.addEventListener("trackassist:state", (e) => {
    const p = JSON.parse(e.detail);
    if (p.jobId !== S.jobId) return;
    const old = A.page;
    A.page = p;
    draw();
    // Annotation đổi (không phải chỉ đổi frame): tính lại vật nào đã có người gán.
    if (ready() && old && (p.undo !== old.undo || p.boxes.length !== old.boxes.length) && p.frame === old.frame) {
      clearTimeout(planTimer);
      planTimer = setTimeout(() => replan(), 500);
    }
    if (old?.undo !== p.undo || old?.frame !== p.frame) render();
  });

  /** Annotation đang có trong trang (kể cả chưa Save), cùng dạng với API của CVAT. */
  async function readLive() {
    const { tracks, shapes, others } = await ask("read");
    return { annotations: { tracks: tracks.map((t) => ({ ...t, id: t.id ?? 1e12 + t.clientID })), shapes: [...shapes, ...Array(others).fill(0)] }, meta: S.meta, labels: S.labels };
  }

  async function call(path, extra = {}) {
    const jobId = S.jobId;
    const r = await api(path, { ...S.job, data: await readLive(), ...extra });
    if (S.jobId !== jobId) throw new Error("job");
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }

  function setPlan(p) {
    if (p.tracks && A.plan?.tracks && A.plan.scan?.at === p.scan?.at) {
      const boxes = new Map(A.plan.tracks.map((t) => [t.id, t.boxes]));
      for (const t of p.tracks) t.boxes ??= boxes.get(t.id);
    }
    A.plan = p;
    draw();
    render();
  }
  async function replan(full = false) {
    try {
      setPlan(await call("ai/plan", { full }));
    } catch (e) {
      if (e.message !== "job" && e.message !== "nolink") console.warn("trackassist:", e);
    }
  }

  // ------------------------------------------------------------------ mở job

  async function open(jobId) {
    stopScan();
    Object.assign(A, { linked: null, page: null, plan: null, undo: null });
    draw();
    if (!jobId) return;
    // Trang job của CVAT dựng dần: đợi tới khi đọc được annotation.
    for (let i = 0; i < 60 && S.jobId === jobId; i++) {
      try {
        await ask("hello", {}, 2000);
        A.linked = true;
        break;
      } catch {
        await sleep(500);
      }
    }
    if (S.jobId !== jobId) return;
    A.linked ??= false;
    render();
  }
  /** Gọi sau khi bảng đã biết phiên nào và nhãn của job. */
  async function start2() {
    if (A.linked && S.st?.info.assist?.on) await replan(true);
  }

  // ------------------------------------------------------------------ chạy model

  async function frameImage(jobId, number) {
    // Ảnh chưa được CVAT chuẩn bị xong thì máy chủ hay trả lỗi 5xx vì hết giờ chờ: đợi rồi xin lại.
    let r;
    for (let i = 0; i < 5; i++) {
      if (i) await sleep(1000 * i);
      r = await fetch(`/api/jobs/${jobId}/data?type=frame&quality=original&number=${number}`, { credentials: "same-origin" }).catch(() => ({ ok: false, status: 0 }));
      if (r.ok || (r.status && r.status < 500 && r.status !== 429)) break;
    }
    if (!r.status) throw new Error("Mất kết nối tới CVAT khi đọc ảnh.");
    if (!r.ok) throw new Error(`CVAT trả lỗi ${r.status} khi đọc ảnh frame ${number}.`);
    const blob = await r.blob();
    return new Promise((ok, no) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result);
      fr.onerror = () => no(new Error(`Không đọc được ảnh frame ${number}.`));
      fr.readAsDataURL(blob);
    });
  }
  async function model(op, extra = {}) {
    const r = await send({ type: "model", op, ...extra });
    if (r.ok) return r.data;
    if (r.error === "nomodel") A.noModel = true;
    throw new Error(r.error === "nomodel" ? "Chưa có file model trong extension." : r.error);
  }
  async function openModel() {
    const o = await send({ type: "model-open" });
    if (!o.ok) throw new Error(o.error);
    return model("init");
  }
  const size = () => ({ width: S.meta?.frames?.[0]?.width, height: S.meta?.frames?.[0]?.height });

  const stopScan = () => A.scan && (A.scan.stop = true);

  async function scanJob() {
    const jobId = S.jobId, { start_frame, stop_frame } = S.job.job, n = stop_frame - start_frame + 1;
    const total = Math.min(n, LIMIT);
    const cur = (A.page?.frame ?? start_frame) - start_frame;
    const from = Math.max(0, Math.min(cur - Math.floor(LIMIT / 2), n - total));
    const me = (A.scan = { done: 0, total, stop: false, text: "Đang nạp model…" });
    S.error = S.ok = "";
    render();
    const frames = [];
    let broke = "";
    try {
      const { ep } = await openModel();
      me.text = ep === "wasm" ? "Đang quét bằng CPU (không có GPU nên chậm)…" : "Đang quét ảnh…";
      const next = new Map();
      const image = (k) => next.get(k) || next.set(k, frameImage(jobId, start_frame + from + k)).get(k);
      for (let k = 0; k < total && !me.stop; k++) {
        // CVAT trả ảnh chậm hơn model nên xin trước vài ảnh, sau khi ảnh đầu đã về.
        if (k) for (let a = k; a < Math.min(k + 6, total); a++) image(a).catch(() => {});
        try {
          frames.push(await model("detect", { image: await image(k), ...size() }));
        } catch (e) {
          if (frames.length < 2 || S.jobId !== jobId) throw e;
          broke = e.message;
          break;
        }
        next.delete(k);
        me.done = k + 1;
      }
      if (S.jobId !== jobId) return;
      if (frames.length < 2) throw new Error("Đã dừng trước khi quét được ảnh nào.");
      me.text = "Đang nối track…";
      setPlan(await call("ai/scan", { scan: { from, ...size(), frames } }));
      A.hidden = false;
      const open = A.plan.tracks.filter((t) => t.open).length;
      if (broke) say(`${broke} Đã quét được ${frames.length}/${total} ảnh đầu: có ${open} gợi ý. Bấm Quét lại để quét đủ.`, true);
      else say(me.stop ? `Đã dừng ở ${frames.length} ảnh: có ${open} gợi ý.` : `Quét xong ${frames.length} ảnh: có ${open} gợi ý.`);
      await rescan();
    } catch (e) {
      if (S.jobId === jobId) say(e.message, true);
    } finally {
      if (A.scan === me) A.scan = null;
      draw();
      render();
    }
  }

  // ------------------------------------------------------------------ sửa annotation

  let acting = false;
  /** steps: [[lệnh, tham số], ...]. used: số lần dùng trợ giúp để ghi vào phiên. */
  async function apply(steps, done, used) {
    let count = 0, at = 0;
    try {
      for (const [op, args] of steps) {
        const r = await ask(op, args);
        count += r.steps;
        at = r.undo;
      }
      A.undo = count ? { steps: count, at, used } : null;
      say(done);
      if (used) api("ai/used", { ...S.job, used });
    } finally {
      if (A.plan?.scan) await replan();
      await rescan();
    }
  }
  async function guard(fn) {
    if (acting || !A.linked) return;
    acting = true;
    S.error = S.ok = "";
    try {
      await fn();
    } catch (e) {
      const text = { nolink: "Không nối được với CVAT. Tải lại trang (F5) rồi thử lại.", job: "" }[e.message] ?? e.message;
      if (text) say(text, true);
    } finally {
      acting = false;
      draw();
      render();
    }
  }

  const accept = (ids) => guard(async () => {
    const { add, extend } = await call("ai/accept", { ids });
    if (!add.length && !extend.length) return say("Vật này đã có track theo đủ.");
    const steps = extend.map((x) => ["set", { clientID: x.client_id, boxes: x.boxes }]);
    if (add.length) steps.push(["add", { tracks: add }]);
    const what = [add.length && `thêm ${add.length} track`, extend.length && `kéo dài ${extend.length} track`].filter(Boolean).join(", ");
    await apply(steps, `Đã ${what}. Chưa Save.`, { added: add.length, extended: extend.length });
  });

  function ghostsHere() {
    const p = A.page;
    if (!ready() || !p || A.hidden || !S.st?.info.assist?.on) return [];
    const f = p.frame - start();
    return A.plan.tracks
      .filter((t) => t.open && t.boxes)
      .map((t) => ({ t, b: t.boxes[f - t.f0] }))
      .filter(({ b }) => b && !p.boxes.some((x) => iou(b, x.points) >= SAME));
  }
  function iou(a, b) {
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), k = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    if (w <= 0 || k <= 0) return 0;
    return (w * k) / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - w * k);
  }

  function acceptUnderCursor() {
    const p = cursorOnImage();
    const hit = p && ghostsHere().filter(({ b }) => p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3]).sort((x, y) => area(x.b) - area(y.b))[0];
    if (hit) accept([hit.t.id]);
    else say("Đưa con trỏ vào một khung gợi ý rồi bấm Alt+A.", true);
  }
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);

  const activeBox = () => A.page?.boxes.find((b) => b.id === A.page.active);

  const snap = (target) => guard(async () => {
    const b = target || activeBox(), frame = A.page.frame;
    if (!b) return say("Chọn một box trên ảnh (đưa chuột vào box) rồi bấm Alt+S.", true);
    const q = { f: frame - start(), box: b.points, label_id: b.label };
    let r = await call("ai/snap", q);
    if (r.need) {
      S.busy = "Đang chạy model cho ảnh này…";
      render();
      try {
        await openModel();
        r = await call("ai/snap", { ...q, dets: await model("detect", { image: await frameImage(S.jobId, frame), ...size() }) });
      } finally {
        S.busy = "";
      }
    }
    if (!r.box) return say("Model không thấy vật nào khớp với box này.", true);
    const points = [r.box.x1, r.box.y1, r.box.x2, r.box.y2];
    if (points.every((v, i) => Math.abs(v - b.points[i]) < 0.5)) return say("Box này đã khít theo model.");
    await apply([["set", { clientID: b.id, boxes: [{ f: frame, points }] }]], `Đã ôm sát box ${b.id}. Chưa Save.`, { snapped: 1 });
  });

  const follow = () => guard(async () => {
    const b = activeBox();
    if (!b?.track) return say("Chọn một track trên ảnh rồi bấm Alt+T.", true);
    if (!ready()) return say("Quét bằng AI trước, rồi mới bám theo vật được.", true);
    const { extend } = await call("ai/accept", { follow: b.id });
    if (!extend.length) return say("Không có gì để sửa: track đã theo sát vật, hoặc model không thấy vật này.", true);
    await apply(extend.map((x) => ["set", { clientID: x.client_id, boxes: x.boxes }]), `Track ${b.id} đã bám theo vật tới frame ${extend[0].to}. Chưa Save.`, { extended: 1 });
  });

  const undo = () => guard(async () => {
    const u = A.undo;
    A.undo = null;
    await apply([["undo", { count: u.steps }]], "Đã hoàn tác.", u.used ? Object.fromEntries(Object.entries(u.used).map(([k, v]) => [k, -v])) : null);
    A.undo = null;
  });

  const change = (patch) => guard(async () => {
    setPlan(await call("ai/set", patch));
    await rescan();
  });

  // ------------------------------------------------------------------ khung gợi ý trên canvas

  const layer = document.createElement("div");
  layer.id = "trackassist-ghosts";
  const shadow = layer.attachShadow({ mode: "open" });
  const ghostCss = new CSSStyleSheet();
  ghostCss.replaceSync(`
    :host { position: absolute; z-index: 3; pointer-events: none; }
    .g { position: absolute; border: calc(2px * var(--k)) dashed #ffb020; outline: calc(1px * var(--k)) solid rgba(0,0,0,.45); border-radius: calc(2px * var(--k)); }
    .g.extend { border-color: #6fd3ff; }
    .tag { position: absolute; left: 0; bottom: 100%; display: flex; transform: scale(var(--k)); transform-origin: left bottom; white-space: nowrap; pointer-events: auto; border-radius: 5px; overflow: hidden; background: #1b2733; box-shadow: 0 1px 4px rgba(0,0,0,.5); }
    .tag.in { bottom: auto; top: 0; transform-origin: left top; }
    .off .tag { pointer-events: none; opacity: .55; }
    button { all: unset; cursor: pointer; font: 600 12px/1 "Segoe UI", system-ui, sans-serif; color: #ffcf70; padding: 5px 7px; }
    .extend button { color: #a9e4ff; }
    button:hover { background: #ffb020; color: #1b2733; }
    .extend button:hover { background: #6fd3ff; color: #1b2733; }
    .small .more { display: none; }
    .small .tag:hover .more { display: inline; }
    .small .tag:hover, .g:has(.tag:hover) { z-index: 1; }
    .x { color: #93a1ac !important; border-left: 1px solid #33414e; }
    .x:hover { background: #c0392b !important; color: #fff !important; }
  `);
  shadow.adoptedStyleSheets = [ghostCss];
  const wrap = document.createElement("div");
  shadow.append(wrap);
  // Bấm vào nhãn gợi ý không được thành thao tác trên canvas của CVAT. Lăn chuột vẫn để CVAT phóng to.
  for (const ev of ["mousedown", "mouseup", "click", "dblclick", "pointerdown", "pointerup", "contextmenu"]) shadow.addEventListener(ev, (e) => e.stopPropagation());

  let canvas = null, watch = null, lastDraw = "";
  function attach() {
    const c = document.getElementById("cvat_canvas_background");
    if (!c) {
      canvas = null;
      layer.remove();
      return false;
    }
    if (c !== canvas || !layer.isConnected) {
      canvas = c;
      c.parentElement.append(layer);
      watch?.disconnect();
      watch = new MutationObserver(place);
      watch.observe(c, { attributes: true, attributeFilter: ["style"] });
      place();
    }
    return true;
  }
  const view = () => {
    const m = canvas.style.transform.match(/scale\(([\d.eE+-]+)\)(?:\s*rotate\((-?[\d.]+)deg\))?/);
    return { scale: m ? +m[1] : 1, angle: m?.[2] ? +m[2] : 0 };
  };
  function place() {
    const s = canvas.style;
    Object.assign(layer.style, { left: s.left, top: s.top, width: s.width, height: s.height, transform: s.transform });
    wrap.style.setProperty("--k", String(1 / view().scale));
    draw();
  }
  let mouse = null;
  addEventListener("mousemove", (e) => (mouse = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
  function cursorOnImage() {
    if (!mouse || !canvas) return null;
    const r = canvas.getBoundingClientRect(), { scale, angle } = view(), a = (-angle * Math.PI) / 180;
    const dx = (mouse.x - (r.left + r.right) / 2) / scale, dy = (mouse.y - (r.top + r.bottom) / 2) / scale;
    return { x: dx * Math.cos(a) - dy * Math.sin(a) + parseFloat(canvas.style.width) / 2, y: dx * Math.sin(a) + dy * Math.cos(a) + parseFloat(canvas.style.height) / 2 };
  }

  function draw() {
    const list = ghostsHere();
    if (!list.length && !layer.isConnected) return;
    if (!attach()) return;
    const cls = A.page?.cursor && !acting ? "" : "off"; // đang vẽ thì nhãn không nhận chuột
    const sig = JSON.stringify([cls, view().scale, list.map(({ t, b }) => [t.id, t.cover.state, t.label_id, t.score, b])]);
    if (sig === lastDraw) return;
    lastDraw = sig;
    wrap.className = cls;
    wrap.replaceChildren(...list.map(({ t, b }) => {
      const ext = t.cover.state === "extend";
      const text = ext ? `kéo track ${t.cover.by} tới đây` : `${labelName(t.label_id)} ${num(t.score, 2)}`;
      const small = (b[2] - b[0]) * view().scale < 110; // vật nhỏ đứng sát nhau: nhãn thu lại thành dấu +, rê chuột vào mới hiện đủ
      const el = h("div", { class: `g ${ext ? "extend" : ""} ${small ? "small" : ""}`, style: `left:${b[0]}px;top:${b[1]}px;width:${b[2] - b[0]}px;height:${b[3] - b[1]}px` },
        h("div", { class: `tag ${b[1] < 24 / view().scale ? "in" : ""}` },
          h("button", { type: "button", title: ext ? "Đặt thêm keyframe để track theo vật này" : `Thêm track này, frame ${t.f0 + start()}–${t.f1 + start()}`, "aria-label": text, onclick: () => accept([t.id]) }, "+", h("span", { class: "more", text: ` ${text}` })),
          h("button", { type: "button", class: "x more", title: "Bỏ gợi ý này", "aria-label": "Bỏ gợi ý này", onclick: () => change({ dismiss: t.id }), text: "×" })));
      return el;
    }));
  }

  // ------------------------------------------------------------------ phím tắt

  addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || !S.jobId || !A.linked || !S.st?.info.assist?.on) return;
    const t = e.composedPath()[0];
    if (t?.matches?.("input:not([type=checkbox]):not([type=range]), textarea, [contenteditable=true]")) return;
    const run = { KeyA: () => (e.shiftKey ? acceptFrame() : acceptUnderCursor()), KeyS: () => snap(), KeyT: follow, KeyG: toggle }[e.code];
    if (!run) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) run();
  }, true);
  function acceptFrame() {
    const ids = ghostsHere().map(({ t }) => t.id);
    if (ids.length) accept(ids);
    else say("Frame này không có gợi ý nào.", true);
  }
  function toggle() {
    A.hidden = !A.hidden;
    draw();
    render();
  }

  // ------------------------------------------------------------------ khối trong bảng

  function block() {
    const rule = S.st.info.assist;
    const box = h("div", { class: "block assist" }, h("h3", {}, "Trợ giúp AI"));
    if (!rule?.on) return box.append(hint(rule?.why || "")), box;
    if (A.linked === null) return box.append(hint("Đang nối với trang CVAT…")), box;
    if (A.linked === false) return box.append(note("Không nối được với canvas của CVAT, nên chưa gợi ý box được. Tải lại trang (F5); nếu vẫn vậy thì bản CVAT này chưa được hỗ trợ.", "warn")), box;
    if (A.noModel) box.append(note("Extension này chưa có file model. Chạy python scripts/dong_goi_extension.py trong repo, rồi tải lại extension và trang này.", "warn"));
    if (A.scan) {
      const s = A.scan;
      box.append(
        liveEl(h("p", { class: "hint", role: "status" }), (el) => (el.textContent = s.done ? `${s.text} ${s.done}/${s.total}` : s.text)),
        liveEl(h("div", { class: "tbar", role: "progressbar", "aria-label": "Tiến độ quét" }, h("i")), (el) => (el.firstChild.style.width = `${(s.done / s.total) * 100}%`)),
        row(h("button", { type: "button", class: "btn", onclick: stopScan, text: "Dừng" })),
      );
      return box;
    }
    const n = S.job.job.stop_frame - S.job.job.start_frame + 1, plan = A.plan;
    const undoBtn = A.undo && A.page?.undo === A.undo.at ? button("Hoàn tác", undo) : null;
    if (!plan?.scan) {
      box.append(
        row(button("Quét bằng AI", scanJob, "primary"), undoBtn),
        hint("Box đang chọn bị lỏng? Bấm ", h("kbd", { text: KEYS.snap }), " để ôm sát vật."),
      );
      return box;
    }
    const fresh = plan.tracks.filter((t) => t.open && t.cover.state === "new").length, ext = plan.tracks.filter((t) => t.open && t.cover.state === "extend").length;
    const here = ghostsHere().length;
    box.append(
      h("div", { class: "tiles" }, tile(fresh, "vật chưa gán"), ext ? tile(ext, "track chưa theo hết vật") : null, tile(here, "gợi ý ở frame này")),
      row(
        here ? button(`Nhận ${here} ở frame này`, acceptFrame, "primary", { title: KEYS.all }) : null,
        fresh ? button(`Nhận cả clip: ${fresh} track`, () => accept(null), here ? "" : "primary") : null,
        undoBtn,
      ),
      slider(),
      h("dl", { class: "keys" }, ...[[KEYS.accept, "nhận khung dưới con trỏ"], [KEYS.all, "nhận mọi khung ở frame này"], [KEYS.snap, "ôm sát box đang chọn"], [KEYS.follow, "track đang chọn bám theo vật"], [KEYS.hide, A.hidden ? "hiện lại khung gợi ý" : "ẩn khung gợi ý"]].flatMap(([k, v]) => [h("dt", {}, h("kbd", { text: k })), h("dd", { text: v })])),
      mapping(),
      row(
        button(A.hidden ? "Hiện gợi ý" : "Ẩn gợi ý", toggle, "ghost"),
        plan.scan.dismissed ? button(`Lấy lại ${plan.scan.dismissed} gợi ý đã bỏ`, () => change({ restore: true }), "ghost") : null,
        n > LIMIT ? button("Quét quanh frame này", scanJob, "ghost") : button("Quét lại", scanJob, "ghost"),
      ),
    );
    if (n > LIMIT) box.append(hint(`Đã quét frame ${plan.scan.from + start()}–${plan.scan.to + start()}.`));
    return box;
  }
  const tile = (v, text) => h("div", { class: "tile" }, h("b", { text: num(v, 0) }), h("span", { text }));

  function slider() {
    const out = h("output", { text: num(A.plan.min, 2) });
    const input = h("input", { type: "range", min: 0.15, max: 0.8, step: 0.05, id: "ta-min" });
    input.value = A.plan.min;
    input.addEventListener("input", () => (out.textContent = num(+input.value, 2)));
    input.addEventListener("change", () => change({ min: +input.value }));
    return h("label", { class: "range", for: "ta-min", title: "Tăng lên nếu nhiều gợi ý sai, giảm xuống nếu sót vật" }, "Độ chắc tối thiểu", input, out);
  }

  let mapOpen = false;
  function mapping() {
    const { map, seen } = A.plan;
    const classes = Object.keys(seen).sort((a, b) => seen[b] - seen[a]);
    if (S.labels.some((l) => map.rider === l.id && map.rider !== map.pedestrian)) classes.push("rider");
    const d = h("details", {}, h("summary", { text: "Ghép nhãn" }));
    d.open = mapOpen;
    d.addEventListener("toggle", () => (mapOpen = d.open));
    d.append(hint("Lớp model thấy trong clip, và nhãn sẽ dùng khi nhận."), h("div", { class: "map" }, ...classes.flatMap((c) => {
      const sel = h("select", { "aria-label": `Nhãn cho ${NAME[c] || c}` }, h("option", { value: "", text: "Bỏ qua" }), ...S.labels.filter((l) => !l.type || l.type === "rectangle" || l.type === "any").map((l) => h("option", { value: l.id, text: l.name })));
      sel.value = map[c] ?? "";
      sel.addEventListener("change", () => change({ map: { [c]: sel.value ? Number(sel.value) : null } }));
      return [h("span", { text: NAME[c] || c }), sel];
    })));
    return d;
  }

  // ------------------------------------------------------------------ sửa nhanh chỗ QC

  /** Các nút sửa ngay cho một dòng QC. */
  function fixes(r) {
    if (!A.linked || !S.st?.info.assist?.on || acting) return [];
    const fix = (steps, done) => guard(() => apply(steps, done, { fixed: 1 }));
    const small = (label, fn) => h("button", { type: "button", class: "mini", onclick: (e) => (e.stopPropagation(), fn()), text: label });
    if (r.rule === "bo_sot" || r.rule === "thieu_doan") return [small(r.rule === "bo_sot" ? "Nhận" : "Kéo track", () => accept([r.draft])), small("Bỏ gợi ý", () => change({ dismiss: r.draft }))];
    if (r.client_id == null) return [];
    if (r.rule === "track_ngan") return [small("Xoá track", () => fix([["remove", { clientIDs: [r.client_id] }]], `Đã xoá track ${r.client_id}. Chưa Save.`))];
    if (r.rule === "chong_track" && r.other != null) return [[r.client_id, r.other], [r.other, r.client_id]].map(([keep, drop]) => small(`Giữ ${keep}, xoá ${drop}`, () => fix([["remove", { clientIDs: [drop] }]], `Đã xoá track ${drop}, giữ ${keep}. Chưa Save.`)));
    if (r.rule === "box_nhay" && r.drop != null) {
      const f = r.drop + start();
      return [small(`Bỏ keyframe ${f}`, () => fix([["drop-key", { clientID: r.client_id, frame: f }]], `Đã bỏ keyframe ${f} của track ${r.client_id}. Chưa Save.`))];
    }
    return [];
  }

  return {
    open, ready: start2, block, fixes, draw, readLive,
    linked: () => A.linked === true,
    sig: () => [A.linked, A.noModel, A.hidden, !!A.scan, A.undo, A.page?.undo, A.page?.frame, ghostsHere().length, A.plan && [A.plan.min, A.plan.map, A.plan.scan, A.plan.tracks?.map((t) => [t.open, t.cover.state])]],
  };
};
