#!/usr/bin/env node
// Downloads the background-removal model once (about 180 MB), so the first photo you approve
// doesn't wait for it. Same location and source as src/lib/segment.ts.
import { createWriteStream } from "node:fs";
import { mkdir, rename, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx";
const BYTES = 178_648_008;
const path = process.env.CUTOUT_MODEL_PATH || join(homedir(), ".cache", "beauty-shelf-admin", "isnet-general-use.onnx");

const existing = await stat(path).catch(() => null);
if (existing?.size === BYTES) {
  console.log(`Background-removal model is ready: ${path}`);
  process.exit(0);
}
await mkdir(dirname(path), { recursive: true });
console.log("Downloading the background-removal model (about 180 MB)…");
const response = await fetch(URL);
if (!response.ok || !response.body) throw new Error(`Download failed: ${response.status}`);
await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.part`));
if ((await stat(`${path}.part`)).size !== BYTES) throw new Error("The download was incomplete. Run it again.");
await rename(`${path}.part`, path);
console.log(`Saved to ${path}`);
