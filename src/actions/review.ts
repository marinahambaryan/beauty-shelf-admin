"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Adjust, adjustFromForm, adjustKey, cleanAdjust } from "@/lib/adjust";
import {
  copyPageImage,
  discardStored,
  downloadOwnPhoto,
  fetchPageImage,
  original,
  prepare,
  storeOwnPhoto,
  uploadImage,
} from "@/lib/images";
import { isShopLink, shopFromLink } from "@/lib/links";
import { shopPagePhotos } from "@/lib/photo-sources";
import { type PhotoResult, searchPhotos, searchShops, type ShopResult } from "@/lib/web-search";
import { rpc, RpcError } from "@/lib/rpc";
import type { Product, Submission } from "@/lib/types";
import { attempt, field } from "./run";
import type { ActionState } from "./state";

const finish = (result: ActionState, done: string) => {
  if (result.error) return result;
  revalidatePath("/", "layout");
  redirect(`/?done=${done}`);
};

async function submission(id: string) {
  const s = await rpc<Submission | null>("admin_get_submission", { p_id: id });
  if (!s) throw new RpcError("This submission was withdrawn.");
  return s;
}

async function pending(id: string) {
  const s = await submission(id);
  if (s.status !== "pending") throw new RpcError("This submission has already been reviewed.");
  return s;
}

/**
 * Their own photo can become a catalogue photo unless they said no when sending it (D70):
 * photo_shared is true (yes) or null (they weren't asked: sent before the question existed).
 */
function usablePhoto(s: Submission) {
  if (!s.image_path) throw new RpcError("They didn’t send a photo.");
  if (s.photo_shared === false) throw new RpcError("They chose not to share their photo, so it’s only for reviewing.");
  return s.image_path;
}

// ---------------------------------------------------------------------------------------------
// Previews: the photo as it would stand on the shelf, before anything is stored.
// ---------------------------------------------------------------------------------------------

/**
 * Where a photo comes from: what they sent with a submission, a photo from the shop page they
 * added it from, or a photo on any page the admin pasted a link to.
 */
export type PhotoSource =
  | { kind: "theirs"; submissionId: string }
  | { kind: "page"; submissionId: string; index: number }
  | { kind: "link"; address: string };

/** Fetching pages and photos for anyone would make this an open proxy: admins only. */
async function requireAdmin() {
  if (!(await rpc<boolean>("is_admin").catch(() => false))) throw new RpcError("Only admins can do this.");
}

/** The photos on a shop or brand page, to pick one for the catalogue. */
export async function findPhotosOnPage(address: string): Promise<{ photos: string[]; error: string | null }> {
  try {
    await requireAdmin();
    const url = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
    if (!isShopLink(url)) return { photos: [], error: "That isn’t a full link. Paste the https:// address of the page." };
    const { photos, error } = await shopPagePhotos(url);
    return { photos: photos.map((p) => p.full), error };
  } catch (e) {
    return { photos: [], error: e instanceof RpcError ? e.message : "That page couldn't be read. Save the photo and upload it instead." };
  }
}

export type Preview = {
  src?: string;
  straightened?: number;
  /** How tall the product is in the photo, in pixels. */
  productHeight?: number;
  error?: string;
};
export type Original = { src?: string; width?: number; height?: number; error?: string };

async function load(source: PhotoSource) {
  if (source.kind === "link") {
    await requireAdmin();
    if (!/^https:\/\//.test(source.address)) throw new RpcError("Only https photos can be used.");
    return { ...(await fetchPageImage(source.address)), own: false };
  }
  const s = await submission(source.submissionId);
  if (s.status === "rejected") throw new RpcError("This submission was rejected.");
  if (source.kind === "theirs") {
    const photo = await downloadOwnPhoto(usablePhoto(s));
    return { body: photo as Blob, type: photo.type || "image/jpeg", own: true };
  }
  const address = s.page_image_urls?.[source.index];
  if (!address) throw new RpcError("That photo is no longer on this submission.");
  return { ...(await fetchPageImage(address)), own: false };
}

const sourceKey = (s: PhotoSource) =>
  s.kind === "theirs" ? `theirs:${s.submissionId}` : s.kind === "page" ? `page:${s.submissionId}:${s.index}` : `link:${s.address}`;

/** Recent results, so switching back and forth doesn't redo the work. Per server process. */
const cache = new Map<string, Preview | Original>();
async function cached<T extends Preview | Original>(key: string, make: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) return hit as T;
  try {
    const result = await make();
    cache.set(key, result);
    if (cache.size > 40) cache.delete(cache.keys().next().value as string);
    return result;
  } catch (e) {
    if (e instanceof RpcError) return { error: e.message } as T;
    console.error(e);
    return { error: "This photo couldn’t be prepared. Try another one." } as T;
  }
}

const asPreview = (p: { body: Buffer; straightened: number; productHeight: number }): Preview => ({
  src: `data:image/webp;base64,${p.body.toString("base64")}`,
  straightened: p.straightened,
  productHeight: p.productHeight,
});
const asOriginal = (o: { body: Buffer; width: number; height: number }): Original => ({
  src: `data:image/jpeg;base64,${o.body.toString("base64")}`,
  width: o.width,
  height: o.height,
});

