import type { ReactNode } from "react";
import { ProductImage } from "./product-image";

/** A few fixed tilts, picked by name, so a Polaroid always leans the same way (as in the app). */
const TILTS = ["-3deg", "2deg", "-1.5deg", "3deg", "-2deg"];
const tiltOf = (name: string) => TILTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TILTS.length];

/** The person's own photo as a small Polaroid, the way the app shows it (D63). */
function Polaroid({ src, alt, name }: { src: string; alt: string; name: string }) {
  return (
    <figure className="polaroid" style={{ transform: `rotate(${tiltOf(name)})` }}>
      <ProductImage src={src} alt={alt} />
      <figcaption aria-hidden="true">{name.trim().split(/\s+/).slice(0, 2).join(" ")}</figcaption>
    </figure>
  );
}

/**
 * A product standing on glass, as it does on a shelf in the app: the note handwritten above with
 * an arrow down to it (D45). `own` draws the person's own photo as a Polaroid.
 */
export function OnGlass({
  src,
  alt,
  note,
  own = false,
  name = "",
}: {
  src?: string | null;
  alt: string;
  note?: string | null;
  own?: boolean;
  name?: string;
}) {
  return (
    <div className="on-glass">
      <div className="note-zone">
        {note && (
          <div className="note">
            <p className="hand">{note}</p>
            <svg viewBox="0 0 14 18" aria-hidden="true">
              <path d="M7 1c-1 5 1 9 0 15M3 12l4 4 4-4" />
            </svg>
          </div>
        )}
      </div>
      <div className="stands">
        {own && src ? <Polaroid src={src} alt={alt} name={name} /> : <ProductImage src={src} alt={alt} />}
      </div>
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <p>{children}</p>
      {action}
    </div>
  );
}
