import "server-only";
import { RpcError } from "@/lib/rpc";

/**
 * Searching the web for a product under review, with the Brave Search API (web and image
 * search). The key is BRAVE_SEARCH_API_KEY in .env.local, read only on the server.
 * BRAVE_SEARCH_BASE can point at a stand-in for tests.
 */
const base = () => process.env.BRAVE_SEARCH_BASE || "https://api.search.brave.com/res/v1";

export const searchConfigured = () => Boolean(process.env.BRAVE_SEARCH_API_KEY);

/** Pages that sell or show a product. Social and video sites rarely help with either. */
const NOT_SHOPS = /(^|\.)(instagram|facebook|tiktok|youtube|pinterest|reddit|x|twitter|wikipedia|quora)\.(com|org)$/i;

export type ShopResult = { title: string; url: string; host: string; description: string };
export type PhotoResult = { thumb: string; full: string; page: string; host: string; width: number | null; height: number | null };

async function brave<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) throw new RpcError("Searching needs BRAVE_SEARCH_API_KEY in the admin’s .env.local. Add it and restart.");
  const response = await fetch(`${base()}${path}?${new URLSearchParams(params)}`, {
    headers: { accept: "application/json", "x-subscription-token": key },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new RpcError("Brave Search didn’t answer. Try again in a moment.");
  });
  if (response.status === 401 || response.status === 403) {
    throw new RpcError("Brave Search refused the API key. Check BRAVE_SEARCH_API_KEY in .env.local.");
  }
  if (response.status === 429) {
    throw new RpcError("Brave Search says there have been too many searches. Try again later, or check your plan’s credit.");
  }
  if (!response.ok) throw new RpcError("Brave Search couldn’t search right now. Try again in a moment.");
  return (await response.json()) as T;
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** Shops and brand pages for a product, best first, one per site. */
export async function searchShops(query: string): Promise<ShopResult[]> {
  type Web = { web?: { results?: { title?: string; url?: string; description?: string }[] } };
  const data = await brave<Web>("/web/search", { q: query, count: "15", safesearch: "moderate" });
  const seen = new Set<string>();
  const out: ShopResult[] = [];
  for (const r of data.web?.results ?? []) {
    if (!r.url?.startsWith("https://")) continue;
    const h = host(r.url);
    if (!h || NOT_SHOPS.test(h) || seen.has(h)) continue;
    seen.add(h);
    out.push({ title: strip(r.title ?? h), url: r.url, host: h, description: strip(r.description ?? "") });
    if (out.length === 8) break;
  }
  return out;
}

/** Product photos, big enough to stand on a shelf, without repeats. */
export async function searchPhotos(query: string): Promise<PhotoResult[]> {
  type Images = {
    results?: {
      url?: string;
      source?: string;
      thumbnail?: { src?: string };
      properties?: { url?: string; width?: number | null; height?: number | null };
    }[];
  };
  const data = await brave<Images>("/images/search", { q: query, count: "40", safesearch: "strict" });
  const seen = new Set<string>();
  const out: PhotoResult[] = [];
  for (const r of data.results ?? []) {
    const full = r.properties?.url;
    const thumb = r.thumbnail?.src;
    if (!full?.startsWith("https://") || !thumb || seen.has(full)) continue;
    const width = r.properties?.width ?? null;
    const height = r.properties?.height ?? null;
    // Too small to look sharp on the shelf (photos are shown up to about 400 px tall).
    if (height !== null && height < 300) continue;
    seen.add(full);
    const page = r.url?.startsWith("https://") ? r.url : full;
    out.push({ thumb, full, page, host: r.source || host(page), width, height });
    if (out.length === 12) break;
  }
  return out;
}

/** Search results mark matches with <strong>; we show plain text. */
const strip = (s: string) =>
  s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
