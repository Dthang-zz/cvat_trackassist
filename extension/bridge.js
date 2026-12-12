// Chạy trong chính trang CVAT (world MAIN). Đọc và sửa annotation đang mở qua cvat-core, như khi người dùng thao tác:
// hiện ngay trên canvas, Ctrl+Z được, chỉ lên máy chủ khi bấm Save.
(() => {
  if (window.__trackassistBridge) return;
  window.__trackassistBridge = true;

  let store = null, lastJob = null;

  // Store Redux của CVAT nằm trong cây React.
  function findStore() {
    if (store) return store;
    const root = document.getElementById("root");
    const key = root && Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    const stack = key ? [root[key]] : [];
    for (let i = 0; stack.length && i < 20000; i++) {
      const f = stack.pop();
      if (!f) continue;
      const p = f.memoizedProps, s = p && (p.store || p.value?.store);
      if (s && typeof s.getState === "function" && typeof s.dispatch === "function") {
        store = s;
        store.subscribe(schedule);
        return store;
      }
      stack.push(f.sibling, f.child);
    }
    return null;
  }

  function ctx(jobId) {
    const ann = findStore()?.getState()?.annotation, job = ann?.job?.instance;
    if (!job || typeof job.annotations?.commit !== "function" || typeof job.annotations.export !== "function") throw new Error("nolink");
    if (jobId != null && job.id !== jobId) throw new Error("job");
    return { ann, job, frame: ann.player.frame.number };
  }

  const isBox = (s) => s.shapeType === "rectangle" && !s.rotation && Array.isArray(s.points);

  async function refresh() {
    const { job, frame, ann } = ctx();
    const all = !!store.getState().settings?.workspace?.showAllInterpolationTracks;
    const states = await job.annotations.get(frame, all, ann.annotations.filters || []);
    const gt = (ann.annotations.states || []).filter((s) => s.isGroundTruth);
    const history = await job.actions.get();
    store.dispatch({ type: "FETCH_ANNOTATIONS_SUCCESS", payload: { states: [...states, ...gt], intervals: [], history } });
    return history.undo.length;
  }

  const steps = async (job) => (await job.actions.get()).undo.length;
  async function stateAt(job, frame, clientID) {
    const s = (await job.annotations.get(frame, true, [])).find((x) => x.clientID === clientID);
    if (!s) throw new Error("Không còn thấy track này trên CVAT.");
    if (s.lock) throw new Error("Track đang khoá trên CVAT. Mở khoá rồi làm lại.");
    return s;
  }

  const ops = {
    async hello({ jobId }) {
      ctx(jobId);
      schedule();
      return { ok: true };
    },
    /** Annotation đang có trong trang, kể cả phần chưa Save. */
    async read({ jobId }) {
      const { job } = ctx(jobId);
      const { tracks, shapes } = await job.annotations.export();
      return { tracks, shapes: shapes.filter((s) => s.type === "rectangle") , others: shapes.filter((s) => s.type !== "rectangle").length };
    },
    async add({ jobId, tracks }) {
      const { job, frame } = ctx(jobId);
      await job.annotations.commit({ tracks }, {}, frame);
    },
    async remove({ jobId, clientIDs }) {
      const { job, frame } = ctx(jobId);
      for (const id of clientIDs) {
        const t = (await job.annotations.export()).tracks.find((x) => x.clientID === id);
        if (t) await stateAt(job, t.frame, id);
      }
      await job.annotations.commit({}, { tracks: clientIDs.map((clientID) => ({ clientID })) }, frame);
    },
    /** boxes: [{f, points, outside, occluded}], f là số frame của CVAT. */
    async set({ jobId, clientID, boxes }) {
      const { job } = ctx(jobId);
      for (const b of boxes) {
        const s = await stateAt(job, b.f, clientID);
        s.points = b.points;
        if (s.objectType === "track" && b.outside != null) s.outside = b.outside;
        if (b.occluded != null) s.occluded = b.occluded;
        await s.save();
      }
    },
    async "drop-key"({ jobId, clientID, frame }) {
      const { job } = ctx(jobId);
      const s = await stateAt(job, frame, clientID);
      if (!s.keyframe) throw new Error(`Frame ${frame} không phải keyframe của track này.`);
      s.keyframe = false;
      await s.save();
    },
    async undo({ jobId, count }) {
      const { job } = ctx(jobId);
      await job.actions.undo(count);
    },
  };
  const WRITES = new Set(["add", "remove", "set", "drop-key", "undo"]);

  document.addEventListener("trackassist:ask", async (e) => {
    const { id, op, args } = JSON.parse(e.detail);
    let out;
    try {
      if (!Object.hasOwn(ops, op)) throw new Error("nolink");
      const before = WRITES.has(op) ? await steps(ctx(args.jobId).job) : 0;
      let error = null, data;
      try {
        data = await ops[op](args);
      } catch (err) {
        error = err;
      }
      // Đang sửa dở mà lỗi thì vẫn vẽ lại, để màn hình đúng với dữ liệu.
      const after = WRITES.has(op) ? await refresh() : 0;
      out = error ? { id, error: error.message } : { id, data: data ?? { steps: after - before, undo: after } };
    } catch (err) {
      out = { id, error: err.message };
    }
    document.dispatchEvent(new CustomEvent("trackassist:answer", { detail: JSON.stringify(out) }));
  });

  // ------------------------------------------------ báo frame, box đang chọn và annotation đổi

  let timer = null, lastStates = null, lastSig = "", rev = 0;
  function schedule() {
    timer ??= setTimeout(push, 60);
  }
  function push() {
    timer = null;
    const ann = store?.getState()?.annotation, job = ann?.job?.instance;
    if (!job) return;
    const { states, activatedStateID, history } = ann.annotations;
    if (states !== lastStates || job !== lastJob) rev++;
    lastStates = states;
    lastJob = job;
    const msg = {
      jobId: job.id, frame: ann.player.frame.number, busy: !!ann.player.frame.fetching, active: activatedStateID, rev, undo: history?.undo?.length || 0,
      cursor: ann.canvas.activeControl === "cursor",
      boxes: states.filter((s) => !s.isGroundTruth && !s.outside && isBox(s)).map((s) => ({ id: s.clientID, track: s.objectType === "track", label: s.label.id, name: s.label.name, lock: !!s.lock, points: [...s.points] })),
    };
    const sig = JSON.stringify(msg);
    if (sig === lastSig) return;
    lastSig = sig;
    document.dispatchEvent(new CustomEvent("trackassist:state", { detail: sig }));
  }
})();
