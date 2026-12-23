"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/publish", label: "To publish" },
  { href: "/recent", label: "Recently added" },
  { href: "/products", label: "Products" },
  { href: "/import", label: "Add from the web" },
  { href: "/brands", label: "Brands" },
  { href: "/users", label: "People" },
  { href: "/reviews", label: "Reviews" },
  { href: "/activity", label: "Activity" },
  // The old review queue (before D81): only listed while something waits there, or while you're in it.
  { href: "/review", label: "Review" },
];

export function Nav({ pending, toPublish }: { pending: number; toPublish: number }) {
  const path = usePathname();
  const isCurrent = (href: string) => path.startsWith(href);

  return (
    <nav aria-label="Main">
      {LINKS.filter(({ href }) => href !== "/review" || pending > 0 || isCurrent(href)).map(({ href, label }) => (
        <Link key={href} href={href} aria-current={isCurrent(href) ? "page" : undefined}>
          {label}
          {href === "/review" && pending > 0 && (
            <span className="count" aria-label={`${pending} waiting`}>{pending}</span>
          )}
          {href === "/publish" && toPublish > 0 && (
            <span className="count" aria-label={`${toPublish} to decide`}>{toPublish}</span>
          )}
        </Link>
      ))}
    </nav>
  );
}
