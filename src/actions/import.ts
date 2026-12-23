"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { CATEGORIES } from "@/lib/format";
import { copyPageImage, storeCutOut } from "@/lib/images";
import { type Edits, type Item, PREVIEWS, saveSearch, type StoredCheck } from "@/lib/import-store";
import { shopFromLink } from "@/lib/links";
import { OBF_CREDIT } from "@/lib/photo-sources";
import { checkFound, forgetChecks } from "@/lib/product-check";
import { RpcError, rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import { setProductImage } from "@/lib/photo-target";
import { attempt } from "./run";
import type { ActionState } from "./state";

const MAX_AT_ONCE = 60;
const ID = /^[0-9a-f-]{36}$/i;
/** "50 ml", "1.7 oz", "Travel size": a size, not a shade. */
const isSize = (label: string) => /\b\d+([.,]\d+)?\s?(ml|g|oz|fl\.? ?oz|l|kg)\b|\b(mini|travel|full) size\b/i.test(label);
const okBarcode = (b: string | null | undefined) => (b && /^\d{8,14}$/.test(b) ? b : null);
const https = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v : null);

/** A brand search (D92), saved as a batch (D94); opens it. */
export async function searchBrand(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const brand = String(form.get("brand") ?? "").trim().slice(0, 120);
  const words = String(form.get("words") ?? "").trim().slice(0, 120);
  const site = String(form.get("site") ?? "").trim().slice(0, 200) || null;
  if (!brand) return { error: "Type a brand." };
  let batchId: string;
  try {
    ({ batchId } = await saveSearch(brand, words, site));
  } catch (e) {
    return { error: e instanceof RpcError ? e.message : "Searching failed. Try again." };
  }
  revalidatePath("/import");
  redirect(`/import?batch=${batchId}`);
}

/** The same search again: new products are added and marked new; decisions are kept. */
export async function searchAgain(batchId: string, _: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const supabase = await createClient();
  const { data: b } = await supabase.from("import_batches").select("brand, words, site").eq("id", batchId).maybeSingle();
  if (!b) return { error: "This search no longer exists." };
  const site = String(form.get("site") ?? "").trim() || (b.site as string | null);
  try {
    const { added } = await saveSearch(b.brand as string, b.words as string, site);
    revalidatePath("/import");
    return { saved: added ? `${added === 1 ? "1 new product" : `${added} new products`} since last time.` : "Nothing new since last time." };
  } catch (e) {
    return { error: e instanceof RpcError ? e.message : "Searching failed. Try again." };
  }
}

async function item(id: string) {
  if (!ID.test(id)) throw new RpcError("Unknown product.");
  const supabase = await createClient();
  const { data } = await supabase
    .from("import_items")
    .select("id, batch_id, key, found, check, edits, status, product_id, is_new")
    .eq("id", id)
    .maybeSingle();
  if (!data) throw new RpcError("This product is no longer in the search.");
  return data as Item & { batch_id: string };
}

/**
 * The reviewer's look at one saved product (D93): its photos tried and cut out, its name and
 * category, a model's look when there's a key. The cut-out is kept for Add; `photo` checks only
 * the photo the admin picked (null: none).
 */
