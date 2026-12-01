"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

/** Submit button that asks for confirmation and shows a pending state. */
export function ConfirmButton({
  children,
  confirm,
  className,
  pendingText = "Working…",
}: {
  children: ReactNode;
  confirm?: string;
  className?: string;
  pendingText?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={className}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {pending ? pendingText : children}
    </button>
  );
}
