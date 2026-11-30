// LeetCode activity report: for any range of days, whether each student made
// at least one LeetCode submission that day. No server-only imports.
import ExcelJS from "exceljs";
import { BORDER, COLORS, fill, generatedAt, headerRow, niceDay, noteRow, titleRows } from "./xlsx-style";

/** Longest range one report covers (one column per day). */
export const MAX_REPORT_DAYS = 92;

export type ActivityStudent = {
  id: string;
  name: string;
  email: string | null;
  squad_number: string;
  university_name: string | null;
};
export type ActivityCard = { username: string | null; activity_days: Record<string, number> };

export const addDays = (day: string, delta: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
};
export const isDay = (value: string | null): value is string =>
  Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)));

/** Every day from `from` to `to` inclusive (capped at MAX_REPORT_DAYS). */
export function daysBetween(from: string, to: string) {
  const [low, high] = from <= to ? [from, to] : [to, from];
  const days: string[] = [];
  for (let day = low; day <= high && days.length < MAX_REPORT_DAYS; day = addDays(day, 1)) days.push(day);
  return days;
}

export function buildLeetCodeReport(options: {
  students: ActivityStudent[];
  cards: Map<string, ActivityCard>;
  days: string[];
  today: string;
  scopeLabel: string;
}) {
  const { students, cards, days, today, scopeLabel } = options;
  const multiUniversity = new Set(students.map((student) => student.university_name ?? "")).size > 1;
  const sorted = [...students].sort(
    (a, b) =>
      (a.university_name ?? "").localeCompare(b.university_name ?? "") ||
      a.squad_number.localeCompare(b.squad_number, undefined, { numeric: true }) ||
      a.name.localeCompare(b.name),
  );

  const book = new ExcelJS.Workbook();
  book.creator = "Dojo Belt Analyzer";
  book.created = new Date();
  const sheet = book.addWorksheet("LeetCode activity", {
    views: [{ state: "frozen", xSplit: 2, ySplit: 4 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const lead = ["Sno.", "Student", "Batch", ...(multiUniversity ? ["University"] : []), "Kalvium email", "LeetCode"];
  const first = lead.length; // last lead column
  const tail = ["Active days", "Inactive days", "Activity %", "Submissions", "Inactive on"];
  const columns = first + days.length + tail.length;
  const range = days.length
    ? `${niceDay(days[0], { day: "numeric", month: "short", year: "numeric" })} – ${niceDay(days[days.length - 1], { day: "numeric", month: "short", year: "numeric" })}`
    : "";
  titleRows(
    sheet,
    columns,
    `LeetCode activity · ${scopeLabel} · ${range}`,
    `${days.length} day${days.length === 1 ? "" : "s"} · Active = at least one LeetCode submission that day (12 am – 12 am IST) · ✓ n = submissions · generated ${generatedAt()} IST`,
  );
  headerRow(
    sheet,
    4,
    [...lead, ...days.map((day) => niceDay(day, { weekday: "short" }) + "\n" + niceDay(day, { day: "numeric", month: "short" })), ...tail],
    {
      accent: (column) => column > first && column <= first + days.length,
      center: (column) => column === 1 || column > first,
    },
  );

  const counted = days.filter((day) => day <= today);
  let rowNumber = 5;
  const totals = { inactiveStudents: 0, unlinked: 0, perfect: 0 };
  sorted.forEach((student, index) => {
    const card = cards.get(student.id);
    const row = sheet.getRow(rowNumber++);
    const base = [index + 1, student.name.replace(/\s+/g, " ").trim(), student.squad_number, ...(multiUniversity ? [student.university_name ?? ""] : []), student.email ?? ""];
    if (!card?.username) {
      totals.unlinked += 1;
      row.values = [...base, "Not linked", ...days.map(() => "—"), "—", "—", "—", "—", "LeetCode not linked"];
    } else {
      const active = (day: string) => (card.activity_days[day] ?? 0) > 0;
      const inactive = counted.filter((day) => !active(day));
      if (inactive.length) totals.inactiveStudents += 1;
      else if (counted.length) totals.perfect += 1;
      row.values = [
        ...base,
        card.username,
        ...days.map((day) => (day > today ? "" : active(day) ? `✓ ${card.activity_days[day]}` : "✗")),
        counted.length - inactive.length,
        inactive.length,
        counted.length ? (counted.length - inactive.length) / counted.length : 0,
        counted.reduce((sum, day) => sum + (card.activity_days[day] ?? 0), 0),
        inactive.length
          ? inactive.length > 14
            ? `${inactive.length} days`
            : inactive.map((day) => niceDay(day, { weekday: "short", day: "numeric", month: "short" })).join(", ")
          : "Active every day",
      ];
    }
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cell.border = BORDER;
      const center = column === 1 || (column > first && column < columns);
      cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", indent: center ? 0 : 1, wrapText: column === columns };
      if (index % 2 === 1) cell.fill = fill(COLORS.zebra);
      if (column > first && column <= first + days.length) {
        const value = String(cell.value ?? "");
        if (value.startsWith("✓")) {
          cell.fill = fill(COLORS.greenBg);
          cell.font = { bold: true, color: { argb: COLORS.green } };
        } else if (value === "✗") {
          cell.fill = fill(COLORS.redBg);
          cell.font = { bold: true, color: { argb: COLORS.redText } };
        }
      }
    });
    row.getCell(2).font = { bold: true };
    row.getCell(first - 1).font = { color: { argb: COLORS.muted } };
    if (!card?.username) row.getCell(first).font = { italic: true, color: { argb: COLORS.faint } };
    const percent = row.getCell(first + days.length + 3);
    if (typeof percent.value === "number") {
      percent.numFmt = "0%";
      percent.font = { bold: true, color: { argb: percent.value >= 0.8 ? COLORS.green : percent.value < 0.5 ? COLORS.redText : COLORS.ink } };
    }
    const inactiveCell = row.getCell(first + days.length + 2);
    if (Number(inactiveCell.value) > 0) inactiveCell.font = { bold: true, color: { argb: COLORS.redText } };
  });

  noteRow(
    sheet,
    rowNumber + 1,
    columns,
    `${students.length} students · ${totals.perfect} active every day · ${totals.inactiveStudents} missed at least one day · ${totals.unlinked} without LeetCode linked`,
  );

  for (let column = 1; column <= columns; column++) {
    const width =
      column === 1 ? 6 : column === 2 ? 26 : column === 3 ? 8 : column <= first ? (lead[column - 1] === "University" ? 20 : lead[column - 1] === "LeetCode" ? 18 : 34) : column <= first + days.length ? 9 : column === columns ? 40 : 12;
    sheet.getColumn(column).width = width;
  }
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columns } };
  return book;
}
