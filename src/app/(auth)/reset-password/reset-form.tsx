"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { resetPassword } from "@/app/actions/auth";
import { Alert, Field, SubmitButton } from "@/components/form";

export function ResetPasswordForm() {
  const [state, action] = useActionState(resetPassword, undefined);
  const token = useSearchParams().get("token") ?? "";

  if (!token) {
    return (
      <div className="space-y-4">
        <Alert>This reset link is missing its token.</Alert>
        <Link href="/forgot-password" className="block text-center text-sm font-medium text-indigo-600">
          Request a new link
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      {state?.message && (
        <Alert>
          {state.message}{" "}
          <Link href="/forgot-password" className="font-medium underline">
            Request a new link
          </Link>
        </Alert>
      )}
      {state?.errors?.token && <Alert>{state.errors.token[0]}</Alert>}
      <input type="hidden" name="token" value={token} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" required error={state?.errors?.password} />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required error={state?.errors?.confirmPassword} />
      <SubmitButton pendingText="Saving…">Update password</SubmitButton>
    </form>
  );
}
