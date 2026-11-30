// Dojo belt report (the "dojo template" layout): one row per student with
// their primary belt, secondary belt and every other language they hold belts
// in, as of any week, plus what they gained since any earlier week. A summary
// sheet totals each batch. No server-only imports, so scripts can build it too.
import ExcelJS from "exceljs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BORDER, COLORS, fill, generatedAt, headerRow, niceDay, noteRow, titleRows } from "./xlsx-style";

export const BELT_LANGUAGES = ["python", "java", "nodejs", "cpp"] as const;
type BeltLanguage = (typeof BELT_LANGUAGES)[number];
const LABEL: Record<BeltLanguage, string> = { python: "Python", java: "Java", nodejs: "Node.js", cpp: "C++" };
const asLanguage = (value: unknown): BeltLanguage | null =>
  BELT_LANGUAGES.includes(value as BeltLanguage) ? (value as BeltLanguage) : null;

export type DojoStudent = {
  id: string;
  name: string;
  email: string | null;
  squad_number: string;
  university_name: string | null;
};

/**
 * A point in time: a week number (one university's numbering) or a date
 * (YYYY-MM-DD, compared with each week's start date; works across
 * universities whose week numbers differ).
 */
export type Cutoff = { week: number } | { date: string };

export type DojoReportOptions = {
  students: DojoStudent[];
  /** Belts are shown as of this point (the best level in any week up to it). */
  to: Cutoff;
  /** Gains are counted from this point to `to`. Same as `to` → no gain column. */
  from: Cutoff;
  academicYear: number | null;
  /** "St Joseph University · Squad 183", "All universities", … */
  scopeLabel: string;
  /** Also add one sheet per batch after the all-students sheet. */
  sheetPerBatch?: boolean;
};

type Levels = Record<BeltLanguage, number>;
const ZERO = (): Levels => ({ python: 0, java: 0, nodejs: 0, cpp: 0 });
const total = (levels: Levels) => BELT_LANGUAGES.reduce((sum, language) => sum + levels[language], 0);
const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

const chunks = <T,>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, index * size + size));

/** Week records for these students: student → week number → levels (best so far). */
async function loadLevels(db: SupabaseClient, ids: string[], academicYear: number | null) {
  type Row = {
    student_id: string;
    final_belt_levels: Partial<Levels> | null;
    weeks: { week_number: number; academic_year: number | null; start_date: string | null; end_date: string | null } | Array<{
      week_number: number;
      academic_year: number | null;
      start_date: string | null;
      end_date: string | null;
    }>;
  };
  const rows: Row[] = [];
  for (const part of chunks(ids, 150)) {
    for (let from = 0; ; from += 1000) {
      let query = db
        .from("weekly_belt_records")
        .select("student_id, final_belt_levels, weeks!inner(week_number, academic_year, start_date, end_date)")
        .in("student_id", part)
        .order("id")
        .range(from, from + 999);
      if (academicYear) query = query.eq("weeks.academic_year", academicYear);
      const { data, error } = await query;
      if (error) throw error;
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < 1000) break;
    }
  }
  const byStudent = new Map<string, Map<number, { levels: Levels; start: string | null }>>();
  const weekDates = new Map<number, { start: string | null; end: string | null }>();
  for (const row of rows) {
    const week = one(row.weeks);
    if (!week) continue;
    if (!weekDates.has(week.week_number)) weekDates.set(week.week_number, { start: week.start_date, end: week.end_date });
    const levels = ZERO();
    for (const language of BELT_LANGUAGES) levels[language] = Number(row.final_belt_levels?.[language]) || 0;
    const weeks = byStudent.get(row.student_id) ?? new Map<number, { levels: Levels; start: string | null }>();
    const existing = weeks.get(week.week_number)?.levels;
    // Two records in one week: keep the higher level per language.
    weeks.set(week.week_number, {
      levels: existing ? (Object.fromEntries(BELT_LANGUAGES.map((l) => [l, Math.max(existing[l], levels[l])])) as Levels) : levels,
      start: week.start_date,
    });
    byStudent.set(row.student_id, weeks);
  }
  return { byStudent, weekDates };
}

const within = (cutoff: Cutoff, number: number, start: string | null) =>
  "week" in cutoff ? number <= cutoff.week : Boolean(start) && start! <= cutoff.date;
const sameCutoff = (a: Cutoff, b: Cutoff) =>
  "week" in a && "week" in b ? a.week === b.week : "date" in a && "date" in b ? a.date === b.date : false;
const beforeCutoff = (a: Cutoff, b: Cutoff) =>
  "week" in a && "week" in b ? a.week < b.week : "date" in a && "date" in b ? a.date < b.date : true;

