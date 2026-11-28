import 'server-only';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import type { PdfItem } from '@/lib/domain/statements';

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v == null) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellValue(v.result as ExcelJS.CellValue);
    if ('text' in v) return (v as { text: string }).text;
    if ('error' in v) return '';
  }
  return v;
}

/** Reads the first sheet of an .xlsx or a .csv file into rows of cells. */
export async function readSheet(file: File): Promise<unknown[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const text = await file.text();
    const res = Papa.parse<string[]>(text, { skipEmptyLines: false });
    return res.data;
  }
  if (name.endsWith('.xls')) {
    throw new Error('Old .xls files are not supported. Open the file in Excel and save it as .xlsx or .csv.');
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('The workbook has no sheets');
  const rows: unknown[][] = [];
  ws.eachRow({ includeEmpty: true }, (row) => {
    const vals = (row.values as ExcelJS.CellValue[]).slice(1);
    rows.push(vals.map(cellValue));
  });
  return rows;
}

/** Extracts positioned text from every page of a PDF (supports password-protected statements). */
export async function readPdfItems(file: File, password?: string): Promise<PdfItem[][]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      password: password || undefined,
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
    }).promise;
  } catch (e) {
    const err = e as { name?: string };
    if (err?.name === 'PasswordException') {
      throw new Error(password ? 'The PDF password is incorrect' : 'This PDF is password-protected; enter its password');
    }
    throw new Error('Could not open the PDF');
  }
  const pages: PdfItem[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .filter((i): i is typeof i & { str: string; transform: number[] } => 'str' in i && !!i.str.trim())
        .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5] })),
    );
  }
  await doc.destroy();
  return pages;
}
