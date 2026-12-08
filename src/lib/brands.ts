import "server-only";
import { createClient } from "@/lib/supabase/server";

/** A brand with its other names, site and shop pages (D97). */
export type BrandDetails = { id: string; name: string; aliases: string[]; site: string | null; shop_pages: string[] };

/** "Dr. Jart+" → "drjart"; names without Latin letters (아누아) as written, lower case. */
export const brandKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "") || s.trim().toLowerCase();

/** The brand a name means: its name or one of its other names, written any way. */
export async function brandFor(name: string): Promise<BrandDetails | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("brands").select("id, name, aliases, site, shop_pages").limit(5000);
  const key = brandKey(name);
  const all = (data ?? []) as BrandDetails[];
  return (
    all.find((b) => brandKey(b.name) === key) ??
    all.find((b) => (b.aliases ?? []).some((a) => brandKey(a) === key)) ??
    null
  );
}
