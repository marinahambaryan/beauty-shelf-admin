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

/** Publishes the ticked products in one go. */
export async function publishMany(_state: ActionState, form: FormData): Promise<ActionState> {
  const ids = form.getAll("publish").map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return { error: "Tick the products to publish." };
  let done = 0;
  for (const id of ids) {
    await rpc("admin_publish_product", { p_id: id })
      .then(() => done++)
      .catch(() => {});
  }
  revalidatePath("/publish");
  revalidatePath("/", "layout");
  return done === ids.length ? { saved: `Published ${done}.` } : { error: `Published ${done} of ${ids.length}. Try the others again.` };
}

/** It stays with the people who have it. Also takes a public product out of search. */
export async function keepPrivate(id: string, _state: ActionState, form: FormData): Promise<ActionState> {
  const note = String(form.get("note") ?? "").trim();
  const result = await attempt("Kept private", () => rpc("admin_keep_private", { p_id: id, p_note: note || null }));
  refresh(id);
  return result;
}