/** Belts held at `cutoff`: the best level reached in any week up to it. */
function levelsAt(weeks: Map<number, { levels: Levels; start: string | null }> | undefined, cutoff: Cutoff): Levels | null {
  if (!weeks) return null;
  let best: Levels | null = null;
  for (const [number, { levels, start }] of weeks) {
    if (!within(cutoff, number, start)) continue;
    best = best ? (Object.fromEntries(BELT_LANGUAGES.map((l) => [l, Math.max(best![l], levels[l])])) as Levels) : { ...levels };
  }
  return best;
}

/** The weeks that have belt records, newest last (for pickers and defaults). */
export async function weeksWithRecords(db: SupabaseClient, universityIds: string[] | null, academicYear: number | null) {
  let query = db.from("weeks").select("week_number, academic_year, start_date, end_date, university_id");
  if (universityIds) query = query.in("university_id", universityIds);
  if (academicYear) query = query.eq("academic_year", academicYear);
  const { data, error } = await query;
  if (error) throw error;
  return [...new Set((data ?? []).map((week) => Number(week.week_number)))].sort((a, b) => a - b);
}

export async function buildDojoReport(db: SupabaseClient, options: DojoReportOptions) {
  const { students, academicYear, scopeLabel } = options;
  const toCut = options.to;
  const fromCut = beforeCutoff(options.from, toCut) ? options.from : toCut;
  const showGain = !sameCutoff(fromCut, toCut);
  const ids = students.map((student) => student.id);

  const languages = new Map<string, { primary: BeltLanguage | null; secondary: BeltLanguage | null }>();
  for (const part of chunks(ids, 150)) {
    const { data, error } = await db.from("students").select("id, primary_language, secondary_language").in("id", part);
    if (error) throw error;
    for (const row of data ?? [])
      languages.set(row.id, { primary: asLanguage(row.primary_language), secondary: asLanguage(row.secondary_language) });
  }
  const { byStudent, weekDates } = await loadLevels(db, ids, academicYear);

  const multiUniversity = new Set(students.map((student) => student.university_name ?? "")).size > 1;
  const sorted = [...students].sort(
    (a, b) =>
      (a.university_name ?? "").localeCompare(b.university_name ?? "") ||
      a.squad_number.localeCompare(b.squad_number, undefined, { numeric: true }) ||
      a.name.localeCompare(b.name),
  );

  type Line = {
    student: DojoStudent;
    end: Levels | null;
    start: Levels | null;
    primary: BeltLanguage | null;
    secondary: BeltLanguage | null;
  };
  const lines: Line[] = sorted.map((student) => {
    const weeks = byStudent.get(student.id);
    const chosen = languages.get(student.id) ?? { primary: null, secondary: null };
    return {
      student,
      end: levelsAt(weeks, toCut),
      start: showGain ? (levelsAt(weeks, fromCut) ?? ZERO()) : null,
      primary: chosen.primary,
      secondary: chosen.secondary === chosen.primary ? null : chosen.secondary,
    };
  });

  /** Belts in the student's primary and secondary languages together. */
  const pairTotal = (line: Line) =>
    (line.primary ? (line.end?.[line.primary] ?? 0) : 0) + (line.secondary ? (line.end?.[line.secondary] ?? 0) : 0);

  const book = new ExcelJS.Workbook();
  book.creator = "Dojo Belt Analyzer";
  book.created = new Date();
  const weekLabel = (cutoff: Cutoff) => {
    if ("date" in cutoff) return `week of ${niceDay(cutoff.date, { day: "numeric", month: "short", year: "numeric" })}`;
    const dates = weekDates.get(cutoff.week);
    return dates?.start
      ? `Week ${cutoff.week} (${niceDay(dates.start, { day: "numeric", month: "short", year: "numeric" })})`
      : `Week ${cutoff.week}`;
  };
  const shortLabel = (cutoff: Cutoff) =>
    "date" in cutoff ? niceDay(cutoff.date, { day: "numeric", month: "short" }) : `Wk ${cutoff.week}`;
  const subtitle =
    `Belts as of ${weekLabel(toCut)}` +
    (showGain ? ` · gained since ${weekLabel(fromCut)}` : "") +
    (academicYear ? ` · academic year ${academicYear}` : "") +
    ` · ${students.length} students · generated ${generatedAt()} IST`;

  // ── One row per student, in the template's layout ───────────────────────────
  // Written once for everyone, then (optionally) once per batch.
  const studentSheet = (sheetName: string, title: string, lines: Line[]) => {
  const multiUniversity = new Set(lines.map((line) => line.student.university_name ?? "")).size > 1;
  const sheet = book.addWorksheet(sheetName, {
    views: [{ state: "frozen", xSplit: 0, ySplit: 4 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const header = [
    "Sno.",
    ...(multiUniversity ? ["UNIVERSITY"] : []),
    "BATCH",
    "NAME OF THE STUDENT",
    "MAIL ADDRESS",
    "PRIMARY BELT",
    "SECONDARY BELT",
    "PRIMARY + SECONDARY TOTAL",
    "OTHER LANGUAGES",
    "TOTAL BELTS",
    ...(showGain ? [`GAINED\n${shortLabel(fromCut)} → ${shortLabel(toCut)}`] : []),
  ];
  const columns = header.length;
  const offset = multiUniversity ? 1 : 0;
  const col = {
    sno: 1,
    batch: 2 + offset,
    name: 3 + offset,
    mail: 4 + offset,
    primary: 5 + offset,
    secondary: 6 + offset,
    pair: 7 + offset,
    other: 8 + offset,
    total: 9 + offset,
    gain: 10 + offset,
  };
  titleRows(sheet, columns, title, subtitle.replace(/\d+ students/, `${lines.length} students`));
  headerRow(sheet, 4, header, {
    accent: (column) => column >= col.primary && column <= col.other,
    center: (column) => column === col.sno || column === col.pair || column >= col.total,
  });

  const belt = (language: BeltLanguage | null, levels: Levels | null) =>
    language ? `${LABEL[language]} : ${levels?.[language] ?? 0}` : "Not set";

  let rowNumber = 5;
  lines.forEach((line, index) => {
    const others = BELT_LANGUAGES.filter(
      (language) => language !== line.primary && language !== line.secondary && (line.end?.[language] ?? 0) > 0,
    );
    const gained = line.end && line.start ? total(line.end) - total(line.start) : 0;
    const row = sheet.getRow(rowNumber++);
    row.values = [
      index + 1,
      ...(multiUniversity ? [line.student.university_name ?? ""] : []),
      line.student.squad_number,
      line.student.name.replace(/\s+/g, " ").trim(),
      line.student.email ?? "",
      belt(line.primary, line.end),
      belt(line.secondary, line.end),
      pairTotal(line),
      others.length ? others.map((language) => `${LABEL[language]} : ${line.end![language]}`).join(", ") : "—",
      line.end ? total(line.end) : 0,
      ...(showGain ? [gained] : []),
    ];
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cell.border = BORDER;
      const center = column === col.sno || column >= col.total || column === col.batch || column === col.pair;
      cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", indent: center ? 0 : 1 };
      if (index % 2 === 1) cell.fill = fill(COLORS.zebra);
    });
    row.getCell(col.name).font = { bold: true };
    row.getCell(col.mail).font = { color: { argb: COLORS.muted } };
    for (const [column, language] of [
      [col.primary, line.primary],
      [col.secondary, line.secondary],
    ] as const) {
      const cell = row.getCell(column);
      if (!language) cell.font = { italic: true, color: { argb: COLORS.faint } };
      else if ((line.end?.[language] ?? 0) > 0) {
        cell.fill = fill(COLORS.greenBg);
        cell.font = { bold: true, color: { argb: COLORS.green } };
      } else {
        cell.fill = fill(COLORS.redBg);
        cell.font = { bold: true, color: { argb: COLORS.redText } };
      }
    }
    const pair = row.getCell(col.pair);
    pair.font = { bold: true, size: 12, color: { argb: pairTotal(line) > 0 ? COLORS.ink : COLORS.redText } };
    if (!others.length) row.getCell(col.other).font = { color: { argb: COLORS.faint } };
    row.getCell(col.total).font = { bold: true, size: 12 };
    if (showGain) {
      const cell = row.getCell(col.gain);
      cell.numFmt = '+0;-0;"–"';
      if (gained > 0) {
        cell.fill = fill(COLORS.greenBg);
        cell.font = { bold: true, color: { argb: COLORS.green } };
      } else cell.font = { color: { argb: COLORS.faint } };
    }
  });

  const beltsTotal = lines.reduce((sum, line) => sum + (line.end ? total(line.end) : 0), 0);
  const gainers = lines.filter((line) => line.end && line.start && total(line.end) > total(line.start)).length;
  noteRow(
    sheet,
    rowNumber + 1,
    columns,
    `${lines.length} students · ${beltsTotal} belts in all (avg ${lines.length ? (beltsTotal / lines.length).toFixed(1) : 0})` +
      (showGain ? ` · ${gainers} gained at least one belt since ${weekLabel(fromCut)}` : "") +
      ` · ${lines.filter((line) => !line.end).length} without any belt record`,
  );
  const widths: number[] = [
    6,
    ...(multiUniversity ? [22] : []),
    9,
    28,
    38,
    16,
    17,
    16,
    30,
    10,
    ...(showGain ? [16] : []),
  ];
  widths.forEach((width, index) => (sheet.getColumn(index + 1).width = width));
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columns } };
  };

  studentSheet(options.sheetPerBatch ? "All students" : "Dojo belts", `Dojo belt report · ${scopeLabel}`, lines);

  // ── Totals per batch ────────────────────────────────────────────────
  const summary = book.addWorksheet("Batch summary", { views: [{ state: "frozen", ySplit: 4 }] });
  const summaryHeader = [
    ...(multiUniversity ? ["University"] : []),
    "Batch",
    "Students",
    ...BELT_LANGUAGES.map((language) => `${LABEL[language]} belts`),
    "Primary + secondary belts",
    "Total belts",
    "Avg per student",
    ...(showGain ? ["Belts gained", "Students who gained"] : []),
    "No belt record",
  ];
  const summaryColumns = summaryHeader.length;
  titleRows(summary, summaryColumns, `Batch summary · ${scopeLabel}`, subtitle);
  headerRow(summary, 4, summaryHeader, {
    accent: (column) => column > (multiUniversity ? 3 : 2) && column <= (multiUniversity ? 3 : 2) + BELT_LANGUAGES.length,
    center: (column) => column > (multiUniversity ? 2 : 1),
  });

  type Bucket = { university: string; batch: string; lines: Line[] };
  const buckets = new Map<string, Bucket>();
  for (const line of lines) {
    const key = `${line.student.university_name ?? ""}|${line.student.squad_number}`;
    const bucket = buckets.get(key) ?? { university: line.student.university_name ?? "", batch: line.student.squad_number, lines: [] };
    bucket.lines.push(line);
    buckets.set(key, bucket);
  }
  const bucketValues = (bucket: Bucket) => {
    const perLanguage = BELT_LANGUAGES.map((language) => bucket.lines.reduce((sum, line) => sum + (line.end?.[language] ?? 0), 0));
    const all = perLanguage.reduce((a, b) => a + b, 0);
    const gained = bucket.lines.reduce((sum, line) => sum + (line.end && line.start ? total(line.end) - total(line.start) : 0), 0);
    return [
      bucket.lines.length,
      ...perLanguage,
      bucket.lines.reduce((sum, line) => sum + pairTotal(line), 0),
      all,
      bucket.lines.length ? Number((all / bucket.lines.length).toFixed(1)) : 0,
      ...(showGain
        ? [gained, bucket.lines.filter((line) => line.end && line.start && total(line.end) > total(line.start)).length]
        : []),
      bucket.lines.filter((line) => !line.end).length,
    ];
  };
  let summaryRow = 5;
  [...buckets.values()].forEach((bucket, index) => {
    const row = summary.getRow(summaryRow++);
    row.values = [...(multiUniversity ? [bucket.university] : []), bucket.batch, ...bucketValues(bucket)];
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cell.border = BORDER;
      const center = column > (multiUniversity ? 2 : 1);
      cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", indent: center ? 0 : 1 };
      if (index % 2 === 1) cell.fill = fill(COLORS.zebra);
    });
    row.getCell(multiUniversity ? 2 : 1).font = { bold: true };
  });
  if (buckets.size > 1) {
    const row = summary.getRow(summaryRow++);
    row.values = [
      ...(multiUniversity ? ["All"] : []),
      multiUniversity ? "" : "All",
      ...bucketValues({ university: "", batch: "", lines }),
    ];
    row.height = 22;
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cell.border = BORDER;
      cell.fill = fill(COLORS.amberBg);
      cell.font = { bold: true };
      const center = column > (multiUniversity ? 2 : 1);
      cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", indent: center ? 0 : 1 };
    });
  }
  summaryHeader.forEach((_, index) => (summary.getColumn(index + 1).width = index === 0 && multiUniversity ? 24 : 14));

  if (options.sheetPerBatch) {
    const used = new Set<string>();
    for (const bucket of buckets.values()) {
            let name = (multiUniversity ? `${(bucket.university).replace(/[\/?*[\]:]/g, "") || "University"} ${bucket.batch}` : `Batch ${bucket.batch}`).slice(0, 31);
      for (let n = 2; used.has(name); n++) name = `${name.slice(0, 27)} (${n})`;
      used.add(name);
      studentSheet(name, `Dojo belt report · ${bucket.university ? `${bucket.university} · ` : ""}Batch ${bucket.batch}`, bucket.lines);
    }
  }

  return book;
}
