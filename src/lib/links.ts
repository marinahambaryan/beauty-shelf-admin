/** Shops whose names aren't just their domain with a capital letter. */
const SHOP_NAMES: Record<string, string> = {
  oliveyoung: "Olive Young",
  yesstyle: "YesStyle",
  cultbeauty: "Cult Beauty",
  spacenk: "Space NK",
  lookfantastic: "Lookfantastic",
  notino: "Notino",
  stylevana: "Stylevana",
  ulta: "Ulta Beauty",
  boots: "Boots",
  sephora: "Sephora",
  amazon: "Amazon",
};

/**
 * "https://www.lookfantastic.com/p/x" → "Lookfantastic", "https://global.oliveyoung.com/…" →
 * "Olive Young": the shop's own part of the address, without subdomains like www or global.
 */
export function shopFromLink(url: string) {
  try {
    const labels = new URL(url).hostname.toLowerCase().split(".");
    // example.co.uk, example.com.au: the shop is the label before the two-part ending.
    const twoPart = labels.length >= 3 && /^(co|com|net|org)$/.test(labels[labels.length - 2]);
    const name = labels[labels.length - (twoPart ? 3 : 2)] ?? labels[0];
    return SHOP_NAMES[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return "";
  }
}

/** "https://www.lookfantastic.com/p/x" → "lookfantastic.com". */
export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A shop link people can open: https (or http), and not absurdly long. */
export function isShopLink(url: string) {
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && url.length <= 2000 && u.hostname.includes(".");
  } catch {
    return false;
  }
}
