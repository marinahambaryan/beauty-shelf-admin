import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { forgetBatch, searchBrand } from "@/actions/import";
import { PageTitle } from "@/components/fields";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/form";
import { ImportBoard } from "@/components/import-board";
import { formatDate, textParam } from "@/lib/format";
import { listBatches, loadBatch, siteOf } from "@/lib/import-store";

export const metadata: Metadata = { title: "Add from the web" };

/** "41 approved · 3 to look at · 9 added" for a saved search's card. */
function progress(b: Awaited<ReturnType<typeof listBatches>>[number]) {
  const left = b.approved + b.look + b.unchecked;
  if (b.found === 0) return "Nothing found";
  if (left === 0) return `${b.found} found · all done`;
  return [
    `${b.found} found`,
    b.added && `${b.added} added`,
    b.held && `${b.held} waiting`,
    b.look && `${b.look} to look at`,
    b.approved && `${b.approved} approved`,
    b.unchecked && `${b.unchecked} not checked yet`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default async function AddFromWeb({ searchParams }: PageProps<"/import">) {
  const batchId = textParam((await searchParams).batch);
  const [batches, open] = await Promise.all([listBatches(), batchId ? loadBatch(batchId) : Promise.resolve(null)]);
  if (batchId && !open) notFound();

  const top = (
    <>
      <PageTitle>Add from the web</PageTitle>
      <p className="lede">Every search is saved. Open one to carry on where you stopped; Search again finds what&rsquo;s new.</p>
      <ActionForm action={searchBrand} className="import-search">
        <label className="field">
          <span>Brand</span>
          <input name="brand" required maxLength={120} placeholder="e.g. Round Lab" />
        </label>
        <label className="field">
          <span>Only products with these words (optional)</span>
          <input name="words" maxLength={120} placeholder="e.g. toner" />
        </label>
        <label className="field">
          <span>Brand’s site or a shop’s page (optional)</span>
          <input name="site" maxLength={200} placeholder="e.g. roundlab.com" />
        </label>
        <SubmitButton variant="secondary" pendingLabel="Finding products… (a shop’s page can take a few minutes)">Find products</SubmitButton>
      </ActionForm>

      {batches.length > 0 && (
        <nav className="batches" aria-label="Saved searches">
          {batches.map((b) => (
            <Link key={b.id} href={`/import?batch=${b.id}`} className="batch" aria-current={b.id === batchId ? "page" : undefined}>
              <b>{b.brand}{b.words ? ` · ${b.words}` : ""}</b>
              <span className="aside">{[siteOf(b.site), formatDate(b.searched_at)].filter(Boolean).join(" · ")}</span>
              <span>{progress(b)}</span>
            </Link>
          ))}
        </nav>
      )}
    </>
  );

  return (
    <>
      {open ? (
        <>
          {/* Fresh from the server after Search again, Add or Skip; edits in between stay as they are. */}
          <ImportBoard
            key={`${open.batch.id}-${open.batch.searched_at}-${open.items.filter((i) => i.status !== "open").length}-${open.items.filter((i) => !i.check).length}`}
            batch={open.batch}
            items={open.items}
            top={top}
          />
          <div className="import-forget">
            <ConfirmButton
              label="Remove this search"
              title={`Remove the ${open.batch.brand} search?`}
              body="Its saved checks and cut-outs go. Products already added to the catalogue stay."
              action={forgetBatch.bind(null, open.batch.id)}
            />
          </div>
        </>
      ) : (
        <>
          {top}
          {batches.length === 0 && <p className="aside">Search for a brand to start. Its products are checked and saved here.</p>}
        </>
      )}
    </>
  );
}
