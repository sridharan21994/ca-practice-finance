import Link from 'next/link';
import { requireSession } from '@/lib/supabase/server';

const NAV: { section: string; items: { href: string; label: string; admin?: boolean }[] }[] = [
  { section: 'Overview', items: [{ href: '/', label: 'Dashboard' }] },
  {
    section: 'Billing',
    items: [
      { href: '/clients', label: 'Clients' },
      { href: '/billing', label: 'Generate invoices', admin: true },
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
      { href: '/pnl', label: 'Profit & loss', admin: true },
      { href: '/forecast', label: 'Forecast', admin: true },
    ],
  },
  {
    section: 'Admin',
    items: [
      { href: '/settings', label: 'Settings', admin: true },
      { href: '/categories', label: 'Categories & vendors', admin: true },
      { href: '/users', label: 'Users', admin: true },
      { href: '/audit', label: 'Audit log', admin: true },
      { href: '/clients/import', label: 'Import clients (Excel)', admin: true },
      { href: '/import', label: 'Import PracticeFlow', admin: true },
    ],
  },
];

function Nav({ role }: { role: string }) {
  return (
    <nav className="space-y-4 px-2 pb-6 text-sm">
      {NAV.map((g) => {
        const items = g.items.filter((i) => !i.admin || role === 'admin');
        if (!items.length) return null;
        return (
          <div key={g.section}>
            <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-slate-400">{g.section}</div>
            {items.map((i) => (
              <Link key={i.href} href={i.href} className="block rounded px-2 py-1.5 text-slate-700 hover:bg-brand-light hover:text-brand-dark">{i.label}</Link>
            ))}
          </div>
        );
      })}
      <form action="/auth/signout" method="post" className="px-2">
        <button className="text-slate-500 hover:text-slate-800">Sign out</button>
      </form>
    </nav>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  return (
    <div className="min-h-screen md:flex">
      {/* Phones: a top bar with a collapsible menu. */}
      <details className="no-print sticky top-0 z-20 border-b border-slate-200 bg-white md:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
          <span className="font-semibold text-brand">Practice Finance</span>
          <span className="rounded border border-slate-300 px-2 py-0.5 text-sm text-slate-600">Menu</span>
        </summary>
        <div className="max-h-[75vh] overflow-y-auto">
          <div className="px-4 pb-2 text-xs text-slate-500">{s.name} · {s.role}</div>
          <Nav role={s.role} />
        </div>
      </details>
      <aside className="no-print hidden w-56 shrink-0 border-r border-slate-200 bg-white md:block">
        <div className="px-4 py-4">
          <div className="text-base font-semibold text-brand">Practice Finance</div>
          <div className="mt-0.5 truncate text-xs text-slate-500">{s.name} · {s.role}</div>
        </div>
        <Nav role={s.role} />
      </aside>
      <main className="min-w-0 flex-1 p-3 md:p-6">{children}</main>
    </div>
  );
}