export async function checkItem(
  id: string,
  photo?: string | null,
): Promise<{ id: string; check: StoredCheck; previewUrl: string | null } | { id: string; error: string }> {
  await requireAdmin();
  try {
    const it = await item(id);
    const f = {
      ...it.found,
      name: it.edits?.name ?? it.found.name,
      category: it.edits?.category ?? it.found.category,
    };
    const c = await checkFound(f, photo === undefined ? undefined : photo && https(photo));
    const supabase = await createClient();
    let previewPath: string | null = null;
    let previewUrl: string | null = null;
    if (c.preview) {
      previewPath = `${it.batch_id}/${it.id}-${Date.now().toString(36)}.webp`;
      const body = Buffer.from(c.preview.slice(c.preview.indexOf(",") + 1), "base64");
      const { error } = await supabase.storage.from(PREVIEWS).upload(previewPath, body, { contentType: "image/webp", upsert: true });
      if (error) previewPath = null;
      else {
        const old = it.check?.previewPath;
        if (old && old !== previewPath) await supabase.storage.from(PREVIEWS).remove([old]);
        previewUrl = (await supabase.storage.from(PREVIEWS).createSignedUrl(previewPath, 3600)).data?.signedUrl ?? null;
      }
    }
    const { preview: _drop, ...rest } = c;
    const check: StoredCheck = { ...rest, previewPath };
    const edits = { ...(it.edits ?? {}) };
    if (photo !== undefined) {
      edits.photo = photo;
      delete edits.verdict;
    }
    await supabase.from("import_items").update({ check, edits, updated_at: new Date().toISOString() }).eq("id", id);
    return { id, check, previewUrl };
  } catch (e) {
    console.error(e);
    return { id, error: e instanceof RpcError ? e.message : "Checking failed. Try again." };
  }
}

