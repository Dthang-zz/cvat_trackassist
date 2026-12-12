// Chạy YOLO trong trình duyệt. Trang ẩn do service worker mở khi cần, tự đóng sau vài phút không dùng để trả bộ nhớ GPU.
import { decode, letterbox, toTensor } from "./core/yolo.js";

const SIZE = 1280, STRIDE = 32, IDLE_MS = 3 * 60 * 1000;
const url = (p) => chrome.runtime.getURL(p);
let ready = null, idle = null;

// Chrome trên Windows bỏ qua powerPreference và ghi một cảnh báo vào trang lỗi của extension mỗi lần có người xin
// (ONNX Runtime luôn xin). Chọn GPU nào là do cài đặt đồ hoạ của Windows, nên ở đây bỏ tuỳ chọn đó đi.
if (navigator.gpu && navigator.userAgentData?.platform === "Windows") {
  const ask = navigator.gpu.requestAdapter.bind(navigator.gpu);
  navigator.gpu.requestAdapter = ({ powerPreference, ...rest } = {}) => ask(rest);
}

async function load() {
  const head = await fetch(url("model/yolo11s.onnx")).catch(() => null);
  if (!head?.ok) throw new Error("nomodel");
  let ort;
  try {
    ort = await import(url("vendor/ort.webgpu.min.mjs"));
  } catch {
    throw new Error("nomodel");
  }
  ort.env.logLevel = "error";
  ort.env.wasm.wasmPaths = url("vendor/");
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
  const model = new Uint8Array(await head.arrayBuffer());
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
  for (const ep of adapter ? ["webgpu", "wasm"] : ["wasm"]) {
    try {
      const session = await ort.InferenceSession.create(model, { executionProviders: [ep], logSeverityLevel: 3 });
      return { ort, session, ep };
    } catch (e) {
      if (ep === "wasm") throw e;
      console.warn("WebGPU không chạy được, chuyển sang CPU:", e.message);
    }
  }
}

async function detect({ image, width, height }) {
  const { ort, session } = await (ready ??= load());
  const bmp = await createImageBitmap(await (await fetch(image)).blob());
  const r = Math.min(SIZE / Math.max(bmp.width, bmp.height), 4);
  const up = (v) => Math.max(STRIDE, Math.ceil((v * r) / STRIDE - 1e-6) * STRIDE);
  const W = up(bmp.width), H = up(bmp.height);
  const g = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
  const lb = letterbox(bmp.width, bmp.height, W, H);
  g.fillStyle = "rgb(114,114,114)";
  g.fillRect(0, 0, W, H);
  g.drawImage(bmp, lb.left, lb.top, lb.nw, lb.nh);
  const input = new ort.Tensor("float32", toTensor(g.getImageData(0, 0, W, H).data, W, H), [1, 3, H, W]);
  let out;
  try {
    out = Object.values(await session.run({ [session.inputNames[0]]: input }))[0];
  } catch (e) {
    ready = null; // GPU bị thu hồi (máy ngủ, driver khởi động lại): lần sau nạp lại model
    throw e;
  }
  // Ảnh máy chủ gửi có thể khác cỡ ghi trong metadata: quy về toạ độ của CVAT.
  const sx = (width || bmp.width) / bmp.width, sy = (height || bmp.height) / bmp.height;
  const boxes = decode(out.data, out.dims, lb, { w: bmp.width, h: bmp.height }, { conf: 0.1, iouThr: 0.7 });
  bmp.close();
  const r2 = (v) => Math.round(v * 100) / 100;
  return boxes.map((b) => [b.cls, Math.round(b.score * 1e4) / 1e4, r2(b.x1 * sx), r2(b.y1 * sy), r2(b.x2 * sx), r2(b.y2 * sy)]);
}

const ops = {
  init: async () => ({ ep: (await (ready ??= load())).ep }),
  detect,
};

let queue = Promise.resolve(); // mỗi lúc một ảnh
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "model" || !Object.hasOwn(ops, msg.op)) return false;
  clearTimeout(idle);
  queue = queue
    .then(() => ops[msg.op](msg))
    .then((data) => reply({ ok: true, data }), (e) => {
      if (msg.op === "init") ready = null;
      console.error(e);
      reply({ ok: false, error: e.message === "nomodel" ? "nomodel" : `Model lỗi: ${e.message}` });
    })
    .finally(() => {
      clearTimeout(idle);
      idle = setTimeout(() => close(), IDLE_MS);
    });
  return true;
});
