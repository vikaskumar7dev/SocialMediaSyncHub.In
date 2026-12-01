"use client";

import Link from "next/link";
import { useActionState } from "react";
import { register } from "@/app/actions/auth";
import { Alert, Field, SubmitButton } from "@/components/form";

export default function RegisterPage() {
  const [state, action] = useActionState(register, undefined);

  return (
    <>
      <title>Create account</title>
      <h1 className="text-xl font-semibold text-slate-900">Create your account</h1>
      <p className="mt-1 text-sm text-slate-500">It only takes a minute.</p>
      <form action={action} className="mt-6 space-y-4">
        {state?.message && <Alert>{state.message}</Alert>}
        <Field label="Full name" name="name" autoComplete="name" required defaultValue={state?.fields?.name} error={state?.errors?.name} />
        <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.fields?.email} error={state?.errors?.email} />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          placeholder="8+ characters, letters and numbers"
          error={state?.errors?.password}
        />
        <Field label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" required error={state?.errors?.confirmPassword} />
        <SubmitButton pendingText="Creating account…">Create account</SubmitButton>
        <p className="text-center text-sm text-slate-500">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-indigo-600 hover:text-indigo-500">
            Sign in
          </Link>
        </p>
      </form>
    </>
  );
}
