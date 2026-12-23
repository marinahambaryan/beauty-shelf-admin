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

/** A Supabase client as the signed-in admin. Passed in where the request's cookies can't be read (after()). */
type Db = Awaited<ReturnType<typeof createClient>>;

async function call<T>(db: Db | undefined, fn: string, args: Record<string, unknown>) {
  if (!db) return rpc<T>(fn, args);
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new RpcError(error.hint || "That didn't work. Try again.", error.code, error.message);
  return data as T;
}

export const catalogPhotos = (names?: string[], db?: Db) =>
  call<CatalogPhoto[]>(db, "admin_catalog_photos", { p_names: names ?? null });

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
async function remove(names: string[], db?: Db) {
  const supabase = db ?? (await createClient());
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
export async function forgetIfUnused(path: string | null | undefined, db?: Db) {
  if (!path?.startsWith(`${BUCKET}/`)) return;
  const name = path.slice(BUCKET.length + 1);
  try {
    const [row] = await catalogPhotos([name], db);
    if (row && !used(row)) await remove([name], db);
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
  // One line in Activity for the whole clean-up (D108); a failure to log doesn't undo it.
  await rpc("admin_log_unused_photos_deleted", { p_count: deleted.length, p_bytes: totalBytes(deleted) }).catch(console.error);
  return { count: deleted.length, bytes: totalBytes(deleted) };
}

/**
 * Makes big photos smaller: each becomes a WebP of at most 900 px (kept transparent where it
 * was), every product and shade that showed it shows the copy, and the old file goes. A copy
 * that wouldn't be smaller is left alone. At most `limit` at a time.
 */
export async function shrinkLarge(limit = 20, db?: Db) {
  const supabase = db ?? (await createClient());
  let count = 0;
  let saved = 0;
  for (const p of largeOf(await catalogPhotos(undefined, supabase)).slice(0, limit)) {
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
      await call(supabase, "admin_replace_catalog_photo", {
        p_old: `${BUCKET}/${p.name}`,
        p_new: `${BUCKET}/${next}`,
        p_old_bytes: Number(p.bytes),
        p_new_bytes: body.byteLength,
      });
    } catch (e) {
      await remove([next], supabase).catch(() => {});
      throw e;
    }
    await forgetIfUnused(`${BUCKET}/${p.name}`, supabase);
    count++;
    saved += Number(p.bytes) - body.byteLength;
  }
  return { count, saved };
}

/** Automatic shrinking runs at most this often, per admin server. */
const AUTO_EVERY_MS = 10 * 60_000;
let lastAuto = 0;
let autoRunning = false;

/**
 * Makes big photos smaller without anyone pressing the button (D107): called after an admin
 * page has been sent, at most every 10 minutes. The cut-outs people's adds bring in arrive as
 * PNGs (catalogue-photo can't write WebP), so this keeps the app's downloads small. Quiet on
 * failure: the Products page still shows the notice and its button.
 */
export async function autoShrink(db: Db, now = Date.now()) {
  if (autoRunning || now - lastAuto < AUTO_EVERY_MS) return;
  autoRunning = true;
  lastAuto = now;
  try {
    const { count, saved } = await shrinkLarge(5, db);
    if (count) console.info(`Catalogue photos: made ${count} smaller, ${bytesLabel(saved)} less`);
  } catch (e) {
    console.error(e);
  } finally {
    autoRunning = false;
  }
}

/** "27 MB", "640 kB". */
export function bytesLabel(n: number) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} kB`;
}
