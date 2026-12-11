import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { getLaborBurden, listRateClasses } from "@/server/services/employees";
import { NoAccess, PageHeader } from "@/components/ui";
import { AddRateClassForm, BurdenForm, RateClassRow } from "./pay-forms";

export const metadata = { title: "Pay classes and burden — WorkingMan ERP" };

export default async function PayPage() {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <NoAccess />;
  const [classes, burden] = await Promise.all([listRateClasses(auth, { includeInactive: true }), getLaborBurden(auth)]);
  return (
    <div className="max-w-3xl space-y-8">
      <Link href="/employees" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Employees</Link>
      <PageHeader title="Pay classes and burden" />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Pay classes</h2>
        <p className="text-sm text-slate-600">
          Each class multiplies an employee&apos;s base pay rate: someone on $20/h earns $30/h on Overtime ×1.5. Time
          recorded on jobs will carry a class.
        </p>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <tbody>
              {classes.map((c) => <RateClassRow key={c.id} {...c} />)}
            </tbody>
          </table>
        </div>
        <AddRateClassForm />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Labor burden</h2>
        <p className="text-sm text-slate-600">
          What each hour of labor costs on top of wages: payroll taxes, workers&apos; comp, insurance, benefits. Often
          25–40%. Actual job cost will count wages × (1 + burden).
        </p>
        <BurdenForm value={burden} />
      </section>
    </div>
  );
}
