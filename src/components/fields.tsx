import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { categoryLabel, CATEGORIES } from "@/lib/format";

export function Text({
  label,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function LongText({
  label,
  hint,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <textarea rows={3} {...props} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Category({ defaultValue }: { defaultValue?: string }) {
  return (
    <label className="field">
      <span>Category</span>
      <select name="category" defaultValue={defaultValue ?? "skincare"}>
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {categoryLabel(c)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function BrandField({ brands, defaultValue }: { brands: { id: string; name: string }[]; defaultValue?: string }) {
  return (
    <label className="field">
      <span>Brand</span>
      <input name="brand" list="brand-names" defaultValue={defaultValue} required autoComplete="off" />
      <small>Choose a brand or type a new one.</small>
      <datalist id="brand-names">
        {brands.map((b) => (
          <option key={b.id} value={b.name} />
        ))}
      </datalist>
    </label>
  );
}

/** "50 ml", "1.7 oz", "30 g" are sizes; anything else is a shade. */
export const looksLikeSize = (label: string) => /\d\s*(ml|l|g|kg|oz|fl\.? ?oz)\b/i.test(label);

/** A label like "Rose · 50 ml" as its shade and size. One part alone is a size if it looks like one. */
export function splitVariant(label: string | null | undefined) {
  const parts = (label ?? "").split(" · ").map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return { shade: parts.slice(0, -1).join(" · "), size: parts[parts.length - 1] };
  if (!parts[0]) return { shade: "", size: "" };
  return looksLikeSize(parts[0]) ? { shade: "", size: parts[0] } : { shade: parts[0], size: "" };
}

/** Shade and size side by side, each optional: a product can come in shades, sizes or both. */
export function ShadeAndSize({
  prefix = "",
  shade,
  size,
  shadeLabel = "Shade",
  sizeLabel = "Size",
}: {
  prefix?: string;
  shade?: string | null;
  size?: string | null;
  shadeLabel?: string;
  sizeLabel?: string;
}) {
  return (
    <div className="shade-size">
      <Text label={shadeLabel} name={`${prefix}shade`} defaultValue={shade ?? ""} maxLength={120} placeholder="e.g. Rose" />
      <Text label={sizeLabel} name={`${prefix}size`} defaultValue={size ?? ""} maxLength={60} placeholder="e.g. 50 ml" />
    </div>
  );
}

export function PageTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <header className="page-title">
      <h1>{children}</h1>
      {action}
    </header>
  );
}
