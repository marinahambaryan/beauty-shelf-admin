import "server-only";
import { RpcError, rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";

/**
 * Where a chosen photo goes (D91): the product (it stands for every shade without its own), or
 * one shade or size. The form's `for` field holds a shade's id, or nothing for the product.
 */
export async function setPhoto(productId: string, form: FormData, path: string, credit: string | null) {
  const forVariant = String(form.get("for") ?? "").trim();
  if (!forVariant) {
    await rpc("admin_set_product_image", { p_id: productId, p_image_url: path, p_credit: credit });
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
  await rpc("admin_set_variant_image", { p_variant_id: forVariant, p_image_url: path });
}
