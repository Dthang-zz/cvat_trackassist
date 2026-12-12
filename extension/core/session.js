// Bộ điều khiển phiên: thay cho `trackassist ui`. Không đụng API trình duyệt nên test được bằng node.
// store: {get(key), set(key, value), remove(key)} bất đồng bộ. Mọi lệnh chạy lần lượt để không ghi chồng.
import * as T from "./timer.js";
import { assistRule, describeJob, DRAFT_CONDS, toClip } from "./cvat.js";
import { CLASSES, coverage, draftTracks, extendBoxes, followBoxes, guessMap, snapBox, toCvatTrack, withDense } from "./suggest.js";
import { denseBoxes, iou } from "./schema.js";
import { countBaseline, countPilot, keyframeCount } from "./edits.js";
import { checkClip } from "./qc.js";
import { evaluate } from "./mot.js";
import { parseCsv } from "./csv.js";

const META_RULES = new Set(["noi_id", "lap_khoang", "doi_lop", "diem_thap", "rider"]);

/** Các phiên một clip của nhóm phải có, theo thiết kế thí nghiệm. */
export function requiredConditions(clip) {
  if (clip === "C00") return ["hieu_chuan"];
  return clip.startsWith("K") ? ["doi_chung"] : ["baseline", "pilot"];
}

export const gtKey = (s) => (s.group ? `gt:N1-02A/${s.clip_id}` : `gt:${s.key}`);

/** Lý do chưa được xem điểm so với GT, hoặc null. */
export function gtLock(s, sessions, timer) {
  const same = (x) => (s.group ? x.group && x.clip_id === s.clip_id : x.key === s.key);
  if (timer && same(timer)) return "Điểm ẩn khi đang bấm giờ.";
  if (s.measured) {
    const done = new Set(sessions.filter((x) => same(x) && x.xong).map((x) => x.dieu_kien));
    if (requiredConditions(s.clip_id).some((c) => !done.has(c))) return `Điểm ẩn tới khi đo xong mọi phiên của ${s.clip_id}.`;
  }
  return null;
}

function countEdits(cond, pre, final) {
  if (!DRAFT_CONDS.has(cond)) return countBaseline(final);
  if (!pre) return null;
  const e = countPilot(pre, final);
  const n = keyframeCount(pre);
  return { ...e, kept_ratio: n ? e.kf_kept / n : null };
}

const noTracks = (clip) => !clip.tracks.length && (clip.skipped.shapes > 0 || clip.skipped.tracks > 0);

