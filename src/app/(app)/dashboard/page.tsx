import { requireAuth } from "@/server/auth/current";

export const metadata = { title: "Dashboard — Job Shop ERP" };

export default async function DashboardPage() {
  const auth = await requireAuth();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Welcome, {auth.userName}</h1>
      <p className="text-slate-600">
        Quotes, jobs and shipping for {auth.companyName} will appear here as they are built.
      </p>
    </div>
  );
}
