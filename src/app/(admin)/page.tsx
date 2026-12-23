import { redirect } from "next/navigation";

/** Products go straight into the catalogue (D81), so the console opens on what's waiting: To publish. */
export default function Home() {
  redirect("/publish");
}
