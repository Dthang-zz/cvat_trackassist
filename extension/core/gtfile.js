// Đọc file GT người dùng chọn: gt.json của trackassist, annotations.xml hoặc ZIP "CVAT for video 1.1".
// Chạy ở trang có DOMParser, không chạy trong service worker.

export class FileError extends Error {}

/** Lấy một file trong ZIP (stored hoặc deflate) mà không cần thư viện. */
export async function unzipOne(buf, match) {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new FileError("File ZIP hỏng.");
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0 && v.getUint32(p, true) === 0x02014b50; n--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    if (match(name)) {
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Blob([new Uint8Array(buf, from, size)]);
      if (method === 0) return raw.text();
      if (method === 8) return new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      throw new FileError("ZIP dùng kiểu nén chưa hỗ trợ.");
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw new FileError("Trong ZIP không có annotations.xml.");
}

export function clipFromXml(text) {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  if (doc.querySelector("parsererror") || doc.documentElement.tagName !== "annotations") throw new FileError("Không phải file XML của CVAT.");
  if (doc.querySelector("annotations > image")) throw new FileError("Đây là bản CVAT for images. Hãy xuất “CVAT for video 1.1”.");
  const meta = doc.querySelector("meta > job") || doc.querySelector("meta > task");
  const field = (k) => meta?.querySelector(`:scope > ${k}`)?.textContent;
  const start = Number(field("start_frame") || 0);
  const at = (e, k, d = 0) => Number(e.getAttribute(k) ?? d);
  let last = -1;
  const tracks = [...doc.querySelectorAll("annotations > track")].map((t) => ({
    id: at(t, "id"), label: t.getAttribute("label") || "unknown", score: null, meta: {},
    boxes: [...t.querySelectorAll(":scope > box")].map((b) => {
      const f = at(b, "frame") - start;
      last = Math.max(last, f);
      return { f, x1: at(b, "xtl"), y1: at(b, "ytl"), x2: at(b, "xbr"), y2: at(b, "ybr"), keyframe: at(b, "keyframe", 1) === 1, outside: at(b, "outside") === 1, occluded: at(b, "occluded") === 1 };
    }),
  })).filter((t) => t.boxes.length);
  const stop = field("stop_frame"), size = Number(field("size") || 0);
  return {
    clip_id: field("name") || "gt", width: Number(doc.querySelector("original_size > width")?.textContent || 0), height: Number(doc.querySelector("original_size > height")?.textContent || 0),
    frames: stop != null ? Number(stop) - start + 1 : size || last + 1, tracks,
  };
}

/** {clip} nếu là GT, {ignore} nếu là ignore.json. */
export async function readGtFile(file) {
  if (/\.zip$/i.test(file.name)) return { clip: clipFromXml(await unzipOne(await file.arrayBuffer(), (n) => /(^|\/)annotations\.xml$/.test(n))) };
  const text = await file.text();
  if (/\.xml$/i.test(file.name)) return { clip: clipFromXml(text) };
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    throw new FileError(`${file.name}: không đọc được JSON.`);
  }
  if (Array.isArray(d?.tracks) && d.frames) return { clip: d };
  if (d && typeof d === "object" && Object.entries(d).every(([k, v]) => /^\d+$/.test(k) && Array.isArray(v))) return { ignore: d };
  throw new FileError(`${file.name}: không phải gt.json hoặc ignore.json của trackassist.`);
}
