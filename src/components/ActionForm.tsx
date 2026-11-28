'use client';
import { useActionState, useEffect, useRef, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

export interface Result { ok: boolean; message: string; data?: unknown }
type Action = (prev: Result | null, fd: FormData) => Promise<Result>;

export function Submit({ children, className = '', confirm: confirmText, variant = 'primary' }: {
  children: ReactNode; className?: string; confirm?: string; variant?: 'primary' | 'secondary' | 'danger';
}) {
  const { pending } = useFormStatus();
  const styles = {
    primary: 'bg-brand text-white hover:bg-brand-dark',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50',
    danger: 'bg-red-600 text-white hover:bg-red-700',
  }[variant];
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => { if (confirmText && !window.confirm(confirmText)) e.preventDefault(); }}
      className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${styles} ${className}`}
    >
      {pending ? 'Working…' : children}
    </button>
  );
}

/** A form bound to a server action that shows the action's success or error message. */
export function ActionForm({ action, children, className = '', resetOnSuccess = false, inline = false }: {
  action: Action; children: ReactNode; className?: string; resetOnSuccess?: boolean; inline?: boolean;
}) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && resetOnSuccess) ref.current?.reset(); }, [state, resetOnSuccess]);
  return (
    <form ref={ref} action={formAction} className={className}>
      {children}
      {state && (
        <p className={`${inline ? 'inline ml-2' : 'mt-2'} text-sm ${state.ok ? 'text-emerald-700' : 'text-red-700'}`} role="status">
          {state.message}
        </p>
      )}
    </form>
  );
}
