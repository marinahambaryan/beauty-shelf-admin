import { signOut } from "@/actions/auth";
import { Nav } from "@/components/nav";
import { requireAdmin } from "@/lib/admin";
import { rpc } from "@/lib/rpc";
import type { Overview } from "@/lib/types";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const [overview, toPublish] = await Promise.all([
    rpc<Overview>("admin_overview"),
    rpc<number>("admin_count_to_publish").catch(() => 0),
  ]);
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
