import { requireAdmin } from '@/lib/supabase/server';
import { Card, LinkButton, Notice, PageHeader } from '@/components/ui';
import { ClientImport } from './ClientImport';

export default async function ClientImportPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="Import clients from Excel" actions={<LinkButton href="/api/export/client-template">Download template</LinkButton>} />
      <Notice>
        Fill one row per client in the template. <b>Client Name</b> is required. Add a service by filling Service, Billing (Monthly, Quarterly, Yearly or One-time),
        Fee per Cycle and First Billing Month (e.g. 2026-10). Clients whose name already exists are skipped, so the file can be re-used safely.
      </Notice>
      <Card><ClientImport /></Card>
    </>
  );
}
