"use server";

import { revalidatePath } from "next/cache";
import { rpc } from "@/lib/rpc";
import { attempt } from "./run";
import type { ActionState } from "./state";

function refresh(id: string) {
  revalidatePath("/publish");
  revalidatePath(`/products/${id}`);
  revalidatePath("/", "layout");
}

/** Everyone can find it now; the people who have it see "now public" on Home (D88). */
export async function publishProduct(id: string): Promise<ActionState> {
  const result = await attempt("Published", () => rpc("admin_publish_product", { p_id: id }));
  refresh(id);
  return result;
}

/** It stays with the people who have it. Also takes a public product out of search. */
export async function keepPrivate(id: string, _state: ActionState, form: FormData): Promise<ActionState> {
  const note = String(form.get("note") ?? "").trim();
  const result = await attempt("Kept private", () => rpc("admin_keep_private", { p_id: id, p_note: note || null }));
  refresh(id);
  return result;
}
