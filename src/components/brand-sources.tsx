"use client";

import { useState, useTransition } from "react";
import { saveBrandDetails, searchBrandSource } from "@/actions/brands";

const hostOf = (u: string) => {
  try {
    return new URL(/^https?:\/\//.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/**
 * Where a brand's products come from and its other names (D97), saved as you change them.
 * Add from the web uses the site and shop pages for this brand; each can be searched from here.
 */
export function BrandSources({
  id,
  name,
  aliases: first,
  site: firstSite,
  shopPages: firstPages,
}: {
  id: string;
  name: string;
  aliases: string[];
  site: string | null;
  shopPages: string[];
}) {
  const [aliases, setAliases] = useState(first);
  const [site, setSite] = useState(firstSite ?? "");
  const [pages, setPages] = useState(firstPages);
  const [alias, setAlias] = useState("");
  const [page, setPage] = useState("");
  const [message, setMessage] = useState<{ error?: string; saved?: string }>({});
  const [busy, start] = useTransition();

  const save = (next: { aliases?: string[]; site?: string; shopPages?: string[] }) => {
    const a = next.aliases ?? aliases;
    const s = next.site ?? site;
    const p = next.shopPages ?? pages;
    start(async () => {
      const res = await saveBrandDetails(id, { aliases: a, site: s || null, shopPages: p });
      setMessage(res);
      if (!res.error) {
        setAliases(a);
        setSite(s);
        setPages(p);
      }
    });
  };
  const search = (source: string | null) =>
    start(async () => {
      const res = await searchBrandSource(name, source);
      if (res?.error) setMessage(res);
    });

  return (
    <>
      <div className="card2">
        <h3>Where its products come from</h3>
        <div className="src">
          <span>
            <b>Its own site</b>
            <br />
            <input
              className="src-input"
              value={site}
              placeholder="e.g. anua.com"
              onChange={(e) => setSite(e.target.value)}
              onBlur={() => site !== (firstSite ?? "") && save({ site })}
              aria-label="Its own site"
            />
          </span>
          {site && (
            <button type="button" className="text-button" disabled={busy} onClick={() => search(site)}>Search</button>
          )}
        </div>
        {pages.map((u) => (
          <div key={u} className="src">
            <span>
              <b>{hostOf(u)}</b>
              <br />
              <a href={u} target="_blank" rel="noreferrer noopener" className="aside src-url">{u.replace(/^https:\/\/(www\.)?/, "")}</a>
            </span>
            <span className="src-actions">
              <button type="button" className="text-button" disabled={busy} onClick={() => search(u)}>Search</button>
              <button type="button" className="text-button" disabled={busy} onClick={() => save({ shopPages: pages.filter((x) => x !== u) })} aria-label={`Remove ${hostOf(u)}`}>×</button>
            </span>
          </div>
        ))}
        <div className="src">
          <span><b>Open Beauty Facts</b><br /><span className="aside">Barcodes; added to every search</span></span>
        </div>
        <form
          className="src-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!page.trim()) return;
            save({ shopPages: [...pages, page.trim()] });
            setPage("");
          }}
        >
          <input value={page} onChange={(e) => setPage(e.target.value)} placeholder={`A shop’s page for ${name}`} aria-label="A shop's page for the brand" />
          <button type="submit" className="button button-secondary" disabled={busy}>Add</button>
        </form>
        <p className="aside">Add from the web uses these for {name}: the first shop page, else its site. Search opens the saved search.</p>
      </div>

      <div className="card2">
        <h3>Other names</h3>
        <div className="names">
          {aliases.length === 0 && <span className="aside">None yet.</span>}
          {aliases.map((a) => (
            <span key={a} className="namechip">
              {a}
              <button type="button" onClick={() => save({ aliases: aliases.filter((x) => x !== a) })} aria-label={`Remove ${a}`} disabled={busy}>×</button>
            </span>
          ))}
        </div>
        <form
          className="src-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!alias.trim()) return;
            save({ aliases: [...aliases, alias.trim()] });
            setAlias("");
          }}
        >
          <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="e.g. ANUA, 아누아" aria-label="Another name" maxLength={120} />
          <button type="submit" className="button button-secondary" disabled={busy}>Add</button>
        </form>
        <p className="aside">How shops and people spell it. A product added under one of these joins {name} instead of making a second brand.</p>
      </div>
      {(message.error || message.saved) && (
        <p className={message.error ? "message message-error" : "message"} role="status">{message.error ?? message.saved}</p>
      )}
    </>
  );
}
