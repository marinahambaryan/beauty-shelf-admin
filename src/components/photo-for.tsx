import type { Variant } from "@/lib/types";

/**
 * "Use it for": the whole product, or one shade or size (D91). Only shown when the product has
 * more than one, since otherwise the product photo is the only one that matters.
 */
export function PhotoFor({ variants, defaultValue = "" }: { variants: Variant[]; defaultValue?: string | null }) {
  const named = variants.filter((v) => v.label);
  if (named.length < 2) return null;
  return (
    <label className="field">
      <span>Use it for</span>
      <select name="for" defaultValue={defaultValue ?? ""}>
        <option value="">Every shade without its own photo</option>
        {named.map((v) => (
          <option key={v.id} value={v.id}>
            Only {v.label}
            {v.image_url ? " (replaces its photo)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
