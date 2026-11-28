import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/supabase/server';

/** Redirects to a short-lived download link for an imported statement's original file. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  const { data: imp } = await s.db.from('statement_imports').select('file_path, file_name').eq('id', Number((await params).id)).maybeSingle();
  if (!imp?.file_path) return NextResponse.json({ error: 'Original file not stored' }, { status: 404 });
  const { data } = await s.db.storage.from('statements').createSignedUrl(imp.file_path, 120, { download: imp.file_name });
  if (!data?.signedUrl) return NextResponse.json({ error: 'Could not create a download link' }, { status: 500 });
  return NextResponse.redirect(data.signedUrl);
}