export async function previewPhoto(source: PhotoSource, adjust: Adjust): Promise<Preview> {
  const a = cleanAdjust(adjust);
  return cached(`cut:${sourceKey(source)}:${adjustKey(a)}`, async () => {
    const { body, type, own } = await load(source);
    return asPreview(await prepare(body, type, { requireCutOut: own, adjust: a }));
  });
}

export async function originalPhoto(source: PhotoSource, turn: Adjust["turn"]): Promise<Original> {
  const t = cleanAdjust({ turn }).turn;
  return cached(`orig:${sourceKey(source)}:${t}`, async () => {
    const { body, type } = await load(source);
    return asOriginal(await original(body, type, t));
  });
}

/** An upload: `image` and `photo_adjust` in the form. Not cached; the file is new each time. */
export async function previewUpload(form: FormData): Promise<Preview> {
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo to upload." };
  try {
    return asPreview(await prepare(file, file.type, { adjust: adjustFromForm(form) }));
  } catch (e) {
    return { error: e instanceof RpcError ? e.message : "This photo couldn’t be prepared. Try another one." };
  }
}

export async function originalUpload(form: FormData): Promise<Original> {
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo to upload." };
  try {
    return asOriginal(await original(file, file.type, adjustFromForm(form).turn));
  } catch (e) {
    return { error: e instanceof RpcError ? e.message : "This photo couldn’t be read. Try another one." };
  }
}

export type WebFinds = { query: string; shops: ShopResult[]; photos: PhotoResult[]; error: string | null };

/** Searches already made, per query, so opening a review again doesn't spend credit. */
const searches = new Map<string, WebFinds>();

/** Shops selling it and photos of it, found on the web (Brave Search). */
export async function searchTheWeb(id: string, query?: string): Promise<WebFinds> {
  let q = "";
  try {
    await requireAdmin();
    const s = await submission(id);
    // Normally the words from the form as it is now; the submission as sent is the fallback.
    q = (query?.trim() || [s.brand_name, s.name, s.variant_label].filter(Boolean).join(" ")).slice(0, 200);
    const hit = searches.get(q);
    if (hit) return hit;
    // Both at once; if one fails, show what the other found.
    const [shops, photos] = await Promise.allSettled([searchShops(q), searchPhotos(q)]);
    const failed = [shops, photos].find((r): r is PromiseRejectedResult => r.status === "rejected");
    const result: WebFinds = {
      query: q,
      shops: shops.status === "fulfilled" ? shops.value : [],
      photos: photos.status === "fulfilled" ? photos.value : [],
      error: failed ? (failed.reason instanceof RpcError ? failed.reason.message : "Searching failed. Try again.") : null,
    };
    if (!failed) {
      searches.set(q, result);
      if (searches.size > 100) searches.delete(searches.keys().next().value as string);
    }
    return result;
  } catch (e) {
    return { query: q, shops: [], photos: [], error: e instanceof RpcError ? e.message : "Searching failed. Try again." };
  }
}

// ---------------------------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------------------------

/**
 * The catalogue image: their own photo (unless they said no), a photo from their shop page or
 * any page linked here, an upload, or none. Every one is cut out, with the same turn and crop
 * as the preview.
 */
