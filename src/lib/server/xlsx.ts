import 'server-only';
import ExcelJS from 'exceljs';

export interface SheetSpec {
  name: string;
  columns: { header: string; key: string; width?: number; money?: boolean; date?: boolean }[];
  rows: Record<string, unknown>[];
}

/** Builds an .xlsx with a bold, frozen header row and ₹ number format on money columns. */
export async function buildWorkbook(sheets: SheetSpec[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Practice Finance';
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    ws.columns = s.columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? Math.max(12, c.header.length + 2) }));
    s.rows.forEach((r) => ws.addRow(r));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    s.columns.forEach((c, i) => {
      if (c.money) ws.getColumn(i + 1).numFmt = '#,##,##0.00';
      if (c.date) ws.getColumn(i + 1).numFmt = 'dd-mm-yyyy';
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** ISO date string -> Date for Excel (UTC midnight so the day never shifts). */
export const xDate = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`) : null);
