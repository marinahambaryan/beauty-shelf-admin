"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { uploadImage } from "@/lib/images";
import { clearProductImage as clearImage } from "@/lib/photo-target";
import { rpc } from "@/lib/rpc";
import { attempt, field } from "./run";
import type { ActionState } from "./state";

export async function saveProduct(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  let savedId = id;
  const result = await attempt(id ? "Saved" : "Product added", async () => {
    const name = field(form, "name");
    savedId = await rpc<string>("admin_save_product", {
      p_id: id,
      p_brand_name: field(form, "brand"),
      p_name: name,
      p_category: field(form, "category"),
      p_description: field(form, "description") || null,
      p_image_url: await uploadImage(form, name),
    });
  });
  if (result.error) return result;
  revalidatePath("/products", "layout");
  if (!id) redirect(`/products/${savedId}`);
  return result;
}

/** Other names search also finds it by, one per line (D103). */
export async function saveOtherNames(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const names = field(form, "other_names").split("\n").map((n) => n.trim()).filter(Boolean);
  const result = await attempt("Saved", () => rpc("admin_set_product_other_names", { p_id: id, p_names: names }));
  revalidatePath(`/products/${id}`);
  return result;
}

export async function setProductStatus(id: string, status: "active" | "archived"): Promise<ActionState> {
  const result = await attempt(status === "archived" ? "Archived" : "Restored", () =>
    rpc("admin_set_product_status", { p_id: id, p_status: status }),
  );
  revalidatePath("/products", "layout");
  return result;
}

export async function clearProductImage(id: string): Promise<ActionState> {
  const result = await attempt("Image removed", () => clearImage(id));
  revalidatePath(`/products/${id}`);
  return result;
}

export async function saveVariant(
  productId: string,
  variantId: string | null,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const shade = field(form, "shade");
  const size = field(form, "size");
  if (!variantId && !shade && !size) return { error: "Add a shade, a size or both." };
  const result = await attempt("Saved", () =>
    rpc("admin_save_variant", {
      p_id: variantId,
      p_product_id: productId,
      p_label: null,
      p_shade_name: shade || null,
      p_size_label: size || null,
      p_barcode: field(form, "barcode") || null,
    }),
  );
  revalidatePath(`/products/${productId}`);
  return result;
}

export async function deleteVariant(productId: string, variantId: string): Promise<ActionState> {
  const result = await attempt("Deleted", () => rpc("admin_delete_variant", { p_id: variantId }));
  revalidatePath(`/products/${productId}`);
  return result;
}

export async function saveBrand(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const result = await attempt(id ? "Saved" : "Brand added", () =>
    rpc("admin_save_brand", { p_id: id, p_name: field(form, "name") }),
  );
  revalidatePath("/brands", "layout");
  return result;
}

export async function deleteBrand(id: string): Promise<ActionState> {
  const result = await attempt("Deleted", () => rpc("admin_delete_brand", { p_id: id }));
  revalidatePath("/brands");
  return result;
}
