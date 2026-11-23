"use client";

import { useState } from "react";

/** The neutral drawing the app shows until a product has a photo: an ink cap on a stone body. */
function Bottle() {
  return (
    <svg className="bottle" viewBox="0 0 60 120" aria-hidden="true">
      <rect className="cap" x="21" y="0" width="18" height="24" rx="3" />
      <rect className="body" x="6" y="25" width="48" height="95" rx="9" />
    </svg>
  );
}

/** Falls back to the bottle too when a file is missing from storage. */
export function ProductImage({ src, alt }: { src?: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <Bottle />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- storage URLs differ per project
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      // An image can fail before the page hydrates, when onError isn't listening yet.
      ref={(img) => {
        if (img?.complete && img.naturalWidth === 0) setFailed(true);
      }}
    />
  );
}
