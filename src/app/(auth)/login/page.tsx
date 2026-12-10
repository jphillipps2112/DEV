import Link from "next/link";
import { LogInForm } from "./login-form";

export const metadata = { title: "Log in — Job Shop ERP" };

export default function LogInPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Log in</h1>
      <LogInForm />
      <p className="text-sm text-slate-600">
        New here?{" "}
        <Link href="/signup" className="font-medium text-blue-700 hover:underline">Set up your company</Link>
      </p>
    </div>
  );
}
