import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

export async function supabaseServer() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => {
          try {
            toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component: the middleware refreshes the session instead.
          }
        },
      },
    },
  );
}

export type Role = 'admin' | 'staff' | 'pending';

export interface Session {
  db: Awaited<ReturnType<typeof supabaseServer>>;
  userId: string;
  email: string;
  role: Role;
  name: string;
}

/** Returns the signed-in user's session or redirects to /login. */
export async function requireSession(): Promise<Session> {
  const db = await supabaseServer();
  const { data } = await db.auth.getUser();
  if (!data.user) redirect('/login');
  const { data: profile } = await db
    .from('profiles')
    .select('role, full_name')
    .eq('id', data.user.id)
    .single();
  if (!profile || profile.role === 'pending') redirect('/pending');
  return {
    db,
    userId: data.user.id,
    email: data.user.email ?? '',
    role: profile.role as Role,
    name: profile.full_name || data.user.email || '',
  };
}

/** Same as requireSession but only lets the admin through. */
export async function requireAdmin(): Promise<Session> {
  const s = await requireSession();
  if (s.role !== 'admin') redirect('/?denied=1');
  return s;
}

/** Throws with the database message so server actions surface real errors. */
export function must<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? ([] as unknown)) as NonNullable<T>;
}
