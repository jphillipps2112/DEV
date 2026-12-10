import Link from "next/link";
import { SignUpForm } from "./signup-form";

export const metadata = { title: "Sign up — WorkingMan ERP" };

export default function SignUpPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Set up your company</h1>
      <SignUpForm />
      <p className="text-sm text-slate-600">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Log in</Link>
      </p>
    </div>
  );
}
