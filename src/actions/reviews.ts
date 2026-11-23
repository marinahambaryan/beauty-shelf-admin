"use server";

import { revalidatePath } from "next/cache";
import { rpc } from "@/lib/rpc";
import { attempt } from "./run";
import type { ActionState } from "./state";

export async function deleteReview(id: string): Promise<ActionState> {
  const result = await attempt("Review removed", () => rpc("admin_delete_review", { p_id: id }));
  revalidatePath("/reviews");
  return result;
}
