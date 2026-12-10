import Link from "next/link";
import { LogInForm } from "./login-form";

export const metadata = { title: "Log in — WorkingMan ERP" };

export default function LogInPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Log in</h1>
      <LogInForm />
      <p className="text-sm text-slate-600">
        New here?{" "}
        <Link href="/signup" className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Set up your company</Link>
      </p>
    </div>
  );
}
