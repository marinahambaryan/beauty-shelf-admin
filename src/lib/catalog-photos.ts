import "server-only";
import sharp from "sharp";
import { RpcError, rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";

/**
 * Housekeeping for the catalog-images bucket (D107). Replacing a photo used to leave the old
 * file behind, and the cut-outs made when someone adds a product are PNGs ten times the size
 * of the WebPs saved here. Files are removed through the Storage API (admins may delete).
 */
const BUCKET = "catalog-images";
/** A file nothing uses is only deleted from the list once it's a day old: an add or import may be about to use it. */
const UNUSED_AFTER_MS = 24 * 60 * 60 * 1000;
/** Bigger than this, and not a WebP: worth making smaller. The admin's WebPs are ~25 kB. */
const LARGE_BYTES = 100_000;
/** As big as the admin's own photos (lib/cutout.ts). */
const MAX_EDGE = 900;

export type CatalogPhoto = {
  name: string;
  bytes: number;
  mimetype: string | null;
  created_at: string;
  products: number;
  variants: number;
};

export const catalogPhotos = (names?: string[]) => rpc<CatalogPhoto[]>("admin_catalog_photos", { p_names: names ?? null });

const used = (p: CatalogPhoto) => p.products + p.variants > 0;
export const unusedOf = (rows: CatalogPhoto[], now = Date.now()) =>
  rows.filter((p) => !used(p) && now - Date.parse(p.created_at) > UNUSED_AFTER_MS);
export const largeOf = (rows: CatalogPhoto[]) =>
  rows.filter((p) => used(p) && Number(p.bytes) > LARGE_BYTES && p.mimetype !== "image/webp");
export const totalBytes = (rows: CatalogPhoto[]) => rows.reduce((n, p) => n + Number(p.bytes), 0);

/**
 * Deletes files and returns how many really went. Storage answers without an error when it
 * deletes nothing (it only deletes what the caller may also read), so the count is checked.
 */
async function remove(names: string[]) {
  const supabase = await createClient();
  let gone = 0;
  for (let i = 0; i < names.length; i += 100) {
    const { data, error } = await supabase.storage.from(BUCKET).remove(names.slice(i, i + 100));
    if (error) throw new RpcError("Some photos couldn't be deleted. Try again.");
    gone += data?.length ?? 0;
  }
  return gone;
}

/**
 * Deletes a catalogue photo that was just replaced or removed, if nothing else uses it.
 * Best effort: a failure leaves the file for "Delete unused photos".
 */
export async function forgetIfUnused(path: string | null | undefined) {
  if (!path?.startsWith(`${BUCKET}/`)) return;
  const name = path.slice(BUCKET.length + 1);
  try {
    const [row] = await catalogPhotos([name]);
    if (row && !used(row)) await remove([name]);
  } catch (e) {
    console.error(e);
  }
}

/** Deletes every catalogue photo nothing uses that's over a day old. Says what really went. */
export async function deleteUnused() {
  const unused = unusedOf(await catalogPhotos());
  const gone = await remove(unused.map((p) => p.name));
  if (unused.length && !gone) throw new RpcError("Storage didn't delete them. Check that admins may read catalogue photos (D107).");
  const left = new Set((await catalogPhotos(unused.map((p) => p.name))).map((p) => p.name));
  const deleted = unused.filter((p) => !left.has(p.name));
  return { count: deleted.length, bytes: totalBytes(deleted) };
}

/**
 * Makes big photos smaller: each becomes a WebP of at most 900 px (kept transparent where it
 * was), every product and shade that showed it shows the copy, and the old file goes. A copy
 * that wouldn't be smaller is left alone. At most `limit` at a time.
 */
export async function shrinkLarge(limit = 20) {
  const supabase = await createClient();
  let count = 0;
  let saved = 0;
  for (const p of largeOf(await catalogPhotos()).slice(0, limit)) {
    const { data, error } = await supabase.storage.from(BUCKET).download(p.name);
    if (error || !data) continue;
    const body = await sharp(Buffer.from(await data.arrayBuffer()))
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88, alphaQuality: 100 })
      .toBuffer();
    if (body.byteLength >= Number(p.bytes)) continue;
    const next = `${p.name.replace(/\.[^.]+$/, "")}-${crypto.randomUUID().slice(0, 4)}.webp`;
    const { error: upError } = await supabase.storage.from(BUCKET).upload(next, body, { contentType: "image/webp" });
    if (upError) continue;
    try {
      await rpc("admin_replace_catalog_photo", { p_old: `${BUCKET}/${p.name}`, p_new: `${BUCKET}/${next}` });
    } catch (e) {
      await remove([next]).catch(() => {});
      throw e;
    }
    await forgetIfUnused(`${BUCKET}/${p.name}`);
    count++;
    saved += Number(p.bytes) - body.byteLength;
  }
  return { count, saved };
}

/** "27 MB", "640 kB". */
export function bytesLabel(n: number) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} kB`;
}
