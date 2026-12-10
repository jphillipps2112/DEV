"use client";

import { useActionState } from "react";
import { logInAction } from "../actions";
import { Field, FormError, SubmitButton } from "@/components/form";

export function LogInForm() {
  const [state, action, pending] = useActionState(logInAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <FormError message={state?.error} />
      <Field label="Email" name="email" type="email" autoComplete="email" required error={state?.fields?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required error={state?.fields?.password} />
      <SubmitButton pending={pending}>Log in</SubmitButton>
    </form>
  );
}
