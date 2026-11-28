import { requireAdmin } from '@/lib/supabase/server';
import { Card, Notice, PageHeader } from '@/components/ui';
import { ActionForm, Submit } from '@/components/ActionForm';
import { previewImport, runImport } from './actions';

export default async function ImportPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="Import from PracticeFlow" subtitle="Brings the prototype's data across so nothing is typed twice." />
      <Notice>
        In PracticeFlow, open <b>Backup → Export JSON backup</b>. Clients, services, mappings, bank rows and cash/TDS receipts are imported as they are.
        Invoices arrive as <b>drafts</b>, because PracticeFlow never gave them legal numbers. Set the invoice series in Settings first, then issue them from Generate invoices.
        Bank receipts are re-applied to the oldest dues once the drafts are issued.
      </Notice>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="1. Check the file">
          <ActionForm action={previewImport}>
            <input type="file" name="backup" accept=".json,application/json" required className="text-sm" />
            <div className="mt-2"><Submit variant="secondary">Preview</Submit></div>
          </ActionForm>
        </Card>
        <Card title="2. Import">
          <ActionForm action={runImport}>
            <input type="file" name="backup" accept=".json,application/json" required className="text-sm" />
            <div className="mt-2"><Submit confirm="Import this backup? It can only be done once.">Import</Submit></div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
