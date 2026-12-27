import type { RecentlyAdded } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";

/**
 * Recently added without the repeats: another one of a product that's already here brings nothing
 * to check, and its Remove would take the product out for everyone. An add to an existing product
 * stays when it brought a shade, a size, a shop link or a photo offered to us.
 *
 * What an add makes is saved together with it, so it has exactly the same time.
 */
export async function withoutRepeats(rows: RecentlyAdded[]): Promise<RecentlyAdded[]> {
  const maybe = rows.filter((r) => !r.new_product && !r.has_their_photo);
  if (maybe.length === 0) return rows;
  const supabase = await createClient();
  const products = [...new Set(maybe.map((r) => r.product_id))];
  const times = [...new Set(maybe.map((r) => r.created_at))];
  const made = await Promise.all(
    (["product_variants", "product_links"] as const).map((table) =>
      supabase.from(table).select("product_id, created_at").in("product_id", products).in("created_at", times),
    ),
  );
  const failed = made.find((m) => m.error)?.error;
  if (failed) {
    // Better a repeat in the list than something new left out.
    console.error(failed);
    return rows;
  }
  const key = (r: { product_id: string; created_at: string }) => `${r.product_id} ${Date.parse(r.created_at)}`;
  const brought = new Set(made.flatMap((m) => m.data ?? []).map(key));
  return rows.filter((r) => r.new_product || r.has_their_photo || brought.has(key(r)));
}
