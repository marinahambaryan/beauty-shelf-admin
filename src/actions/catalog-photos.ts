"use server";

import { revalidatePath } from "next/cache";
import { bytesLabel, deleteUnused, shrinkLarge } from "@/lib/catalog-photos";
import { attempt } from "./run";
import type { ActionState } from "./state";

/** Products page: deletes the catalogue photos nothing uses (D107). */
export async function deleteUnusedPhotos(): Promise<ActionState> {
  let done = { count: 0, bytes: 0 };
  const result = await attempt("", async () => {
    done = await deleteUnused();
  });
  revalidatePath("/products");
  if (result.error) return result;
  return { saved: done.count === 1 ? `Deleted 1 photo (${bytesLabel(done.bytes)})` : `Deleted ${done.count} photos (${bytesLabel(done.bytes)})` };
}

/** Products page: makes big catalogue photos smaller (D107). */
export async function shrinkLargePhotos(): Promise<ActionState> {
  let done = { count: 0, saved: 0 };
  const result = await attempt("", async () => {
    done = await shrinkLarge();
  });
  revalidatePath("/products", "layout");
  if (result.error) return result;
  if (!done.count) return { error: "None could be made smaller." };
  return { saved: `${done.count === 1 ? "1 photo" : `${done.count} photos`} made smaller, ${bytesLabel(done.saved)} less` };
}
