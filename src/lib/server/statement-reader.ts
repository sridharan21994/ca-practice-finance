import 'server-only';
import { readPdfItems, readSheet } from './files';
import {
  parseGenericPdf, parseIciciPdf, parseTabular, verifyBalanceChain, orderOldestFirst,
  type ParseResult, type ParsedTxn, type PdfItem,
} from '@/lib/domain/statements';
import { parseStatementDate } from '@/lib/domain/dates';
import { round2 } from '@/lib/domain/money';

/**
 * Reads a bank statement in any supported format. PDFs try the ICICI layout, then the
 * generic column reader, then (only if an API key is configured) an AI extraction whose
 * rows must still reconcile with the running balance before they are accepted.
 */
export async function readStatement(file: File, password?: string): Promise<ParseResult> {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.pdf')) return parseTabular(await readSheet(file));

  const pages = await readPdfItems(file, password);
  if (!pages.some((p) => p.length)) {
    throw new Error('This PDF has no text layer (it is probably a scan). Download the statement as Excel or CSV instead.');
  }
  const errors: string[] = [];
  for (const parse of [parseIciciPdf, parseGenericPdf]) {
    try {
      const r = parse(pages);
      if (r.txns.length) return r;
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      return await aiExtract(pages);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  throw new Error(`Could not read this PDF layout. ${errors.at(-1) ?? ''} Try the Excel or CSV download from the bank.`);
}

function pageText(items: PdfItem[]): string {
  const lines: { y: number; parts: PdfItem[] }[] = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const l = lines.find((ln) => Math.abs(ln.y - it.y) < 2.5);
    if (l) l.parts.push(it); else lines.push({ y: it.y, parts: [it] });
  }
  return lines.map((l) => l.parts.sort((a, b) => a.x - b.x).map((p) => p.str.trim()).join('  ')).join('\n');
}

async function aiExtract(pages: PdfItem[][]): Promise<ParseResult> {
  const txns: ParsedTxn[] = [];
  for (let i = 0; i < pages.length; i += 5) {
    const text = pages.slice(i, i + 5).map(pageText).join('\n\n--- page ---\n\n');
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY!,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
        max_tokens: 16000,
        messages: [{
          role: 'user',
          content: `Extract every transaction row from this Indian bank statement text. Reply with only a JSON array, oldest first, of objects {"date":"YYYY-MM-DD","narration":string,"debit":number|null,"credit":number|null,"balance":number|null,"reference":string|null}. Join narration lines that wrap. Skip opening/closing balance lines and totals. Dates are day-first.\n\n${text}`,
        }],
      }),
    });
    if (!res.ok) throw new Error(`AI extraction failed (${res.status})`);
    const body = await res.json();
    const raw = String(body?.content?.[0]?.text ?? '').replace(/^```(json)?|```$/g, '').trim();
    const rows = JSON.parse(raw) as { date: string; narration: string; debit: number | null; credit: number | null; balance: number | null; reference: string | null }[];
    for (const r of rows) {
      const date = parseStatementDate(r.date);
      const amount = round2((Number(r.credit) || 0) - (Number(r.debit) || 0));
      if (!date || !amount) continue;
      txns.push({ date, narration: String(r.narration ?? '').trim() || '(no narration)', amount, balance: r.balance == null ? null : round2(Number(r.balance)), reference: r.reference || null });
    }
  }
  const ordered = orderOldestFirst(txns);
  if (!verifyBalanceChain(ordered).ok) throw new Error('AI-extracted rows did not reconcile with the running balance, so they were rejected');
  return { parser: 'ai-pdf', txns: ordered, balanceVerified: true, warnings: ['Read with AI extraction; every row was checked against the running balance'] };
}
