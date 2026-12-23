"use client";

import { useRef, useState } from "react";
import { inCapitals, notLatin, tidyName } from "@/lib/names";

/**
 * Under a Name field: says when the saved name is in capitals or not in Latin letters (D103),
 * and offers a tidied name. Using it only fills the field; Save changes still saves.
 */
export function NameCheck({ name, field = "name" }: { name: string; field?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [used, setUsed] = useState(false);
  const caps = inCapitals(name);
  const foreign = notLatin(name);
  if ((!caps && !foreign) || used) return null;
  const suggestion = caps ? tidyName(name) : null;

  const use = () => {
    const input = ref.current?.closest("form")?.elements.namedItem(field);
    if (input instanceof HTMLInputElement && suggestion) {
      input.value = suggestion;
      input.focus();
      setUsed(true);
    }
  };

  return (
    <div ref={ref} className="name-check">
      {caps && (
        <p className="aside">
          The name is in capitals, so the app shows it shouting.{" "}
          <button type="button" className="link-button" onClick={use}>
            Use “{suggestion}”
          </button>
          , then save.
        </p>
      )}
      {foreign && (
        <p className="aside">
          The name isn’t in Latin letters, so most people can’t search for it. Write the name the brand uses in
          English here, and keep this one under Other names below.
        </p>
      )}
    </div>
  );
}
