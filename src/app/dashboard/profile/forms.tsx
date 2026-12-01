"use client";

import { useActionState, useEffect, useRef } from "react";
import { changePassword, updateProfile } from "@/app/actions/account";
import { Alert, Field, SubmitButton } from "@/components/form";

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const [state, action] = useActionState(updateProfile, undefined);
  return (
    <form action={action} className="space-y-4">
      {state?.message && <Alert tone={state.ok ? "success" : "error"}>{state.message}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" name="name" defaultValue={name} required error={state?.errors?.name} />
        <Field label="Email" name="email" value={email} disabled readOnly />
      </div>
      <div className="sm:w-40">
        <SubmitButton pendingText="Saving…">Save changes</SubmitButton>
      </div>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action] = useActionState(changePassword, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  return (
    <form ref={ref} action={action} className="space-y-4">
      {state?.message && <Alert tone={state.ok ? "success" : "error"}>{state.message}</Alert>}
      <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required error={state?.errors?.currentPassword} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New password" name="newPassword" type="password" autoComplete="new-password" required error={state?.errors?.newPassword} />
        <Field
          label="Confirm new password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          error={state?.errors?.confirmPassword}
        />
      </div>
      <div className="sm:w-48">
        <SubmitButton pendingText="Updating…">Update password</SubmitButton>
      </div>
    </form>
  );
}
