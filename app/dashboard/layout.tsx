import { DashboardSidebar } from "@/components/dashboard-sidebar";
import { requireIdentity, scopedBrands } from "@/lib/session";
import { billingAllowed } from "@/lib/access-accounts";

export default async function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  const session = await requireIdentity();
  return (
    <div className="flex min-h-svh flex-col lg:flex-row">
      <DashboardSidebar access={{
        admin: session.admin,
        personal: session.kind === "personal",
        marketing: Boolean(scopedBrands(session, "marketing")?.length),
        sales: Boolean(scopedBrands(session, "sales")?.length),
        billing: billingAllowed(session),
      }} />
      <main className="min-w-0 flex-1 px-5 py-8 sm:px-10 sm:py-12 lg:px-14 lg:py-16">
        {children}
      </main>
    </div>
  );
}
