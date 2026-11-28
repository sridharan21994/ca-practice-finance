import 'server-only';
import { revalidatePath } from 'next/cache';

export interface ActionResult { ok: boolean; message: string; data?: unknown }

/**
 * Wraps a server action body so database and validation errors come back as a message
 * instead of crashing the page, and refreshes the given paths on success.
 */
export async function run(paths: string[], fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const message = (await fn()) || 'Saved';
    paths.forEach((p) => revalidatePath(p, 'layout'));
    return { ok: true, message };
  } catch (e) {
    const err = e as Error & { digest?: string };
    if (err?.digest?.startsWith('NEXT_REDIRECT')) throw e;
    return { ok: false, message: err?.message || 'Something went wrong' };
  }
}

export const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
export const optStr = (fd: FormData, k: string) => str(fd, k) || null;
export const num = (fd: FormData, k: string) => {
  const v = Number(str(fd, k).replace(/,/g, ''));
  if (!Number.isFinite(v)) throw new Error(`${k.replace(/_/g, ' ')} must be a number`);
  return v;
};
export const optNum = (fd: FormData, k: string) => (str(fd, k) ? num(fd, k) : null);
export const optId = (fd: FormData, k: string) => (str(fd, k) ? Number(str(fd, k)) : null);
export const bool = (fd: FormData, k: string) => fd.get(k) === 'on' || fd.get(k) === 'true';
