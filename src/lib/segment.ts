import "server-only";
import { createWriteStream } from "node:fs";
import { mkdir, rename, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";

/**
 * Finds the product in a photo and makes everything else transparent, with IS-Net
 * (general-use dichotomous image segmentation, Apache-2.0), run locally with ONNX Runtime.
 * The model (about 180 MB) is downloaded once, from the rembg project's GitHub release, to
 * ~/.cache/beauty-shelf-admin, or wherever CUTOUT_MODEL_PATH points. `npm run cutout-model`
 * fetches it ahead of time.
 */

const MODEL_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx";
const MODEL_BYTES = 178_648_008;
const SIZE = 1024;
const MEAN = [0.485, 0.456, 0.406];

// turbopackIgnore: the model lives outside the project, so don't trace (and bundle) files from it.
export const modelPath = () =>
  process.env.CUTOUT_MODEL_PATH ||
  join(/* turbopackIgnore: true */ homedir(), ".cache", "beauty-shelf-admin", "isnet-general-use.onnx");

export async function ensureModel() {
  const path = modelPath();
  const existing = await stat(/* turbopackIgnore: true */ path).catch(() => null);
  if (existing && existing.size === MODEL_BYTES) return path;
  await mkdir(dirname(path), { recursive: true });
  const response = await fetch(MODEL_URL);
  if (!response.ok || !response.body) throw new Error(`model download failed: ${response.status}`);
  const partial = `${path}.part`;
  await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(partial));
  if ((await stat(partial)).size !== MODEL_BYTES) throw new Error("model download was incomplete");
  await rename(partial, path);
  return path;
}

type Session = import("onnxruntime-node").InferenceSession;
let session: Promise<Session> | null = null;

function getSession() {
  session ??= (async () => {
    const ort = await import("onnxruntime-node");
    return ort.InferenceSession.create(await ensureModel());
  })().catch((e) => {
    session = null;
    throw e;
  });
  return session;
}

/**
 * Sets the alpha of `px` (RGBA, width × height) from the model's mask, in place.
 * False when the model can't run, or finds nothing that looks like a product.
 */
export async function removeBackground(px: Uint8ClampedArray, width: number, height: number): Promise<boolean> {
  const alpha = await modelMask(px, width, height);
  if (!alpha) return false;
  for (let i = 0; i < width * height; i++) px[i * 4 + 3] = Math.min(px[i * 4 + 3], alpha[i]);
  return true;
}

/** The model's firmed mask (0–255 per pixel), or null when it can't run or finds nothing. */
export async function modelMask(px: Uint8ClampedArray, width: number, height: number): Promise<Buffer | null> {
  let s: Session;
  try {
    s = await getSession();
  } catch (e) {
    console.error("cut-out model unavailable:", e instanceof Error ? e.message : e);
    return null;
  }
  const ort = await import("onnxruntime-node");

  // The model takes a 1024 × 1024 RGB image scaled by its brightest value, minus the ImageNet
  // means (standard deviation 1), as rembg prepares it for IS-Net.
  const rgb = await sharp(Buffer.from(px.buffer, px.byteOffset, px.byteLength), { raw: { width, height, channels: 4 } })
    .removeAlpha()
    .resize(SIZE, SIZE, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  let brightest = 1;
  for (const v of rgb) if (v > brightest) brightest = v;
  const input = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (let c = 0; c < 3; c++) input[c * SIZE * SIZE + i] = rgb[i * 3 + c] / brightest - MEAN[c];
  }
  const output = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
  const mask = output[s.outputNames[0]].data as Float32Array;

  let min = Infinity;
  let max = -Infinity;
  for (const v of mask) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!(max - min > 1e-3)) return null;
  const small = Buffer.alloc(SIZE * SIZE);
  let covered = 0;
  for (let i = 0; i < mask.length; i++) {
    const a = (mask[i] - min) / (max - min);
    // Drop faint haze (reflections, shadows on the counter); keep soft edges.
    const v = a < 0.08 ? 0 : a;
    small[i] = Math.round(v * 255);
    if (v > 0.5) covered++;
  }
  // Nothing found, or everything: not a product on a background.
  const share = covered / (SIZE * SIZE);
  if (share < 0.01 || share > 0.97) return null;

  const alpha = await sharp(small, { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .extractChannel(0)
    .raw()
    .toBuffer();
  firm(alpha, width, height);
  return alpha;
}

/** Below this the model is guessing at background; from FULL up it's sure it's the product. */
const FAINT = 0.12 * 255;
const FULL = 0.5 * 255;

/**
 * Makes the model's mask decisive, in place. It's unsure where a product is the same colour as
 * the background (a white lid on white), which left parts of it see-through; and where its
 * surface is bright, it sometimes leaves holes. So: the middle of its range becomes solid, faint
 * values go, and anything see-through that is enclosed by the product (not connected to the
 * photo's edge) is filled.
 */
function firm(alpha: Buffer, width: number, height: number) {
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = Math.round(Math.min(1, Math.max(0, (alpha[i] - FAINT) / (FULL - FAINT))) * 255);
  }
  // Flood the see-through area in from the edges; whatever it doesn't reach is a hole.
  const outside = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  const visit = (i: number) => {
    if (!outside[i] && alpha[i] < 128) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i + width < width * height) visit(i + width);
  }
  for (let i = 0; i < alpha.length; i++) if (alpha[i] < 128 && !outside[i]) alpha[i] = 255;
}
