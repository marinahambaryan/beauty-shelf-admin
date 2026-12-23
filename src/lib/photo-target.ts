import "server-only";
import { forgetIfUnused } from "@/lib/catalog-photos";
import { RpcError, rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";

/** The product's photo now, so it can be deleted once replaced (D107). */
async function productPhoto(productId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("products").select("image_url").eq("id", productId).maybeSingle();
  return (data?.image_url as string | null | undefined) ?? null;
}

/** Sets a product's photo; the file it replaces is deleted if nothing else uses it (D107). */
export async function setProductImage(productId: string, path: string, credit: string | null) {
  const before = await productPhoto(productId);
  await rpc("admin_set_product_image", { p_id: productId, p_image_url: path, p_credit: credit });
  if (before !== path) await forgetIfUnused(before);
}

/** Removes a product's photo, and its file if nothing else uses it (D107). */
export async function clearProductImage(productId: string) {
  const before = await productPhoto(productId);
  await rpc("admin_clear_product_image", { p_id: productId });
  await forgetIfUnused(before);
}

/** Sets or (null) removes a shade's own photo; the file it replaces goes if unused (D107). */
export async function setVariantImage(variantId: string, path: string | null) {
  const supabase = await createClient();
  const { data } = await supabase.from("product_variants").select("image_url").eq("id", variantId).maybeSingle();
  const before = (data?.image_url as string | null | undefined) ?? null;
  await rpc("admin_set_variant_image", { p_variant_id: variantId, p_image_url: path });
  if (before !== path) await forgetIfUnused(before);
}

/**
 * Where a chosen photo goes (D91): the product (it stands for every shade without its own), or
 * one shade or size. The form's `for` field holds a shade's id, or nothing for the product.
 */
export async function setPhoto(productId: string, form: FormData, path: string, credit: string | null) {
  const forVariant = String(form.get("for") ?? "").trim();
  if (!forVariant) {
    await setProductImage(productId, path, credit);
    return;
  }
  const supabase = await createClient();
  const { data } = await supabase
    .from("product_variants")
    .select("id")
    .eq("id", forVariant)
    .eq("product_id", productId)
    .maybeSingle();
  if (!data) throw new RpcError("That shade isn’t part of this product.");
  await setVariantImage(forVariant, path);
}
