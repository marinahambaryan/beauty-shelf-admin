"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { saveSearch } from "@/lib/import-store";
import { RpcError, rpc } from "@/lib/rpc";
import { attempt, field } from "./run";
import type { ActionState } from "./state";

/** Other names, its own site and shop pages of a brand (D97). */
export async function saveBrandDetails(
  id: string,
  details: { aliases: string[]; site: string | null; shopPages: string[] },
): Promise<ActionState> {
  const result = await attempt("Saved", () =>
    rpc("admin_save_brand_details", {
      p_id: id,
      p_aliases: details.aliases.map((a) => a.trim()).filter(Boolean).slice(0, 20),
      p_site: details.site?.trim() || null,
      p_shop_pages: details.shopPages
        .map((u) => u.trim())
        .filter(Boolean)
        .map((u) => (/^https?:\/\//.test(u) ? u.replace(/^http:/, "https:") : `https://${u}`)),
    }),
  );
  revalidatePath(`/brands/${id}`);
  return result;
}

/** Two brands that are one: this one's products move to the chosen one, which this name joins. */
export async function mergeBrand(from: string, _: ActionState, form: FormData): Promise<ActionState> {
  const into = field(form, "into");
  if (!into) return { error: "Choose the brand it is." };
  const result = await attempt("Merged", () => rpc("admin_merge_brands", { p_from: from, p_into: into }));
  if (result.error) return result;
  revalidatePath("/brands", "layout");
  revalidatePath("/products", "layout");
  redirect(`/brands/${into}`);
}

/** Add from the web for this brand with one of its sources; opens the saved search. */
export async function searchBrandSource(brand: string, source: string | null): Promise<ActionState> {
  await requireAdmin();
  let batchId: string;
  try {
    ({ batchId } = await saveSearch(brand, "", source));
  } catch (e) {
    return { error: e instanceof RpcError ? e.message : "Searching failed. Try again." };
  }
  revalidatePath("/import");
  redirect(`/import?batch=${batchId}`);
}
