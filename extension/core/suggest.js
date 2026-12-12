// Từ box của model tới gợi ý: ghép nhãn, tạo track nháp, so với annotation đang có, đổi sang dạng CVAT.
import { byteTrack, TRACKER } from "./bytetrack.js";
import { refine, REFINE, sparsifyTrack, toRawClip } from "./refine.js";
import { denseBoxes, iou, segments, trackFromDense } from "./schema.js";

const COCO = "person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush".split(",");
/** Tên lớp dùng bên trong: như trackassist (pedestrian), thêm rider là lớp suy ra chứ model không có. */
export const CLASSES = COCO.map((n) => (n === "person" ? "pedestrian" : n));

// Tên nhãn hay gặp cho từng lớp, đã bỏ dấu và ký tự nối.
const ALIAS = {
  pedestrian: "person people human ped nguoi nguoidibo", rider: "cyclist motorcyclist nguoilaixe nguoidixe", car: "oto xeoto xehoi xecon automobile sedan vehicle", truck: "xetai lorry",
  bus: "xebuyt xekhach", motorcycle: "motorbike moto xemay", bicycle: "bike xedap cycle", train: "tau tauhoa", "traffic light": "denhieu dengiaothong trafficlights", "stop sign": "bienstop",
  dog: "cho", cat: "meo", boat: "thuyen", airplane: "plane maybay",
};
const plain = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
// Chưa có nhãn riêng thì dùng nhãn gần nghĩa.
const FALLBACK = { rider: ["pedestrian"], truck: ["car"], bus: ["car"] };

/** {tên lớp: label_id | null}. Nhãn của job phải vẽ được hình chữ nhật. */
export function guessMap(labels) {
  const usable = labels.filter((l) => !l.type || l.type === "rectangle" || l.type === "any");
  const find = (c) => usable.find((l) => [plain(c), ...(ALIAS[c] || "").split(" ")].includes(plain(l.name).replace(/s$/, "")) || plain(l.name) === plain(c));
  const map = {};
  for (const c of [...CLASSES, "rider"]) {
    const hit = find(c) || (FALLBACK[c] || []).filter((x) => c === "rider" || plain(find(x)?.name || "") === "vehicle").map(find).find(Boolean);
    map[c] = hit?.id ?? null;
  }
  return map;
}

/**
 * frames[k] = [[cls, score, x1, y1, x2, y2], ...], frame k của lần quét là frame `from + k` của job.
 * Trả về track nháp có frame tính từ đầu job.
 */
export function draftTracks(scan, map, jobFrames) {
  const wanted = scan.frames.map((dets) => dets.filter(([c]) => map[CLASSES[c]] != null).map(([cls, score, x1, y1, x2, y2]) => ({ cls, score, x1, y1, x2, y2 })));
  const ids = byteTrack(wanted, TRACKER);
  const raw = toRawClip(ids.map((fr) => fr.map((t) => ({ ...t, label: CLASSES[t.cls] }))), scan);
  const n = raw.frames;
  const riders = map.rider != null && map.rider !== map.pedestrian;
  const cfg = {
    ...REFINE,
    filter: { ...REFINE.filter, min_len: Math.min(REFINE.filter.min_len, Math.max(2, Math.ceil(n / 4))) },
    rider: { ...REFINE.rider, enabled: riders },
  };
  return refine(raw, cfg).tracks.map((t) => {
    const boxes = t.boxes.map((b) => ({ ...b, f: b.f + scan.from }));
    const last = boxes[boxes.length - 1], end = scan.from + n;
    // Quét một khúc của job dài: đóng track ở cuối khúc, không để box đứng yên tới cuối job.
    if (!last.outside && end < jobFrames) boxes.push({ ...last, f: end, outside: true });
    return { ...t, boxes };
  });
}

const SAME = 0.4; // IoU coi là cùng vật khi người vẽ lỏng
const TIGHT = 0.7; // như ngưỡng thưa hoá keyframe
const BRIDGE = 0.5; // keyframe người đặt phải khít chừng này mới coi là "track này đang theo vật đó"

/**
 * So một track nháp với annotation đang có.
 * new: chưa ai gán. extend: track `by` mới theo vật này một phần, `missing` là các frame còn thiếu. done: đủ rồi.
 * Frame người đã đặt keyframe thì không bao giờ đụng tới.
 */
