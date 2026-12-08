"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { copyPageImage } from "@/lib/images";
import type { Found } from "@/lib/import-sources";
import { shopFromLink } from "@/lib/links";
import { OBF_CREDIT } from "@/lib/photo-sources";
import { CATEGORIES } from "@/lib/format";
import { RpcError, rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./state";

const MAX_AT_ONCE = 25;
/** "50 ml", "1.7 oz", "Travel size": a size, not a shade. */
const isSize = (label: string) => /\b\d+([.,]\d+)?\s?(ml|g|oz|fl\.? ?oz|l|kg)\b|\b(mini|travel|full) size\b/i.test(label);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const https = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v : null);

/** What the page sent, checked: the admin may have changed the name and category. */
function clean(raw: unknown): Found | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name, 200);
  const brand = str(r.brand, 120);
  const category = CATEGORIES.find((c) => c === r.category) ?? "other";
  if (!name || !brand) return null;
  const variants = Array.isArray(r.variants)
    ? r.variants
        .map((v) => ({ label: str((v as { label?: unknown }).label, 80), barcode: str((v as { barcode?: unknown }).barcode, 14) || null }))
        .filter((v) => v.label)
        .slice(0, 30)
    : [];
  return {
    key: str(r.key, 300),
    source: r.source === "obf" ? "obf" : r.source === "web" ? "web" : "site",
    brand,
    name,
    category,
    description: str(r.description, 400) || null,
    imageUrl: https(r.imageUrl),
    images: [],
    photoIsSnapshot: r.photoIsSnapshot === true,
    variants,
    barcode: str(r.barcode, 14) || null,
    url: https(r.url),
  };
}

const okBarcode = (b: string | null) => (b && /^\d{8,14}$/.test(b) ? b : null);

/**
 * Adds the picked products to the catalogue, public straight away (an admin adds them): name,
 * category, description, shades or sizes with barcodes, the page as a Where to buy link, and
 * the photo, cut out for the shelf like any catalogue photo (D92).
 */
export async function importProducts(_: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin();
  let picked: Found[] = [];
  try {
    picked = (JSON.parse(String(form.get("items") ?? "[]")) as unknown[]).map(clean).filter((f): f is Found => f !== null);
  } catch {
    return { error: "Couldn't read the picked products. Search again and pick them." };
  }
  if (picked.length === 0) return { error: "Pick at least one product to add." };
  if (picked.length > MAX_AT_ONCE) return { error: `Add at most ${MAX_AT_ONCE} at a time, so photos have time to be cut out.` };

  const supabase = await createClient();
  let added = 0;
  let noPhoto = 0;
  const skipped: string[] = [];
  for (const p of picked) {
    let id: string;
    try {
      id = await rpc<string>("admin_save_product", {
        p_id: null,
        p_brand_name: p.brand,
        p_name: p.name,
        p_category: p.category,
        p_description: p.description,
        p_image_url: null,
        p_default_variant: p.variants.length === 0,
      });
    } catch (e) {
      skipped.push(e instanceof RpcError && /already has a product/i.test(e.message) ? `${p.name} (already there)` : p.name);
      continue;
    }
    added++;

    // Shades and sizes; one that clashes (a repeated barcode) is left out, not the product.
    for (const v of p.variants) {
      const size = isSize(v.label);
      await rpc("admin_save_variant", {
        p_id: null,
        p_product_id: id,
        p_label: v.label,
        p_kind: size ? "size" : "shade",
        p_barcode: okBarcode(v.barcode),
      }).catch(() =>
        rpc("admin_save_variant", { p_id: null, p_product_id: id, p_label: v.label, p_kind: size ? "size" : "shade" }).catch(() => {}),
      );
    }
    const code = okBarcode(p.barcode);
    if (p.variants.length === 0 && code) {
      const { data: only } = await supabase.from("product_variants").select("id").eq("product_id", id).eq("is_default", true).maybeSingle();
      if (only) await rpc("admin_save_variant", { p_id: only.id, p_product_id: id, p_kind: "shade", p_barcode: code }).catch(() => {});
    }

    if (p.url && p.source !== "obf") {
      await rpc("admin_save_product_link", { p_id: null, p_product_id: id, p_url: p.url, p_shop: shopFromLink(p.url) }).catch(() => {});
    }

    if (p.imageUrl) {
      try {
        const path = await copyPageImage(p.imageUrl, p.name);
        await rpc("admin_set_product_image", { p_id: id, p_image_url: path, p_credit: p.source === "obf" ? OBF_CREDIT : null });
      } catch {
        noPhoto++;
      }
    } else {
      noPhoto++;
    }
  }

  revalidatePath("/products", "layout");
  revalidatePath("/import");
  if (added === 0) return { error: `Nothing added. ${skipped.length ? `Skipped: ${skipped.join(", ")}.` : ""}`.trim() };
  const parts = [
    added === 1 ? "Added 1 product." : `Added ${added} products.`,
    noPhoto ? `${noPhoto} without a photo: add one from its page.` : "",
    skipped.length ? `Skipped ${skipped.join(", ")}.` : "",
  ];
  return { saved: parts.filter(Boolean).join(" ") };
}
