"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { copyPageImage, discardStored, downloadOwnPhoto, fetchPageImage, prepare, storeOwnPhoto, uploadImage } from "@/lib/images";
import { isShopLink, shopFromLink } from "@/lib/links";
import { rpc, RpcError } from "@/lib/rpc";
import type { Submission } from "@/lib/types";
import { attempt, field } from "./run";
import type { ActionState } from "./state";

const finish = (result: ActionState, done: string) => {
  if (result.error) return result;
  revalidatePath("/", "layout");
  redirect(`/?done=${done}`);
};

async function pending(id: string) {
  const s = await rpc<Submission | null>("admin_get_submission", { p_id: id });
  if (!s) throw new RpcError("This submission was withdrawn.");
  if (s.status !== "pending") throw new RpcError("This submission has already been reviewed.");
  return s;
}

/** Their photo can become the catalogue photo only if they said yes when sending it (D70). */
function sharedPhoto(s: Submission) {
  if (!s.image_path) throw new RpcError("They didn’t send a photo.");
  if (!s.photo_shared) throw new RpcError("They didn’t agree to share their photo, so it’s only for reviewing.");
  return s.image_path;
}

// ---------------------------------------------------------------------------------------------
// Previews: the photo as it would stand on the shelf, before anything is stored.
// ---------------------------------------------------------------------------------------------

export type Preview = { src?: string; straightened?: number; error?: string };

/** Recent cut-outs, so switching between choices doesn't redo the work. Per server process. */
const cache = new Map<string, Preview>();
async function cached(key: string, make: () => Promise<{ body: Buffer; straightened: number }>): Promise<Preview> {
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const { body, straightened } = await make();
    const preview = { src: `data:image/webp;base64,${body.toString("base64")}`, straightened };
    cache.set(key, preview);
    if (cache.size > 30) cache.delete(cache.keys().next().value as string);
    return preview;
  } catch (e) {
    if (e instanceof RpcError) return { error: e.message };
    console.error(e);
    return { error: "This photo couldn’t be prepared. Try another one." };
  }
}

export async function previewTheirPhoto(id: string): Promise<Preview> {
  return cached(`theirs:${id}`, async () => {
    const path = sharedPhoto(await pending(id));
    const photo = await downloadOwnPhoto(path);
    return prepare(photo, photo.type || "image/jpeg", { requireCutOut: true });
  });
}

export async function previewPagePhoto(id: string, index: number): Promise<Preview> {
  return cached(`page:${id}:${index}`, async () => {
    const address = (await pending(id)).page_image_urls?.[index];
    if (!address) throw new RpcError("That photo is no longer on this submission.");
    const { body, type } = await fetchPageImage(address);
    return prepare(body, type);
  });
}

export async function previewUpload(form: FormData): Promise<Preview> {
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo to upload." };
  try {
    const { body, straightened } = await prepare(file, file.type);
    return { src: `data:image/webp;base64,${body.toString("base64")}`, straightened };
  } catch (e) {
    return { error: e instanceof RpcError ? e.message : "This photo couldn’t be prepared. Try another one." };
  }
}

// ---------------------------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------------------------

/**
 * The catalogue image: their own photo (if they agreed), a photo from the shop page (only with
 * the brand's permission), an upload, or none, so it shows as a drawing. Every one is cut out.
 */
async function chosenImage(s: Submission, form: FormData, name: string) {
  const choice = field(form, "photo");
  if (choice === "theirs") return storeOwnPhoto(sharedPhoto(s), name);
  if (choice === "upload") {
    const path = await uploadImage(form, name);
    if (!path) throw new RpcError("Choose a photo to upload, or pick another option.");
    return path;
  }
  if (choice.startsWith("page:")) {
    if (form.get("permission") !== "on") {
      throw new RpcError("Tick that the brand or shop allows us to use this photo, or upload one instead.");
    }
    const address = s.page_image_urls?.[Number(choice.slice(5))];
    if (!address) throw new RpcError("That photo is no longer on this submission.");
    return copyPageImage(address, name);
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

export async function approveSubmission(id: string, _: ActionState, form: FormData) {
  const result = await attempt("Added to catalogue", async () => {
    const s = await pending(id);
    const name = field(form, "name");
    // Check the links before anything is stored, so a typo doesn't leave a half-done approval.
    const links = shopLinks(form);
    const variant = field(form, "variant");
    const image = await chosenImage(s, form, name);
    const productId = await rpc<string>("admin_approve_submission", {
      p_id: id,
      p_brand_name: field(form, "brand"),
      p_name: name,
      p_category: field(form, "category"),
      p_description: null,
      p_variant_label: variant || null,
      // "50 ml", "1.7 oz", "30 g" are sizes; anything else is a shade.
      p_variant_kind: /\d\s*(ml|l|g|kg|oz|fl\.? ?oz)\b/i.test(variant) ? "size" : "shade",
      p_image_url: image,
    }).catch(async (e) => {
      // Say, the name is taken: don't leave the photo we just stored behind.
      await discardStored(image).catch(() => {});
      throw e;
    });
    for (const link of links) {
      await rpc("admin_save_product_link", { p_id: null, p_product_id: productId, p_url: link.url, p_shop: link.shop });
    }
  });
  return finish(result, "approved");
}

export async function linkSubmission(id: string, _: ActionState, form: FormData) {
  const variantId = field(form, "variant");
  if (!variantId) return { error: "Choose a shade or size." };
  const result = await attempt("Linked", () =>
    rpc("admin_link_submission", { p_id: id, p_variant_id: variantId }),
  );
  return finish(result, "linked");
}

export async function rejectSubmission(id: string, _: ActionState, form: FormData) {
  const result = await attempt("Rejected", () =>
    rpc("admin_reject_submission", { p_id: id, p_note: field(form, "reason") || null }),
  );
  return finish(result, "rejected");
}