/** The admin's changes to saved products: name, category, approve or needs a look. */
export async function saveEdits(changes: { id: string; edits: Edits }[]): Promise<ActionState> {
  await requireAdmin();
  const supabase = await createClient();
  for (const { id, edits } of changes.slice(0, 200)) {
    if (!ID.test(id)) continue;
    const clean: Edits = {};
    if (typeof edits.name === "string" && edits.name.trim()) clean.name = edits.name.trim().slice(0, 200);
    const cat = CATEGORIES.find((c) => c === edits.category);
    if (cat) clean.category = cat;
    if (edits.verdict === "approved" || edits.verdict === "review") clean.verdict = edits.verdict;
    if ("photo" in edits) clean.photo = edits.photo === null ? null : https(edits.photo);
    await supabase.from("import_items").update({ edits: clean, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "open");
  }
  return { saved: "Saved" };
}

/** Products a search left out (D98), brought in to decide on like the others. */
export async function includeLeft(ids: string[]): Promise<ActionState> {
  await requireAdmin();
  const supabase = await createClient();
  const good = ids.filter((i) => ID.test(i)).slice(0, 500);
  await supabase.from("import_items").update({ status: "open", check: null, updated_at: new Date().toISOString() }).in("id", good).eq("status", "left");
  revalidatePath("/import");
  return { saved: good.length === 1 ? "Brought in." : `Brought in ${good.length}.` };
}

/** Skipped products don't come back on Search again; they can be brought back. */
export async function setSkipped(ids: string[], skipped: boolean): Promise<ActionState> {
  await requireAdmin();
  const supabase = await createClient();
  const good = ids.filter((i) => ID.test(i)).slice(0, 500);
  await supabase
    .from("import_items")
    .update({ status: skipped ? "skipped" : "open", updated_at: new Date().toISOString() })
    .in("id", good)
    .eq("status", skipped ? "open" : "skipped");
  revalidatePath("/import");
  return { saved: skipped ? `Skipped ${good.length}.` : `Brought back ${good.length}.` };
}

/**
 * Adds saved products to the catalogue (D92, D93, D94): approved ones public, the rest private
 * in To publish → To decide with why. The cut-out made while checking is stored as the photo.
 */
export async function addItems(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  const ids = String(form.get("ids") ?? "")
    .split(",")
    .filter((i) => ID.test(i));
  if (ids.length === 0) return { error: "Nothing to add." };
  if (ids.length > MAX_AT_ONCE) return { error: `Add at most ${MAX_AT_ONCE} at a time.` };
  const supabase = await createClient();
  const { data: rows } = await supabase
    .from("import_items")
    .select("id, batch_id, key, found, check, edits, status, product_id, is_new")
    .in("id", ids)
    .eq("status", "open");
  let added = 0;
  let held = 0;
  let noPhoto = 0;
  const skipped: string[] = [];
  for (const it of (rows ?? []) as Item[]) {
    const f = it.found;
    const name = (it.edits.name ?? it.check?.name ?? f.name).trim();
    const category = it.edits.category ?? it.check?.category ?? f.category;
    const verdict = it.edits.verdict ?? it.check?.verdict ?? "review";
    const photo = "photo" in it.edits ? (it.edits.photo ?? null) : (it.check?.imageUrl ?? (f.photoIsSnapshot ? null : f.imageUrl));
    let id: string;
    try {
      id = await rpc<string>("admin_save_product", {
        p_id: null,
        p_brand_name: f.brand,
        p_name: name,
        p_category: category,
        p_description: f.description,
        p_image_url: null,
        p_default_variant: f.variants.length === 0,
      });
    } catch (e) {
      skipped.push(e instanceof RpcError && /already has a product/i.test(e.message) ? `${name} (already there)` : name);
      continue;
    }
    for (const v of f.variants) {
      const kind = isSize(v.label) ? "size" : "shade";
      await rpc("admin_save_variant", { p_id: null, p_product_id: id, p_label: v.label, p_kind: kind, p_barcode: okBarcode(v.barcode) }).catch(() =>
        rpc("admin_save_variant", { p_id: null, p_product_id: id, p_label: v.label, p_kind: kind }).catch(() => {}),
      );
    }
    const code = okBarcode(f.barcode);
    if (f.variants.length === 0 && code) {
      const { data: only } = await supabase.from("product_variants").select("id").eq("product_id", id).eq("is_default", true).maybeSingle();
      if (only) await rpc("admin_save_variant", { p_id: only.id, p_product_id: id, p_kind: "shade", p_barcode: code }).catch(() => {});
    }
    // The brand's page or a shop's page: a Where to buy link either way.
    if (f.url && f.source !== "obf") {
      await rpc("admin_save_product_link", { p_id: null, p_product_id: id, p_url: f.url, p_shop: shopFromLink(f.url) }).catch(() => {});
    }

    let path: string | null = null;
    try {
      if (photo && it.check?.previewPath && it.check.imageUrl === photo) {
        const { data: cut } = await supabase.storage.from(PREVIEWS).download(it.check.previewPath);
        if (cut) path = await storeCutOut(cut, name);
      }
      if (!path && photo) path = await copyPageImage(photo, name);
      if (path) await setProductImage(id, path, f.source === "obf" ? OBF_CREDIT : null);
    } catch {
      path = null;
    }
    if (!path) noPhoto++;

    const hold = verdict !== "approved";
    if (hold) {
      const why = it.check?.reasons?.join(" ") || "Added from the web without a check.";
      await rpc("admin_hold_for_review", { p_id: id, p_note: why }).catch(() => {});
      held++;
    } else {
      added++;
    }
    await supabase.from("import_items").update({ status: hold ? "held" : "added", product_id: id, updated_at: new Date().toISOString() }).eq("id", it.id);
  }

  revalidatePath("/import");
  revalidatePath("/publish");
  revalidatePath("/products", "layout");
  if (added + held === 0) return { error: `Nothing added.${skipped.length ? ` Skipped: ${skipped.join(", ")}.` : ""}` };
  return {
    saved: [
      added ? `${added} public.` : "",
      held ? `${held} wait in To publish.` : "",
      noPhoto ? `${noPhoto} without a photo.` : "",
      skipped.length ? `Skipped ${skipped.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/** Forgets the saved checks of the products still open, so they are all checked again. */
export async function recheckBatch(batchId: string): Promise<ActionState> {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("import_items").update({ check: null }).eq("batch_id", batchId).eq("status", "open");
  forgetChecks();
  revalidatePath("/import");
  return { saved: "Checking again." };
}

/** Removes a saved search (its products in the catalogue stay). */
export async function forgetBatch(batchId: string): Promise<ActionState> {
  const result = await attempt("Search removed", async () => {
    await requireAdmin();
    const supabase = await createClient();
    const { data: files } = await supabase.storage.from(PREVIEWS).list(batchId, { limit: 1000 });
    if (files?.length) await supabase.storage.from(PREVIEWS).remove(files.map((f) => `${batchId}/${f.name}`));
    await supabase.from("import_batches").delete().eq("id", batchId);
  });
  revalidatePath("/import");
  if (result.error) return result;
  redirect("/import");
}
