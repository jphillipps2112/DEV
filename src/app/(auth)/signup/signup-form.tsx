"use client";

import { useActionState } from "react";
import { signUpAction } from "../actions";
import { Field, FormError, SubmitButton } from "@/components/form";

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUpAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <FormError message={state?.error} />
      <Field label="Company name" name="companyName" required error={state?.fields?.companyName} />
      <Field label="Your name" name="name" autoComplete="name" required error={state?.fields?.name} />
      <Field label="Email" name="email" type="email" autoComplete="email" required error={state?.fields?.email} />
      <Field
        label="Password (10+ characters)"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
        error={state?.fields?.password}
      />
      <SubmitButton pending={pending}>Create company</SubmitButton>
    </form>
  );
}
