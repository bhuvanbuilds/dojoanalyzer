// Student details: everything we hold on each student in one row — contact,
// batch, languages, latest belts, LeetCode stats and profile links. No
// server-only imports, so scripts can build it too.
import ExcelJS from "exceljs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BORDER, COLORS, fill, generatedAt, headerRow, noteRow, titleRows } from "./xlsx-style";
import { BELT_LANGUAGES, type DojoStudent } from "./dojo-report";

const LABEL: Record<string, string> = { python: "Python", java: "Java", nodejs: "Node.js", cpp: "C++" };
const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;
const chunks = <T,>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, index * size + size));

export type DetailRow = Record<string, string | number>;

/** The rows (also used for CSV). Columns are in display order. */
export async function studentDetailRows(db: SupabaseClient, students: DojoStudent[], academicYear: number | null) {
  const ids = students.map((student) => student.id);
  const info = new Map<string, { personal_email: string | null; primary_language: string | null; secondary_language: string | null }>();
  const leetcode = new Map<string, Record<string, unknown>>();
  const links = new Map<string, Record<string, string | null>>();
  const belts = new Map<string, { week: number; levels: Record<string, number> }>();
  for (const part of chunks(ids, 150)) {
    const [a, b, c] = await Promise.all([
      db.from("students").select("id, personal_email, primary_language, secondary_language").in("id", part),
      db.from("leetcode_accounts").select("student_id, username, total_solved, easy_solved, medium_solved, hard_solved, streak").in("student_id", part),
      db.from("student_links").select("student_id, github_url, linkedin_url, codechef_url").in("student_id", part),
    ]);
    for (const result of [a, b, c]) if (result.error) throw result.error;
    for (const row of a.data ?? []) info.set(row.id, row);
    for (const row of b.data ?? []) leetcode.set(row.student_id, row);
    for (const row of c.data ?? []) links.set(row.student_id, row);
    for (let from = 0; ; from += 1000) {
      let query = db
        .from("weekly_belt_records")
        .select("student_id, final_belt_levels, weeks!inner(week_number, academic_year)")
        .in("student_id", part)
        .order("id")
        .range(from, from + 999);
      if (academicYear) query = query.eq("weeks.academic_year", academicYear);
      const { data, error } = await query;
      if (error) throw error;
      for (const row of data ?? []) {
        const week = one(row.weeks as { week_number: number } | { week_number: number }[]);
        if (!week) continue;
        const current = belts.get(row.student_id);
        const levels = (row.final_belt_levels ?? {}) as Record<string, number>;
        // Belts are never lost: keep the best level per language, report the newest week.
        const merged = Object.fromEntries(
          BELT_LANGUAGES.map((language) => [language, Math.max(Number(levels[language]) || 0, current?.levels[language] ?? 0)]),
        );
        belts.set(row.student_id, { week: Math.max(week.week_number, current?.week ?? 0), levels: merged });
      }
      if (!data || data.length < 1000) break;
    }
  }

  const sorted = [...students].sort(
    (a, b) =>
      (a.university_name ?? "").localeCompare(b.university_name ?? "") ||
      a.squad_number.localeCompare(b.squad_number, undefined, { numeric: true }) ||
      a.name.localeCompare(b.name),
  );
  return sorted.map((student, index): DetailRow => {
    const details = info.get(student.id);
    const lc = leetcode.get(student.id) ?? {};
    const link = links.get(student.id) ?? {};
    const belt = belts.get(student.id);
    const username = typeof lc.username === "string" ? lc.username : "";
    const value = (raw: unknown) => (typeof raw === "number" ? raw : "");
    return {
      "Sno.": index + 1,
      Name: student.name.replace(/\s+/g, " ").trim(),
      "Kalvium mail": student.email ?? "",
      "Personal mail": details?.personal_email ?? "",
      University: student.university_name ?? "",
      Batch: student.squad_number,
      "Primary language": LABEL[details?.primary_language ?? ""] ?? "",
      "Secondary language": LABEL[details?.secondary_language ?? ""] ?? "",
      ...Object.fromEntries(BELT_LANGUAGES.map((language) => [`${LABEL[language]} belt`, belt ? belt.levels[language] : ""])),
      "Total belts": belt ? BELT_LANGUAGES.reduce((sum, language) => sum + belt.levels[language], 0) : "",
      "Belts as of": belt ? `Week ${belt.week}` : "",
      "LeetCode username": username,
      "LeetCode link": username ? `https://leetcode.com/u/${username}/` : "",
      "LeetCode solved": value(lc.total_solved),
      Easy: value(lc.easy_solved),
      Medium: value(lc.medium_solved),
      Hard: value(lc.hard_solved),
      "LeetCode streak": value(lc.streak),
      GitHub: link.github_url ?? "",
      LinkedIn: link.linkedin_url ?? "",
      CodeChef: link.codechef_url ?? "",
    };
  });
}

