import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';

const NAV: { section: string; items: { href: string; label: string; admin?: boolean }[] }[] = [
  { section: 'Overview', items: [{ href: '/', label: 'Dashboard' }] },
  {
    section: 'Billing',
    items: [
      { href: '/clients', label: 'Clients' },
      { href: '/billing', label: 'Generate invoices' },
      { href: '/invoices', label: 'Invoice register' },
      { href: '/due', label: 'Due invoices' },
    ],
  },
  {
    section: 'Bank',
    items: [
      { href: '/bank', label: 'Reconcile' },
      { href: '/bank/import', label: 'Import statement' },
      { href: '/bank/accounts', label: 'Bank accounts' },
      { href: '/mappings', label: 'Mappings' },
      { href: '/tds', label: 'TDS / 26AS' },
    ],
  },
  {
    section: 'Expenses & reports',
    items: [
      { href: '/expenses', label: 'Expenses', admin: true },
      { href: '/employees', label: 'Employees & salary', admin: true },
      { href: '/recurring', label: 'Recurring expenses', admin: true },
      { href: '/cashflow', label: 'Cash flow', admin: true },
      { href: '/forecast', label: 'Forecast', admin: true },
    ],
  },
  {
    section: 'Admin',
    items: [
      { href: '/settings', label: 'Settings', admin: true },
      { href: '/users', label: 'Users', admin: true },
      { href: '/import', label: 'Import PracticeFlow', admin: true },
    ],
  },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  return (
    <div className="flex min-h-screen">
      <aside className="no-print w-56 shrink-0 border-r border-slate-200 bg-white">
        <div className="px-4 py-4">
          <div className="text-base font-semibold text-brand">Practice Finance</div>
          <div className="mt-0.5 truncate text-xs text-slate-500">{s.name} · {s.role}</div>
        </div>
        <nav className="space-y-4 px-2 pb-6 text-sm">
          {NAV.map((g) => {
            const items = g.items.filter((i) => !i.admin || s.role === 'admin');
            if (!items.length) return null;
            return (
              <div key={g.section}>
                <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-slate-400">{g.section}</div>
                {items.map((i) => (
                  <Link key={i.href} href={i.href} className="block rounded px-2 py-1.5 text-slate-700 hover:bg-brand-light hover:text-brand-dark">
                    {i.label}
                  </Link>
                ))}
              </div>
            );
          })}
          <form action="/auth/signout" method="post" className="px-2">
            <button className="text-slate-500 hover:text-slate-800">Sign out</button>
          </form>
        </nav>
      </aside>
      <main className="min-w-0 flex-1 p-6">{children}</main>
    </div>
  );
}
