"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { login } from "@/app/actions/auth";
import { Alert, Field, SubmitButton } from "@/components/form";

export function LoginForm() {
  const [state, action] = useActionState(login, undefined);
  const params = useSearchParams();

  return (
    <form action={action} className="space-y-4">
      {params.get("reset") && !state && <Alert tone="success">Password updated. Sign in with your new password.</Alert>}
      {params.get("expired") && !state && <Alert tone="info">Your session has ended. Please sign in again.</Alert>}
      {state?.message && <Alert>{state.message}</Alert>}

      <input type="hidden" name="next" value={params.get("next") ?? ""} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.fields?.email} error={state?.errors?.email} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={state?.errors?.password}
        hint={
          <Link href="/forgot-password" className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
            Forgot password?
          </Link>
        }
      />
      <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
      <p className="text-center text-sm text-slate-500">
        No account?{" "}
        <Link href="/register" className="font-medium text-indigo-600 hover:text-indigo-500">
          Create one
        </Link>
      </p>
    </form>
  );
}
