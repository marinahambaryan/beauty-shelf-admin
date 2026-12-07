"use server";

import { revalidatePath } from "next/cache";
import { copyPageImage, uploadImage } from "@/lib/images";
import { shopFromLink } from "@/lib/links";
import { adjustFromForm } from "@/lib/adjust";
import { OBF_CREDIT, OBF_IMAGES } from "@/lib/photo-sources";
import { setPhoto } from "@/lib/photo-target";
import { RpcError, rpc } from "@/lib/rpc";
import { attempt, field } from "./run";
import type { ActionState } from "./state";

/**
 * Replaces a catalogue product's photo (D44) with one picked on its admin page: an Open Beauty
 * Facts photo (kept with its CC BY-SA credit), a photo from a shop page (no credit) or an
 * upload (no credit). We always store our own copy.
 */
export async function choosePhoto(productId: string, productName: string, _: ActionState, form: FormData): Promise<ActionState> {
  const result = await attempt("Photo changed", async () => {
    const choice = field(form, "photo");
    // The turn and crop chosen on the shelf preview, so the saved photo matches it.
    const adjust = adjustFromForm(form);
    let path: string | null = null;
    let credit: string | null = null;

    if (choice.startsWith("obf|")) {
      const [, full, small] = choice.split("|");
      if (!full?.startsWith(OBF_IMAGES) || !small?.startsWith(OBF_IMAGES)) throw new RpcError("That photo can't be used.");
      // The largest size can be over 2 MB; the 400 px one always fits.
      path = await copyPageImage(full, productName, adjust).catch((e) => {
        if (e instanceof RpcError && /2 MB/.test(e.message)) return copyPageImage(small, productName, adjust);
        throw e;
      });
      credit = OBF_CREDIT;
    } else if (choice.startsWith("page|")) {
      path = await copyPageImage(choice.slice(5), productName, adjust);
    } else {
      path = await uploadImage(form, productName, adjust);
      if (!path) throw new RpcError("Pick a photo above, or choose a file to upload.");
    }
    await setPhoto(productId, form, path, credit);
  });
  revalidatePath(`/products/${productId}`);
  revalidatePath("/products");
  return result;
}

/** A shade goes back to showing the product's photo (D91). */
export async function clearVariantPhoto(productId: string, variantId: string): Promise<ActionState> {
  const result = await attempt("Shade photo removed", () =>
    rpc("admin_set_variant_image", { p_variant_id: variantId, p_image_url: null }),
  );
  revalidatePath(`/products/${productId}`);
  return result;
}

export async function saveLink(productId: string, linkId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const url = field(form, "url");
  const result = await attempt(linkId ? "Saved" : "Link added", () =>
    rpc("admin_save_product_link", {
      p_id: linkId,
      p_product_id: productId,
      p_url: url,
      p_shop: field(form, "shop") || shopFromLink(url),
    }),
  );
  revalidatePath(`/products/${productId}`);
  return result;
}

export async function deleteLink(productId: string, linkId: string): Promise<ActionState> {
  const result = await attempt("Link removed", () => rpc("admin_delete_product_link", { p_id: linkId }));
  revalidatePath(`/products/${productId}`);
  return result;
}

export async function moveLink(productId: string, linkId: string, step: -1 | 1): Promise<ActionState> {
  const result = await attempt("Moved", () => rpc("admin_move_product_link", { p_id: linkId, p_step: step }));
  revalidatePath(`/products/${productId}`);
  return result;
}
