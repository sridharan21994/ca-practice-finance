import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildWorkbook, xDate } from '@/lib/server/xlsx';

describe('excel export', () => {
  it('writes sheets that Excel can read back', async () => {
    const buf = await buildWorkbook([{ name: 'Dues', columns: [{ header: 'Client', key: 'c' }, { header: 'Date', key: 'd', date: true }, { header: 'Amount', key: 'a', money: true }], rows: [{ c: 'Sample', d: xDate('2026-11-28'), a: 1500.5 }] }]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet('Dues')!;
    expect(ws.getRow(1).getCell(1).value).toBe('Client');
    expect(ws.getRow(2).getCell(3).value).toBe(1500.5);
    expect((ws.getRow(2).getCell(2).value as Date).toISOString().slice(0, 10)).toBe('2026-11-28');
  });
});
