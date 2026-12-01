import { Suspense } from "react";
import type { Metadata } from "next";
import { ResetPasswordForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="text-xl font-semibold text-slate-900">Choose a new password</h1>
      <p className="mt-1 text-sm text-slate-500">You&apos;ll be signed out of all devices afterwards.</p>
      <div className="mt-6">
        <Suspense>
          <ResetPasswordForm />
        </Suspense>
      </div>
    </>
  );
}