export function detailsCsv(rows: DetailRow[]) {
  if (!rows.length) return "﻿";
  const columns = Object.keys(rows[0]);
  const quote = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return "﻿" + [columns.join(","), ...rows.map((row) => columns.map((column) => quote(String(row[column] ?? ""))).join(","))].join("\r\n");
}

export function detailsWorkbook(rows: DetailRow[], scopeLabel: string, options: { sheetPerBatch?: boolean } = {}) {
  const book = new ExcelJS.Workbook();
  book.creator = "Dojo Belt Analyzer";
  book.created = new Date();
  writeSheet(book, options.sheetPerBatch ? "All students" : "Student details", `Student details · ${scopeLabel}`, rows);
  if (options.sheetPerBatch) {
    const batches = new Map<string, DetailRow[]>();
    for (const row of rows) {
      const key = `${row.University}|${row.Batch}`;
      batches.set(key, [...(batches.get(key) ?? []), row]);
    }
    const multi = new Set(rows.map((row) => row.University)).size > 1;
    const used = new Set<string>();
    for (const list of batches.values()) {
      const university = String(list[0].University ?? "");
            let name = (multi ? `${(university).replace(/[\/?*[\]:]/g, "") || "University"} ${list[0].Batch}` : `Batch ${list[0].Batch}`).slice(0, 31);
      for (let n = 2; used.has(name); n++) name = `${name.slice(0, 27)} (${n})`;
      used.add(name);
      writeSheet(
        book,
        name,
        `Student details · ${university ? `${university} · ` : ""}Batch ${list[0].Batch}`,
        list.map((row, index) => ({ ...row, "Sno.": index + 1 })),
      );
    }
  }
  return book;
}

function writeSheet(book: ExcelJS.Workbook, sheetName: string, title: string, rows: DetailRow[]) {
  const sheet = book.addWorksheet(sheetName, {
    views: [{ state: "frozen", xSplit: 2, ySplit: 4 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const columns = rows.length ? Object.keys(rows[0]) : ["Sno.", "Name"];
  const linkColumns = new Set(["LeetCode link", "GitHub", "LinkedIn", "CodeChef"]);
  const beltColumns = new Set(columns.filter((column) => column.endsWith(" belt") || column === "Total belts"));
  titleRows(sheet, columns.length, title, `${rows.length} students · latest belts, LeetCode and profile links · generated ${generatedAt()} IST`);
  headerRow(sheet, 4, columns, {
    accent: (column) => beltColumns.has(columns[column - 1]),
    center: (column) => typeof rows[0]?.[columns[column - 1]] === "number" || beltColumns.has(columns[column - 1]) || columns[column - 1] === "Batch",
  });
  rows.forEach((data, index) => {
    const row = sheet.getRow(index + 5);
    row.values = columns.map((column) => data[column]);
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      const name = columns[column - 1];
      cell.border = BORDER;
      const center = typeof data[name] === "number" || beltColumns.has(name) || name === "Batch";
      cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", indent: center ? 0 : 1 };
      if (index % 2 === 1) cell.fill = fill(COLORS.zebra);
      if (linkColumns.has(name) && data[name]) {
        cell.value = { text: String(data[name]), hyperlink: String(data[name]) };
        cell.font = { color: { argb: "FF0563C1" }, underline: true };
      } else if (data[name] === "") {
        cell.value = "—";
        cell.font = { color: { argb: COLORS.faint } };
      }
    });
    row.getCell(2).font = { bold: true };
  });
  const missing = (column: string) => rows.filter((row) => !row[column]).length;
  noteRow(
    sheet,
    rows.length + 6,
    columns.length,
    `${rows.length} students · missing: ${missing("LeetCode username")} LeetCode, ${missing("GitHub")} GitHub, ${missing("LinkedIn")} LinkedIn, ${missing("Primary language")} primary language`,
  );
  columns.forEach((column, index) => {
    sheet.getColumn(index + 1).width =
      column === "Sno." ? 6 : column === "Name" ? 26 : column.includes("mail") ? 34 : linkColumns.has(column) ? 38 : column === "University" ? 22 : column.endsWith("belt") || ["Easy", "Medium", "Hard", "Batch"].includes(column) ? 9 : 14;
  });
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columns.length } };
}
