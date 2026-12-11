import { redirect } from "next/navigation";
import { requireBrandScope } from "@/lib/session";

/** Sales opens on its campaigns: every prospect belongs to one. */
export default async function SalesPage() {
  await requireBrandScope("sales");
  redirect("/dashboard/sales/campaigns");
}