async function chosenImage(s: Submission, form: FormData, name: string) {
  const choice = field(form, "photo");
  const adjust = adjustFromForm(form);
  if (choice === "theirs") return storeOwnPhoto(usablePhoto(s), name, adjust);
  if (choice === "upload") {
    const path = await uploadImage(form, name, adjust);
    if (!path) throw new RpcError("Choose a photo to upload, or pick another option.");
    return path;
  }
  if (choice === "link") {
    const address = field(form, "link_photo");
    if (!/^https:\/\//.test(address)) throw new RpcError("Find the photos on a page and pick one, or choose another option.");
    return copyPageImage(address, name, adjust);
  }
  if (choice.startsWith("page:")) {
    const address = s.page_image_urls?.[Number(choice.slice(5))];
    if (!address) throw new RpcError("That photo is no longer on this submission.");
    return copyPageImage(address, name, adjust);
  }
  return null;
}

/** Shop links added while reviewing: pairs of link_url / link_shop fields, in order. */
function shopLinks(form: FormData) {
  const urls = form.getAll("link_url").map(String);
  const shops = form.getAll("link_shop").map(String);
  return urls
    .map((url, i) => ({ url: url.trim(), shop: (shops[i] ?? "").trim() }))
    .filter((l) => l.url)
    .map((l) => {
      if (!isShopLink(l.url)) throw new RpcError(`“${l.url}” isn’t a web link. Use the shop’s full address.`);
      return { url: l.url, shop: (l.shop || shopFromLink(l.url)).slice(0, 80) };
    });
}

/** Shade or size, as chosen; otherwise "50 ml", "1.7 oz", "30 g" are sizes and the rest shades. */
function kindOf(form: FormData, name: string, label: string) {
  const chosen = field(form, name);
  if (chosen === "shade" || chosen === "size") return chosen;
  return /\d\s*(ml|l|g|kg|oz|fl\.? ?oz)\b/i.test(label) ? "size" : "shade";
}

/**
 * A new shade or size on the catalogue product, for theirs. If the product's only version has
 * no name, it's named first: a product can't offer an unnamed choice next to named ones (D2).
 */
async function addVariant(form: FormData) {
  const productId = field(form, "product_id");
  const label = field(form, "new_variant");
  const existing = field(form, "existing_variant");
  if (existing) {
    const existingLabel = field(form, "existing_variant_label");
    if (!existingLabel) throw new RpcError("Name the shade or size already in the catalogue, so people can tell them apart.");
    // Saving a variant sets its barcode too, so keep the one it has.
    const product = await rpc<Product | null>("admin_get_product", { p_id: productId });
    await rpc("admin_save_variant", {
      p_id: existing,
      p_product_id: productId,
      p_label: existingLabel,
      p_kind: kindOf(form, "existing_variant_kind", existingLabel),
      p_barcode: product?.variants.find((v) => v.id === existing)?.barcode ?? null,
    });
  }
  return rpc<string>("admin_save_variant", {
    p_id: null,
    p_product_id: productId,
    p_label: label,
    p_kind: kindOf(form, "new_variant_kind", label),
  });
}

/** Their shelf keeps showing their own photo as a Polaroid, not the catalogue photo (D63). */
async function keepPolaroid(id: string, form: FormData) {
  if (form.get("keep_polaroid") === "on") await rpc("admin_keep_their_polaroid", { p_submission_id: id });
}

async function saveLinks(productId: string, links: { url: string; shop: string }[]) {
  for (const link of links) {
    await rpc("admin_save_product_link", { p_id: null, p_product_id: productId, p_url: link.url, p_shop: link.shop });
  }
}

/** Runs a change that needs a photo stored first; if the change fails, the photo goes. */
async function withImage<T>(image: string | null, change: () => Promise<T>) {
  try {
    return await change();
  } catch (e) {
    await discardStored(image).catch(() => {});
    throw e;
  }
}

export async function approveSubmission(id: string, _: ActionState, form: FormData) {
  const result = await attempt("Added to catalogue", async () => {
    const s = await pending(id);
    const name = field(form, "name");
    // Check the links before anything is stored, so a typo doesn't leave a half-done approval.
    const links = shopLinks(form);
    const variant = field(form, "variant");
    const image = await chosenImage(s, form, name);
    const productId = await withImage(image, () =>
      rpc<string>("admin_approve_submission", {
        p_id: id,
        p_brand_name: field(form, "brand"),
        p_name: name,
        p_category: field(form, "category"),
        p_description: null,
        p_variant_label: variant || null,
        p_variant_kind: kindOf(form, "variant_kind", variant),
        p_image_url: image,
      }),
    );
    await saveLinks(productId, links);
    await keepPolaroid(id, form);
  });
  return finish(result, "approved");
}

/**
 * It's already in the catalogue: their entry becomes that product (its shade or size), and the
 * product can take their photo or an upload, if it has none or one is better. Links are added.
 */
export async function linkSubmission(id: string, _: ActionState, form: FormData) {
  const chosen = field(form, "variant");
  if (!chosen) return { error: "Choose a shade or size." };
  if (chosen === "new" && !field(form, "new_variant")) return { error: "Name the new shade or size." };
  const result = await attempt("Linked", async () => {
    const s = await pending(id);
    const links = shopLinks(form);
    const name = field(form, "product_name") || s.name;
    const image = field(form, "photo") === "keep" ? null : await chosenImage(s, form, name);
    const productId = await withImage(image, async () => {
      const variantId = chosen === "new" ? await addVariant(form) : chosen;
      const product = await rpc<string>("admin_link_submission", { p_id: id, p_variant_id: variantId }).catch(async (e) => {
        if (chosen === "new") await rpc("admin_delete_variant", { p_id: variantId }).catch(() => {});
        throw e;
      });
      if (image) await rpc("admin_set_product_image", { p_id: product, p_image_url: image, p_credit: null });
      return product;
    });
    await saveLinks(productId, links);
    await keepPolaroid(id, form);
  });
  return finish(result, "linked");
}

export async function rejectSubmission(id: string, _: ActionState, form: FormData) {
  const result = await attempt("Rejected", () =>
    rpc("admin_reject_submission", { p_id: id, p_note: field(form, "reason") || null }),
  );
  return finish(result, "rejected");
}

/** On a product's page: use a photo someone sent of it, after it went into the catalogue. */
export async function useSentPhoto(productId: string, productName: string, _: ActionState, form: FormData): Promise<ActionState> {
  const result = await attempt("Photo changed", async () => {
    const s = await submission(field(form, "submission"));
    if (s.product_id !== productId) throw new RpcError("That photo is of another product.");
    const image = await storeOwnPhoto(usablePhoto(s), productName, adjustFromForm(form));
    await withImage(image, () => rpc("admin_set_product_image", { p_id: productId, p_image_url: image, p_credit: null }));
  });
  revalidatePath(`/products/${productId}`);
  revalidatePath("/products");
  return result;
}
