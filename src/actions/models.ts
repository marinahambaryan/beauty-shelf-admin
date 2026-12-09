"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { catalogImageUrl } from "@/lib/format";
import { buildModel, photoFrom } from "@/lib/model-3d";
import { RpcError, rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { Product, ProductModel } from "@/lib/types";
import { attempt } from "./run";
import type { ActionState } from "./state";

const Settings = z.object({
  shape: z.enum(["tube", "round", "flat"]),
  widthMm: z.number().min(10).max(300),
  thickness: z.number().min(0.3).max(2),
});

const BUCKET = "product-models";

/**
 * Makes a 3D model of a product from its photo (D99) and keeps it as a new version. It isn't
 * shown in the app until it's put in use.
 */
export async function makeModel(productId: string, input: unknown): Promise<{ error?: string; model?: ProductModel }> {
  const parsed = Settings.safeParse(input);
  if (!parsed.success) return { error: "Check the size and thickness, then try again." };
  const settings = parsed.data;
  try {
    const product = await rpc<Product | null>("admin_get_product", { p_id: productId });
    const src = catalogImageUrl(product?.image_url);
    if (!product || !src) return { error: "Add a front photo to the product first." };

    const photo = await photoFrom(src).catch(() => null);
    if (!photo) return { error: "The photo’s outline couldn’t be read. It needs a cut-out photo on a clear background." };
    const built = await buildModel(photo, settings).catch((e) => {
      console.error(e);
      return null;
    });
    if (!built) return { error: "A closed shape couldn’t be made from this outline. Try another shape." };

    const path = `${productId}/${crypto.randomUUID().slice(0, 8)}.glb`;
    const supabase = await createClient();
    const { error } = await supabase.storage.from(BUCKET).upload(path, built.glb, { contentType: "model/gltf-binary" });
    if (error) return { error: "The model didn’t upload. Try again." };

    const model = await rpc<ProductModel>("admin_add_product_model", {
      p_product_id: productId,
      p_shape: settings.shape,
      p_path: `${BUCKET}/${path}`,
      p_width_mm: Math.round(settings.widthMm * 10) / 10,
      p_height_mm: Math.round(built.plan.heightMm * 10) / 10,
      p_thickness: settings.thickness,
      p_volume_ml: Math.round(built.volumeMl * 10) / 10,
      p_holds: built.plan.holdsMl !== null,
      p_bytes: built.glb.byteLength,
      p_triangles: built.triangles,
    }).catch(async (e) => {
      await supabase.storage.from(BUCKET).remove([path]);
      throw e;
    });
    revalidatePath(`/products/${productId}/model`);
    return { model };
  } catch (e) {
    if (e instanceof RpcError) return { error: e.message };
    console.error(e);
    return { error: "Can't reach the database right now. Try again." };
  }
}

/** Shows a version in the app, or none. */
export async function putModelInUse(productId: string, modelId: string | null): Promise<ActionState> {
  const result = await attempt(modelId ? "In use. People can turn it around on its page in the app." : "The app shows the photo only.", () =>
    rpc("admin_use_product_model", { p_product_id: productId, p_model_id: modelId }),
  );
  revalidatePath(`/products/${productId}/model`);
  revalidatePath(`/products/${productId}`);
  return result;
}
