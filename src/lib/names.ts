/**
 * Catalogue names as people read them (D103). Shop pages and Open Beauty Facts often give
 * names in capitals ("SKIN LIKE TINTED MOISTURIZER") or only in the brand's own script
 * ("头皮精华露"); the app shows names as stored, so the admin is told and offered a fix.
 */

// Kept in capitals when a name is tidied: ingredients, ratings and the like.
const KEEP_UPPER = new Set([
  "SPF", "PA", "UV", "UVA", "UVB", "PDRN", "AHA", "BHA", "PHA", "LHA", "CBD", "EGF", "PH", "NMF", "HA", "CC", "BB",
  "EDP", "EDT", "XL", "XXL", "II", "III", "IV", "LED", "USA", "UK", "EU", "N°", "Q10", "B5", "B3", "C", "E", "K",
]);
const SMALL = new Set(["a", "an", "and", "as", "at", "by", "de", "du", "for", "in", "la", "le", "of", "on", "or", "the", "to", "with"]);

const letters = (s: string) => s.replace(/[^\p{L}]/gu, "");

/** Every letter is a capital, and there are enough of them to be a word, not "SPF 30". */
export function inCapitals(name: string): boolean {
  const l = letters(name);
  if (l.length < 4 || l !== l.toUpperCase() || l === l.toLowerCase()) return false;
  // "SPF 50 PA++++" or "N°5" is fine: every word is one we keep in capitals anyway.
  return name.split(/\s+/).some((w) => letters(w).length > 0 && !KEEP_UPPER.has(w.replace(/[^\p{L}\p{N}°]/gu, "").toUpperCase()));
}

/** Has letters outside the Latin alphabet (Cyrillic, Chinese, Korean…), so most people can't search for it. */
export function notLatin(name: string): boolean {
  return /[\p{L}]/u.test(name) && /[^\p{Script=Latin}\P{L}]/u.test(name);
}

/** "SKIN LIKE TINTED MOISTURIZER" → "Skin Like Tinted Moisturizer"; "VITAMIN C SPF50" → "Vitamin C SPF50". */
export function tidyName(name: string): string {
  return name
    .trim()
    .split(/(\s+)/)
    .map((part, i) => {
      if (/^\s+$/.test(part)) return " ";
      const bare = part.replace(/[^\p{L}\p{N}°]/gu, "").toUpperCase();
      if (KEEP_UPPER.has(bare) || /\d/.test(part)) return part;
      const lower = part.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      // Capitalise each piece of a joined word: "PRO-COLLAGEN" → "Pro-Collagen", "L'ORÉAL" → "L'Oréal".
      return lower.replace(/(^|[-/'’(])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
    })
    .join("");
}

/** What's off about a name, in the words the console shows. */
export function nameIssues(name: string): string[] {
  const out: string[] = [];
  if (inCapitals(name)) out.push("In capitals");
  if (notLatin(name)) out.push("Not in Latin letters");
  return out;
}
