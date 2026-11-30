// Shared look for the Excel exports: a dark title band, a muted subtitle,
// red/charcoal headers, light borders and zebra rows. No server-only imports,
// so scripts can build the same workbooks.
import type ExcelJS from "exceljs";

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const COLORS = {
  ink: "FF18181B",
  charcoal: "FF27272A",
  red: "FFEF3837",
  muted: "FF71717A",
  line: "FFE4E4E7",
  zebra: "FFFAFAFA",
  greenBg: "FFDCFCE7",
  green: "FF15803D",
  redBg: "FFFEE2E2",
  redText: "FFB91C1C",
  amberBg: "FFFEF3C7",
  white: "FFFFFFFF",
  faint: "FFA1A1AA",
};

export const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

export const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: COLORS.line } },
  bottom: { style: "thin", color: { argb: COLORS.line } },
  left: { style: "thin", color: { argb: COLORS.line } },
  right: { style: "thin", color: { argb: COLORS.line } },
};

/** "28 Nov 2026, 4:05 pm" in IST. */
export const generatedAt = () =>
  new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** "Mon, 10 Nov 2026" (or any other format) for a YYYY-MM-DD day. */
export const niceDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric" },
) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });

/** Title band (row 1) and subtitle (row 2) across `columns` columns. */
export function titleRows(sheet: ExcelJS.Worksheet, columns: number, title: string, subtitle: string) {
  sheet.mergeCells(1, 1, 1, columns);
  const top = sheet.getCell(1, 1);
  top.value = title;
  top.font = { bold: true, size: 15, color: { argb: COLORS.white } };
  top.fill = fill(COLORS.ink);
  top.alignment = { vertical: "middle", indent: 1 };
  sheet.getRow(1).height = 30;
  sheet.mergeCells(2, 1, 2, columns);
  const sub = sheet.getCell(2, 1);
  sub.value = subtitle;
  sub.font = { italic: true, size: 10, color: { argb: COLORS.muted } };
  sub.alignment = { indent: 1, vertical: "middle", wrapText: true };
  sheet.getRow(2).height = 20;
}

/** A header row; `accent(column)` picks which columns get the red fill. */
export function headerRow(
  sheet: ExcelJS.Worksheet,
  rowNumber: number,
  values: string[],
  options: { accent?: (column: number) => boolean; center?: (column: number) => boolean } = {},
) {
  const row = sheet.getRow(rowNumber);
  row.values = values;
  row.height = 34;
  row.eachCell((cell, column) => {
    cell.font = { bold: true, color: { argb: COLORS.white } };
    cell.fill = fill(options.accent?.(column) ? COLORS.red : COLORS.charcoal);
    const center = options.center?.(column) ?? false;
    cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", wrapText: true, indent: center ? 0 : 1 };
    cell.border = BORDER;
  });
  return row;
}

/** A highlighted one-line note across the sheet (summaries, footers). */
export function noteRow(sheet: ExcelJS.Worksheet, rowNumber: number, columns: number, text: string) {
  const row = sheet.getRow(rowNumber);
  row.values = [text];
  sheet.mergeCells(rowNumber, 1, rowNumber, columns);
  row.getCell(1).font = { bold: true, color: { argb: COLORS.ink } };
  row.getCell(1).fill = fill(COLORS.amberBg);
  row.getCell(1).alignment = { indent: 1, vertical: "middle" };
  row.height = 22;
}

/** Safe file name part: letters, digits, spaces, dots and dashes. */
export const fileSafe = (value: string) => value.replace(/[^A-Za-z0-9 .\-]+/g, " ").replace(/\s+/g, " ").trim();
