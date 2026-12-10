import Link from "next/link";
import { SignUpForm } from "./signup-form";

export const metadata = { title: "Sign up — Job Shop ERP" };

export default function SignUpPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Set up your company</h1>
      <SignUpForm />
      <p className="text-sm text-slate-600">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-blue-700 hover:underline">Log in</Link>
      </p>
    </div>
  );
}