export function createApi(store, now = Date.now) {
  const sessions = async () => (await store.get("sessions")) || [];
  const timer = async () => (await store.get("timer")) || null;

  async function score(row, all) {
    const gt = await store.get(gtKey(row));
    if (!gt || gtLock(row, all, await timer())) return null;
    const final = await store.get(`final:${row.key}`);
    if (!final || final.frames !== gt.clip.frames) return null;
    const snap = DRAFT_CONDS.has(row.dieu_kien) ? await store.get(`snap:${row.key}`) : null;
    return { ...evaluate(gt.clip, final, gt.ignore || {}), draft: snap?.tracks.length ? evaluate(gt.clip, snap, gt.ignore || {}) : null };
  }

  /** Một dòng trong bảng "Các lần chấm". Số không đổi thì chỉ cập nhật giờ. */
  function remember(row) {
    const q = row.quality || {};
    const cur = { t: now(), minutes: row.phut_lam, edits: row.edits?.total ?? null, mota: q.mota ?? null, idf1: q.idf1 ?? null, idsw: q.num_switches ?? null };
    const old = row.hist || [];
    const same = old[0] && ["minutes", "edits"].every((k) => old[0][k] === cur[k]) && ["mota", "idf1", "idsw"].every((k) => old[0][k] == null || old[0][k] === cur[k]);
    row.hist = (same ? [cur, ...old.slice(1)] : [cur, ...old]).slice(0, 20);
  }

  /** So phiên sửa nháp với phiên gán tay cùng clip, theo ngưỡng của báo cáo. */
  function vsBaseline(row, all) {
    if (!row.group || row.dieu_kien !== "pilot") return null;
    const b = all.find((s) => s.group && s.clip_id === row.clip_id && s.dieu_kien === "baseline" && s.xong);
    if (!b) return null;
    const pct = (a, c) => (a != null && c ? a / c - 1 : null), diff = (a, c) => (a != null && c != null ? a - c : null);
    return { minutes_pct: pct(row.phut_lam, b.phut_lam), edits_pct: pct(row.edits?.total, b.edits?.total), mota: diff(row.quality?.mota, b.quality?.mota), idf1: diff(row.quality?.idf1, b.quality?.idf1) };
  }

  // ---- gợi ý của model

  const drafts = new Map(); // khoá phiên → {sig, tracks}: tính lại chỉ khi quét lại hoặc đổi ghép nhãn
  async function assistant({ info, clip, labels }) {
    const cfg = (await store.get("cfg")) || {};
    const rule = assistRule(info, cfg);
    const scan = rule.on ? await store.get(`ai:${info.key}`) : null;
    if (!scan || !clip) return { rule, scan: null, drafts: [] };
    const sign = labels.map((l) => `${l.id}:${l.name}`).join("|");
    const map = { ...guessMap(labels), ...((await store.get("ai-map"))?.[sign] || {}) };
    const sig = JSON.stringify([scan.at, map]);
    if (drafts.get(info.key)?.sig !== sig) drafts.set(info.key, { sig, tracks: draftTracks(scan, map, clip.frames) });
    const live = withDense(clip);
    for (const s of clip.boxes || []) live.push({ client_id: s.client_id, shape: true, dense: new Map([[s.f, s]]) });
    const min = cfg.ai_min ?? 0.3;
    const gone = scan.dismissed || [];
    const list = drafts.get(info.key).tracks.map((t) => {
      const dense = denseBoxes(t, clip.frames);
      const hidden = gone.some((g) => dense.has(g.f) && iou(dense.get(g.f), g) > 0.7);
      return { t, dense, hidden, weak: t.score < min, cover: coverage(t, live, clip.frames) };
    });
    return { rule, scan, map, sign, min, live, drafts: list };
  }

  function planView(a, clip, full) {
    if (!a.scan) return { rule: a.rule, scan: null };
    const seen = {};
    for (const fr of a.scan.frames) for (const c of new Set(fr.map((d) => CLASSES[d[0]]))) seen[c] = (seen[c] || 0) + 1;
    return {
      rule: a.rule, min: a.min, map: a.map, seen,
      scan: { from: a.scan.from, to: a.scan.from + a.scan.frames.length - 1, at: a.scan.at, dismissed: (a.scan.dismissed || []).length },
      tracks: a.drafts.map(({ t, dense, hidden, weak, cover }) => {
        const fs = [...dense.keys()].sort((x, y) => x - y), f0 = fs[0], f1 = fs[fs.length - 1];
        const r = (v) => Math.round(v * 10) / 10;
        return {
          id: t.id, label: t.label, label_id: a.map[t.label], score: t.score, f0, f1, n: fs.length, open: !hidden && !weak && cover.state !== "done", cover,
          boxes: full ? Array.from({ length: f1 - f0 + 1 }, (_, i) => { const b = dense.get(f0 + i); return b ? [r(b.x1), r(b.y1), r(b.x2), r(b.y2)] : null; }) : undefined,
        };
      }),
    };
  }

  function missedRows(a) {
    return a.drafts.filter((d) => !d.hidden && !d.weak && d.cover.state !== "done").map(({ t, dense, cover }) => {
      const frames = cover.missing.reduce((n, [s, e]) => n + e - s + 1, 0), at = cover.missing[0][0];
      return {
        rule: cover.state === "new" ? "bo_sot" : "thieu_doan", severity: cover.state === "new" ? "vua" : "thap", label: t.label, track_id: cover.by, draft: t.id,
        frame_start: at, frame_end: cover.missing[cover.missing.length - 1][1],
        message: cover.state === "new" ? `model thấy ở ${dense.size} frame, độ chắc ${t.score.toFixed(2).replace(".", ",")}, chưa có track nào` : `track ${cover.by} chưa theo vật này ở ${frames} frame`,
      };
    });
  }

  function context({ origin, job, taskName, data }) {
    const info = describeJob({ origin, job, taskName });
    const clip = data ? toClip({ job, ...data }, info.clip_id) : null;
    // Hình chữ nhật rời (không phải track): chỉ dùng để biết vật nào đã có người gán.
    if (clip) clip.boxes = data.annotations.shapes.filter((s) => s.points).map((s) => ({ client_id: s.clientID, f: s.frame - job.start_frame, x1: s.points[0], y1: s.points[1], x2: s.points[2], y2: s.points[3] }));
    return { info, clip, labels: data?.labels || [] };
  }

  async function status({ info, clip, labels }) {
    const [all, st, snap, rv, cfg] = await Promise.all([sessions(), timer(), store.get(`snap:${info.key}`), store.get(`rv:${info.key}`), store.get("cfg")]);
    const saved = all.find((s) => s.key === info.key) || null;
    const mine = st?.key === info.key;
    const condition = info.condition || (mine ? st.dieu_kien : saved?.dieu_kien) || (clip?.tracks.length ? "sua" : "tu_dau");
    const out = { info: { ...info, condition }, timer: T.view(st, now()), row: saved, counts: null, qc: null };
    if (clip) out.counts = { frames: clip.frames, tracks: clip.tracks.length, keyframes: keyframeCount(clip), skipped: clip.skipped, only_shapes: noTracks(clip) };
    if (saved) {
      const gt = await store.get(gtKey(saved));
      const lock = gtLock(saved, all, st);
      out.row = { ...saved, has_gt: !!gt, gt_lock: gt ? lock : null, quality: lock ? null : saved.quality };
      if (lock) out.row.hist = (saved.hist || []).map((x) => ({ ...x, mota: null, idf1: null, idsw: null }));
      out.row.vs = vsBaseline(out.row, lock ? all.map((s) => ({ ...s, quality: null })) : all);
    }
    out.info.assist = assistRule(out.info, cfg);
    if (!clip) return out;

    const qc = { state: "live", rows: [], note: "", imported: rv?.length || 0 };
    if (clip.tracks.length === 0 && out.info.assist.on && !noTracks(clip) && labels) {
      out.qc = { ...qc, rows: missedRows(await assistant({ info: out.info, clip, labels })) };
    } else if (info.group && !DRAFT_CONDS.has(condition)) out.qc = { ...qc, state: "off", note: "Phiên gán tay không xem chỗ QC, để so công bằng với phiên sửa nháp." };
    else if (noTracks(clip)) out.qc = { ...qc, state: "off", note: "Job chỉ có hình rời hoặc track không phải box: chưa quét được." };
    else {
      // Clip đo: trong lúc bấm giờ chỉ xem danh sách có từ lúc bắt đầu, giống review.csv của quy trình đã chốt.
      const frozen = info.measured && mine;
      const src = frozen && snap ? snap : clip;
      const ids = new Map(src.tracks.map((t) => [t.id, t.cvat_id]));
      const client = new Map(src.tracks.map((t) => [t.id, t.client_id]));
      const missed = out.info.assist.on && labels ? missedRows(await assistant({ info: out.info, clip, labels })) : [];
      const live = checkClip(src, cfg?.qc).map((r) => {
        const pair = r.rule === "chong_track" ? r.message.match(/^track (\d+) và (\d+)/) : null;
        // box_nhay: keyframe đặt sai ở một trong hai đầu thì bỏ đi là hết nhảy (giữ lại keyframe đầu track).
        const keys = r.rule === "box_nhay" ? src.tracks.find((t) => t.id === r.track_id).boxes.filter((b) => !b.outside).map((b) => b.f).slice(1) : [];
        const drop = [r.frame_end, r.frame_start].find((f) => keys.includes(f)) ?? null;
        return { ...r, drop, cvat_id: ids.get(r.track_id), client_id: frozen ? null : client.get(r.track_id), other: pair ? client.get(+pair[2]) : null };
      });
      const extra = (rv || []).filter((r) => META_RULES.has(r.rule)).map((r) => ({ ...r, track_id: +r.track_id, frame_start: +r.frame_start, frame_end: +r.frame_end, from_draft: true }));
      const order = { cao: 0, vua: 1, thap: 2 };
      qc.rows = [...missed, ...live, ...extra].sort((a, b) => order[a.severity] - order[b.severity] || a.frame_start - b.frame_start);
      if (frozen) Object.assign(qc, { state: "frozen", note: "Danh sách lấy lúc bắt đầu. Quét lại được sau khi kết thúc phiên." });
      out.qc = qc;
    }
    return out;
  }

  const routes = {
    async timer() {
      return T.view(await timer(), now());
    },
    async job(b) {
      return status(context(b));
    },
    async start(b) {
      const { info, clip, labels } = context(b);
      if (!info.can_time) throw new T.TimerError("Bản nháp tự do không bấm giờ.");
      const all = await sessions();
      const dieu_kien = info.condition || (clip.tracks.length ? "sua" : "tu_dau");
      // Cùng clip và điều kiện nhưng ở job khác (task đẩy lại) vẫn là một phiên.
      const old = all.find((s) => s.key === info.key || (info.group && s.group && s.clip_id === info.clip_id && s.dieu_kien === dieu_kien));
      const st = T.start(await timer(), { ...info, dieu_kien, url: b.url }, old, b.at ?? now());
      await store.set(`snap:${info.key}`, clip);
      await store.set("timer", st);
      return status({ info, clip, labels });
    },
    async reopen(b) {
      const { info, clip, labels } = context(b);
      const old = (await sessions()).find((s) => s.key === info.key);
      const st = T.reopen(await timer(), { ...info, dieu_kien: old?.dieu_kien, url: b.url }, old, b.at ?? now());
      if (!(await store.get(`snap:${info.key}`))) await store.set(`snap:${info.key}`, clip);
      await store.set("timer", st);
      return status({ info, clip, labels });
    },
    async pause() {
      await store.set("timer", T.pause(await timer(), now()));
      return routes.timer();
    },
    async resume() {
      await store.set("timer", T.resume(await timer(), now()));
      return routes.timer();
    },
    async cancel() {
      const st = await timer();
      if (!st) throw new T.TimerError("Chưa có phiên nào đang bấm giờ.");
      await store.remove("timer");
      if (!(await sessions()).some((s) => s.key === st.key)) await store.remove(`snap:${st.key}`);
      return routes.timer();
    },
    /** data có thể thiếu khi CVAT không trả lời: vẫn ghi được giờ, không có số thao tác. */
    async stop(b) {
      const st = await timer();
      const row = T.stop(st, b, b.at ?? now());
      const { info, clip, labels } = context(b);
      const mark = "[trợ giúp AI]";
      if (row.assist && info.group && !row.ghi_chu.includes(mark)) row.ghi_chu = `${row.ghi_chu} ${mark}`.trim();
      if (info.key !== row.key) throw new T.TimerError("Đồng hồ đang chạy ở job khác.");
      row.edits = clip ? countEdits(row.dieu_kien, await store.get(`snap:${row.key}`), clip) : null;
      if (clip && row.edits?.total === 0 && !b.confirmed) return { confirm: "empty", draft: DRAFT_CONDS.has(row.dieu_kien) };
      if (clip) {
        await store.set(`final:${row.key}`, clip);
        row.checked_at = now();
      }
      const before = await sessions();
      row.hist = before.find((s) => s.key === row.key)?.hist;
      const all = [...before.filter((s) => s.key !== row.key), row];
      await store.remove("timer");
      row.quality = await score(row, all);
      remember(row);
      await store.set("sessions", all);
      return status({ info, clip, labels });
    },
    /** Đếm lại theo bản đang có trên CVAT, sau khi sửa thêm mà không bấm giờ. */
    async recount(b) {
      const { info, clip, labels } = context(b);
      const all = await sessions();
      const row = all.find((s) => s.key === info.key);
      if (!row) throw new T.TimerError("Phiên này chưa ghi giờ.");
      if ((await timer())?.key === info.key) throw new T.TimerError("Phiên đang bấm giờ: bấm Kết thúc để đếm.");
      await store.set(`final:${row.key}`, clip);
      Object.assign(row, { edits: countEdits(row.dieu_kien, await store.get(`snap:${row.key}`), clip), checked_at: now() });
      row.quality = await score(row, all);
      remember(row);
      await store.set("sessions", all);
      return status({ info, clip, labels });
    },
    async review(b) {
      const rows = parseCsv(b.text || "");
      if (!rows.length || !["track_id", "frame_start", "frame_end", "rule", "severity", "message"].every((k) => k in rows[0])) throw new T.TimerError("File không đúng dạng review.csv của trackassist.");
      const { info, clip, labels } = context(b);
      const clips = new Set(rows.map((r) => r.clip_id).filter(Boolean));
      if (info.group && clips.size && !clips.has(info.clip_id)) throw new T.TimerError(`File này là của clip ${[...clips].join(", ")}, job đang mở là ${info.clip_id}.`);
      await store.set(`rv:${info.key}`, rows);
      return status({ info, clip, labels });
    },

    // ---- trợ giúp bằng model. data là annotation đang có trong trang, kể cả phần chưa Save.
    async "ai/plan"(b) {
      const c = context(b);
      return planView(await assistant(c), c.clip, b.full);
    },
    /** scan: {from, width, height, frames: [[[cls, điểm, x1, y1, x2, y2], ...], ...]} */
    async "ai/scan"(b) {
      const c = context(b);
      const rule = assistRule(c.info, await store.get("cfg"));
      if (!rule.on) throw new T.TimerError(rule.why);
      await store.set(`ai:${c.info.key}`, { ...b.scan, at: now(), dismissed: [] });
      const keys = [c.info.key, ...((await store.get("ai-keys")) || []).filter((k) => k !== c.info.key)];
      for (const k of keys.splice(20)) await store.remove(`ai:${k}`); // giữ 20 job quét gần nhất
      await store.set("ai-keys", keys);
      return planView(await assistant(c), c.clip, true);
    },
    /** Đổi độ chắc tối thiểu, ghép nhãn, hoặc bỏ một gợi ý. */
    async "ai/set"(b) {
      const c = context(b);
      let a = await assistant(c);
      if (b.min != null) await store.set("cfg", { ...((await store.get("cfg")) || {}), ai_min: b.min });
      if (b.map) {
        const all = (await store.get("ai-map")) || {};
        await store.set("ai-map", { ...all, [a.sign]: { ...all[a.sign], ...b.map } });
      }
      if (b.dismiss != null || b.restore) {
        const d = a.drafts.find((x) => x.t.id === b.dismiss), f = d && [...d.dense.keys()][0];
        const { dismissed = [], ...scan } = a.scan;
        await store.set(`ai:${c.info.key}`, { ...scan, dismissed: b.restore ? [] : d ? [...dismissed, { ...d.dense.get(f), f }] : dismissed });
      }
      a = await assistant(c);
      return planView(a, c.clip, !!b.map);
    },
    /** Việc trang CVAT cần làm để nhận các gợi ý `ids` (bỏ trống là mọi gợi ý đang mở), hoặc để track `follow` bám theo vật của nó. */
    async "ai/accept"(b) {
      const c = context(b), a = await assistant(c);
      const start = b.job.start_frame, out = { add: [], extend: [] };
      const target = (id) => a.live.find((x) => x.client_id === id && !x.shape);
      const extend = (t, by, boxes) => boxes.length && out.extend.push({ client_id: by, to: t.boxes.filter((x) => !x.outside).at(-1).f + start, boxes: boxes.map((x) => ({ ...x, f: x.f + start })) });
      if (b.follow != null) {
        const best = a.drafts.filter((x) => x.cover.by === b.follow).map((x) => [x.t, followBoxes(x.t, target(b.follow), c.clip.frames)]).sort((x, y) => y[1].length - x[1].length)[0];
        if (best) extend(best[0], b.follow, best[1]);
        return out;
      }
      for (const { t, hidden, weak, cover } of a.drafts) {
        if (b.ids ? !b.ids.includes(t.id) : hidden || weak) continue;
        if (cover.state === "new") out.add.push(toCvatTrack(t, a.map[t.label], start, b.ids ? "semi-auto" : "auto"));
        else if (cover.state === "extend" && b.ids) extend(t, cover.by, extendBoxes(t, cover.missing, target(cover.by), c.clip.frames));
      }
      return out;
    },
    async "ai/snap"(b) {
      const { info, labels } = context(b);
      const rule = assistRule(info, await store.get("cfg"));
      if (!rule.on) throw new T.TimerError(rule.why);
      const sign = labels.map((l) => `${l.id}:${l.name}`).join("|");
      const map = { ...guessMap(labels), ...((await store.get("ai-map"))?.[sign] || {}) };
      const scan = await store.get(`ai:${info.key}`);
      const dets = b.dets || scan?.frames[b.f - scan.from];
      if (!dets) return { need: true }; // frame này chưa quét: trang gửi ảnh cho model rồi hỏi lại
      const [x1, y1, x2, y2] = b.box;
      return { box: snapBox({ x1, y1, x2, y2 }, dets, map, b.label_id) };
    },
    /** Ghi nhận trợ giúp đã dùng trong phiên đang bấm giờ. */
    async "ai/used"(b) {
      const st = await timer(), { info } = context(b);
      if (st?.key === info.key) {
        const used = { added: 0, extended: 0, snapped: 0, fixed: 0, ...st.assist };
        for (const k of Object.keys(used)) used[k] = Math.max(0, used[k] + (b.used[k] || 0));
        await store.set("timer", { ...st, assist: Object.values(used).some(Boolean) ? used : null });
      }
      return routes.timer();
    },

    // ---- trang Lịch sử
    async history() {
      const [all, st] = [await sessions(), await timer()];
      const rows = [];
      for (const s of all) {
        const gt = await store.get(gtKey(s));
        const lock = gtLock(s, all, st);
        rows.push({ ...s, has_gt: !!gt, gt_name: gt?.name || null, has_ignore: !!gt?.ignore, gt_lock: lock, quality: lock ? null : s.quality });
      }
      return { sessions: rows.sort((a, b) => b.bat_dau - a.bat_dau), timer: T.view(st, now()), cfg: (await store.get("cfg")) || {} };
    },
    async "set-gt"({ key, clip, ignore, name }) {
      const all = await sessions();
      const row = all.find((s) => s.key === key);
      if (!row) throw new T.TimerError("Không tìm thấy phiên.");
      const slot = gtKey(row);
      const old = await store.get(slot);
      const gt = { clip: clip || old?.clip, ignore: ignore || (clip ? null : old?.ignore), name: name || old?.name };
      if (!gt.clip) throw new T.TimerError("Chọn file GT trước, rồi mới tới file vùng bỏ qua.");
      const final = await store.get(`final:${key}`);
      if (final && final.frames !== gt.clip.frames) throw new T.TimerError(`File GT có ${gt.clip.frames} frame, job có ${final.frames}. Có thể chọn nhầm clip.`);
      await store.set(slot, gt);
      for (const s of all) if (gtKey(s) === slot) s.quality = await score(s, all);
      await store.set("sessions", all);
      return routes.history();
    },
    /** Điểm vừa hết ẩn (phiên cuối của clip đã xong) thì tính cho các phiên trước đó. */
    async rescore() {
      const all = await sessions();
      let changed = false;
      for (const s of all) {
        if (s.quality) continue;
        s.quality = await score(s, all);
        changed ||= !!s.quality;
      }
      if (changed) await store.set("sessions", all);
      return routes.history();
    },
    async delete({ key }) {
      if ((await timer())?.key === key) throw new T.TimerError("Phiên này đang bấm giờ.");
      await store.set("sessions", (await sessions()).filter((s) => s.key !== key));
      for (const k of ["snap", "final", "rv"]) await store.remove(`${k}:${key}`);
      return routes.history();
    },
    async "set-cfg"(patch) {
      await store.set("cfg", { ...((await store.get("cfg")) || {}), ...patch });
      return routes.history();
    },
  };

  let queue = Promise.resolve();
  return function handle(path, body = {}) {
    const run = async () => {
      if (!Object.hasOwn(routes, path)) return { ok: false, error: `Không có lệnh ${path}` };
      try {
        return { ok: true, data: await routes[path](body) };
      } catch (e) {
        if (!(e instanceof T.TimerError)) console.error(path, e);
        return { ok: false, error: e instanceof T.TimerError ? e.message : `Lỗi trong extension: ${e.message}` };
      }
    };
    return (queue = queue.then(run, run));
  };
}
