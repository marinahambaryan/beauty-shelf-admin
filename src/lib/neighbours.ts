import "server-only";
import { catalogImageUrl } from "@/lib/format";
import { rpc } from "@/lib/rpc";
import type { Page, ProductRow } from "@/lib/types";

export type Neighbour = { id: string; name: string; category: string; src: string };

/** Two catalogue products with photos to stand either side of one, from its category if we can. */
export async function shelfNeighbours(category: string, skip: string[] = []): Promise<Neighbour[]> {
  const list = (c: string | null) =>
    rpc<Page<ProductRow>>("admin_list_products", { p_query: null, p_category: c, p_status: "active", p_limit: 60, p_offset: 0 })
      .then((p) => p.rows.filter((r) => r.image_url && !skip.includes(r.id)))
      .catch(() => [] as ProductRow[]);
  let rows = await list(category);
  if (rows.length < 2) rows = [...rows, ...(await list(null)).filter((r) => !rows.some((x) => x.id === r.id))];
  return rows.slice(0, 2).map((r) => ({ id: r.id, name: r.name, category: r.category, src: catalogImageUrl(r.image_url)! }));
}
