import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Adjust } from "@/lib/adjust";
import { originalPreview, prepareCatalogImage } from "@/lib/cutout";
import { RpcError } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";

const BUCKET = "catalog-images";
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { "image/webp": "webp", "image/png": "png", "image/jpeg": "jpg" };

function fileNameFor(productName: string, extension: string) {
  const slug = productName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `${slug || "product"}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
}

/** People's own photos can be up to 5 MB (the app's bucket limit); uploads here up to 6 MB. */
export const MAX_SOURCE_BYTES = 6 * 1024 * 1024;

/**
 * Cuts a photo out for the shelf (lib/cutout.ts). With `requireCutOut`, a photo whose
 * background couldn't be removed is refused rather than stored as it is.
 */
type PrepareOptions = { requireCutOut?: boolean; adjust?: Adjust };

/** Types people's own photos may have, besides what can be uploaded here. */
const readable = (type: string) => Boolean(EXTENSIONS[type]) || type === "image/heic" || type === "image/heif";

export async function prepare(body: Blob, type: string, { requireCutOut = false, adjust }: PrepareOptions = {}) {
  if (!readable(type)) {
    throw new RpcError("That file type isn't supported. Use a WebP, PNG or JPG image.");
  }
  if (body.size > MAX_SOURCE_BYTES) throw new RpcError("That image is over 6 MB. Choose a smaller one.");
  const prepared = await prepareCatalogImage(await body.arrayBuffer(), adjust).catch(() => {
    throw new RpcError("That image couldn't be read. Try another file.");
  });
  if (requireCutOut && !prepared.cutOut) {
    throw new RpcError("The background couldn't be removed from this photo. Upload one on a plain background instead.");
  }
  return prepared;
}

/** The photo turned as asked, as a JPEG to crop on or compare with. */
export async function original(body: Blob, type: string, turn: Adjust["turn"]) {
  if (!readable(type)) throw new RpcError("That file type isn't supported. Use a WebP, PNG or JPG image.");
  if (body.size > MAX_SOURCE_BYTES) throw new RpcError("That image is over 6 MB. Choose a smaller one.");
  return originalPreview(await body.arrayBuffer(), turn).catch(() => {
    throw new RpcError("That image couldn't be read. Try another file.");
  });
}

async function store(body: Blob, type: string, productName: string, options?: PrepareOptions) {
  // Every catalogue photo stands on the app's shelf: cut out, trimmed, stored as WebP.
  const prepared = await prepare(body, type, options);
  const fileName = fileNameFor(productName, "webp");
  const supabase = await createClient();
  const { error } = await supabase.storage.from(BUCKET).upload(fileName, prepared.body, { contentType: prepared.type });
  if (error) throw new RpcError("The image didn't upload. Try again.");
  return `${BUCKET}/${fileName}`;
}

/** Stores a photo already cut out for the shelf (a WebP from prepare) as a catalogue photo. */
export async function storeCutOut(body: Blob | Buffer, productName: string) {
  const fileName = fileNameFor(productName, "webp");
  const supabase = await createClient();
  const { error } = await supabase.storage.from(BUCKET).upload(fileName, body, { contentType: "image/webp" });
  if (error) throw new RpcError("The image didn't upload. Try again.");
  return `${BUCKET}/${fileName}`;
}

/** Removes a catalogue photo stored for an approval that then didn't go through. Best effort. */
export async function discardStored(path: string | null) {
  if (!path?.startsWith(`${BUCKET}/`)) return;
  const supabase = await createClient();
  await supabase.storage.from(BUCKET).remove([path.slice(BUCKET.length + 1)]);
}

/** Uploads the form's `image` file, if there is one, and returns its catalogue path. */
export async function uploadImage(form: FormData, productName: string, adjust?: Adjust) {
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) return null;
  return store(file, file.type, productName, { adjust });
}

/**
 * Someone's own photo, sent with their product. Readable by admins while the submission waits,
 * and afterwards if it went into the catalogue and they didn't say no to sharing it (storage
 * policy "photos: admins read submitted").
 */
export async function downloadOwnPhoto(path: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("product-photos").download(path);
  if (error || !data) throw new RpcError("Their photo couldn't be loaded. Reload the page and try again.");
  return data;
}

/** Their photo, cut out and stored as the catalogue photo. Refused if it can't be cut out. */
export async function storeOwnPhoto(path: string, productName: string, adjust?: Adjust) {
  const photo = await downloadOwnPhoto(path);
  return store(photo, photo.type || "image/jpeg", productName, { requireCutOut: true, adjust });
}

/** Private, loopback and link-local addresses: never fetched, so a page can't point us inside. */
function isPrivate(address: string) {
  if (isIP(address) === 6) {
    const a = address.toLowerCase();
    if (a.startsWith("::ffff:")) return isPrivate(a.slice(7));
    return a === "::1" || a === "::" || a.startsWith("fc") || a.startsWith("fd") || a.startsWith("fe8") ||
      a.startsWith("fe9") || a.startsWith("fea") || a.startsWith("feb");
  }
  const [a, b] = address.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
}

async function assertPublic(url: URL) {
  if (url.protocol !== "https:") throw new RpcError("Only https photos can be used.");
  if (url.username || url.password || (url.port && url.port !== "443")) throw new RpcError("That photo address can't be used.");
  const addresses = await lookup(url.hostname, { all: true }).catch(() => []);
  if (addresses.length === 0 || addresses.some((a) => isPrivate(a.address))) {
    throw new RpcError("That photo couldn't be reached.");
  }
}

/**
 * Copies a photo from the shop page into the catalogue bucket. Follows at most three redirects,
 * checking each hop, and reads at most 2 MB.
 */
export async function copyPageImage(address: string, productName: string, adjust?: Adjust) {
  const { body, type } = await fetchPageImage(address);
  return store(body, type, productName, { adjust });
}

/** Fetches a public https address, following at most three redirects and checking each hop. */
async function followSafely(address: string, accept: string) {
  let url = new URL(address);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: { accept, "user-agent": "Mozilla/5.0 (compatible; BeautyShelfAdmin/1.0)" },
    });
    const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (!next) return { response, url };
    url = new URL(next, url);
  }
  return null;
}

/** Reads a response body, refusing more than `limit` bytes. */
async function readCapped(response: Response, limit: number, tooBig: string) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new RpcError(tooBig);
    }
    chunks.push(value);
  }
  return chunks;
}

/** Downloads a photo from a shop page, with the checks above. */
export async function fetchPageImage(address: string) {
  const got = await followSafely(address, "image/webp,image/png,image/jpeg");
  const response = got?.response;
  if (!response || !response.ok) throw new RpcError("That photo couldn't be downloaded. Upload it instead.");

  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!EXTENSIONS[type]) throw new RpcError("That photo isn't a WebP, PNG or JPG. Upload one instead.");
  if (Number(response.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) {
    throw new RpcError("That photo is over 2 MB. Upload a smaller one.");
  }
  const chunks = await readCapped(response, MAX_IMAGE_BYTES, "That photo is over 2 MB. Upload a smaller one.");
  if (!chunks) throw new RpcError("That photo couldn't be downloaded. Upload it instead.");
  return { body: new Blob(chunks as BlobPart[], { type }), type };
}

/** A shop page's HTML (at most 3 MB) and the address it ended up at, with the same checks. */
export async function fetchPageHtml(address: string) {
  return fetchPublicText(address, "text/html,application/xhtml+xml");
}

/** Any public text (a page, a shop's product JSON), at most 3 MB, with the same checks. */
export async function fetchPublicText(address: string, accept: string) {
  let parsed: URL;
  try {
    parsed = new URL(address);
  } catch {
    throw new RpcError("That isn’t a full link. Paste the https:// address of the page.");
  }
  const got = await followSafely(parsed.href, accept);
  if (!got) throw new RpcError("That page redirects too many times.");
  if (!got.response.ok) {
    const status = got.response.status;
    throw new RpcError(
      status === 401 || status === 403 || status === 429
        ? `The site refused to let us read it (${status}).`
        : `That page couldn't be opened (${status}). Check the link, or save the photo and upload it.`,
    );
  }
  const chunks = await readCapped(got.response, 3 * 1024 * 1024, "That page is too big to read.");
  if (!chunks) throw new RpcError("That page couldn't be opened. Check the link, or save the photo and upload it.");
  return { html: new TextDecoder().decode(Buffer.concat(chunks)), url: got.url };
}
