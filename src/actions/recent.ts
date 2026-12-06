"use server";

import { revalidatePath } from "next/cache";
import { rpc } from "@/lib/rpc";
import { attempt } from "./run";
import type { ActionState } from "./state";

/** Folds a duplicate into the product it repeats; the duplicate is archived (D81). */
export async function mergeProducts(from: string, into: string): Promise<ActionState> {
  const result = await attempt("Merged", () => rpc("admin_merge_products", { p_from: from, p_into: into }));
  revalidatePath("/recent");
  revalidatePath("/publish");
  revalidatePath("/products", "layout");
  return result;
}

/** Folds a product into one the admin picks (for a short name like "toner", D82). */
export async function mergeInto(from: string, _state: ActionState, form: FormData): Promise<ActionState> {
  const into = String(form.get("into") ?? "");
  if (!into) return { error: "Choose the product it is." };
  return mergeProducts(from, into);
}

/** Takes a product people added out of the catalogue. Archived, never deleted: people's entries stay. */
export async function removeAdded(id: string): Promise<ActionState> {
  const result = await attempt("Removed from the catalogue", () =>
    rpc("admin_set_product_status", { p_id: id, p_status: "archived" }),
  );
  revalidatePath("/recent");
  revalidatePath("/products", "layout");
  return result;
}

export async function resolveReports(id: string): Promise<ActionState> {
  const result = await attempt("Reports cleared", () => rpc("admin_resolve_reports", { p_product_id: id }));
  revalidatePath("/recent");
  return result;
}
