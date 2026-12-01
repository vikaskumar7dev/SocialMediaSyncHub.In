"use client";

import Link from "next/link";
import { useActionState } from "react";
import { forgotPassword } from "@/app/actions/auth";
import { Alert, Field, SubmitButton } from "@/components/form";

export default function ForgotPasswordPage() {
  const [state, action] = useActionState(forgotPassword, undefined);

  return (
    <>
      <title>Forgot password</title>
      <h1 className="text-xl font-semibold text-slate-900">Reset your password</h1>
      <p className="mt-1 text-sm text-slate-500">Enter your email and we&apos;ll send you a reset link.</p>

      {state?.ok ? (
        <div className="mt-6 space-y-4">
          <Alert tone="success">{state.message}</Alert>
          {state.devLink && (
            <Alert tone="info">
              <span className="font-medium">Dev mode:</span> no email provider is configured.{" "}
              <a href={state.devLink} className="font-medium underline">
                Open reset link
              </a>
            </Alert>
          )}
          <Link href="/login" className="block text-center text-sm font-medium text-indigo-600 hover:text-indigo-500">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form action={action} className="mt-6 space-y-4">
          <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.fields?.email} error={state?.errors?.email} />
          <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
          <Link href="/login" className="block text-center text-sm font-medium text-indigo-600 hover:text-indigo-500">
            Back to sign in
          </Link>
        </form>
      )}
    </>
  );
}
