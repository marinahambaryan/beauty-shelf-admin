import { after } from "next/server";
import { signOut } from "@/actions/auth";
import { Nav } from "@/components/nav";
import { requireAdmin } from "@/lib/admin";
import { autoShrink } from "@/lib/catalog-photos";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { Overview } from "@/lib/types";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const [overview, toPublish] = await Promise.all([
    rpc<Overview>("admin_overview"),
    rpc<number>("admin_count_to_publish").catch(() => 0),
  ]);
  // Big catalogue photos are made smaller in the background, after the page is sent (D107).
  // The client is made here: a background task can't read the request's cookies itself.
  const db = await createClient();
  after(() => autoShrink(db));
  return (
    <div className="frame">
      <aside>
        <p className="wordmark">Beauty Shelf</p>
        <Nav pending={overview.pending} toPublish={toPublish} />
        <form action={signOut} className="account">
          <p>{user.email}</p>
          <button type="submit" className="text-button">Sign out</button>
        </form>
      </aside>
      <main>{children}</main>
    </div>
  );
}