export function coverage(draft, live, frames) {
  const d = denseBoxes(draft, frames);
  const free = new Set(d.keys());
  // ByteTrack bỏ qua frame đầu tiên của vật mới, mà người hay vẽ đúng ở frame đó: so với box kế sau.
  const first = Math.min(...d.keys());
  let by = null, most = 0;
  for (const t of live) {
    let keys = 0;
    for (const [f, b] of t.dense) {
      const m = d.get(f) ?? (f === first - 1 ? d.get(first) : null);
      if (!m) continue;
      const v = iou(m, b);
      if (v >= SAME) free.delete(f);
      if (b.keyframe && !t.shape && v >= BRIDGE) keys++;
    }
    if (keys > most) (most = keys), (by = t);
  }
  if (by) for (const [f, b] of by.dense) if (b.keyframe) free.delete(f);
  const missing = segments(free);
  const ratio = free.size / d.size;
  if (free.size <= 2 || ratio < 0.1) return { state: "done", by: by?.client_id ?? null, missing: [] };
  if (by) return { state: "extend", by: by.client_id, missing };
  return { state: ratio >= 0.5 ? "new" : "done", by: null, missing };
}

export const withDense = (clip) => clip.tracks.map((t) => ({ ...t, dense: denseBoxes(t, clip.frames) }));

/** Keyframe cần đặt lên track có sẵn để nó theo tiếp vật của track nháp. */
export function extendBoxes(draft, spans, target, frames) {
  const d = denseBoxes(draft, frames), part = new Map();
  for (const [s, e] of spans) for (let f = s; f <= e; f++) part.set(f, d.get(f));
  const has = target ? target.dense : new Map();
  const t = sparsifyTrack(trackFromDense(0, draft.label, part, frames), frames);
  // Đang đứng yên sai chỗ ở frame sau thì đóng lại; đã đúng chỗ thì không đặt outside đè lên.
  return t.boxes.filter((b) => !(b.outside && has.has(b.f) && d.has(b.f) && iou(has.get(b.f), d.get(b.f)) >= SAME)).map((b) => ({ f: b.f, points: [b.x1, b.y1, b.x2, b.y2], outside: !!b.outside, occluded: !!b.occluded }));
}

/**
 * Người gán bảo track bám theo vật: chỉnh mọi frame còn lệch, và đặt outside ở đoạn vật bị che hoặc đã ra khỏi ảnh.
 * Keyframe người đã đặt giữ nguyên.
 */
export function followBoxes(draft, target, frames) {
  const d = denseBoxes(draft, frames), has = target.dense;
  const mine = new Set([...has].filter(([, b]) => b.keyframe).map(([f]) => f));
  const off = [...d].filter(([f, b]) => !mine.has(f) && !(has.has(f) && iou(b, has.get(f)) >= TIGHT)).map(([f]) => f);
  const out = new Map(extendBoxes(draft, segments(off), target, frames).map((b) => [b.f, b]));
  const put = (f, b, outside) => out.has(f) || mine.has(f) || out.set(f, { f, points: [b.x1, b.y1, b.x2, b.y2], outside, occluded: !!b.occluded });
  const segs = segments(d.keys());
  segs.forEach(([, e], i) => {
    const next = segs[i + 1]?.[0] ?? frames;
    if (e + 1 >= frames || !has.has(e + 1) || [...mine].some((f) => f > e && f < next)) return;
    put(e + 1, d.get(e), true);
    if (next < frames) put(next, d.get(next), false);
  });
  return [...out.values()].sort((a, b) => a.f - b.f);
}

/** Track nháp → track theo định dạng của cvat-core (annotations.commit). */
export function toCvatTrack(draft, labelId, start, source = "auto") {
  return {
    label_id: labelId, group: 0, source, attributes: [], elements: [], frame: draft.boxes[0].f + start,
    shapes: draft.boxes.map((b) => ({ type: "rectangle", frame: b.f + start, points: [b.x1, b.y1, b.x2, b.y2], outside: !!b.outside, occluded: !!b.occluded, rotation: 0, z_order: 0, attributes: [] })),
  };
}

/** Box của model khít nhất với box đang có, hoặc null. */
export function snapBox(box, dets, map, labelId) {
  let best = null, top = 0.3;
  for (const [cls, , x1, y1, x2, y2] of dets) {
    const b = { x1, y1, x2, y2 };
    const v = iou(box, b);
    const s = v + (map[CLASSES[cls]] === labelId ? 0.1 : 0);
    if (v >= 0.3 && s > top) (top = s), (best = b);
  }
  return best;
}
