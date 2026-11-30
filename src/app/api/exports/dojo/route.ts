import { NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/authorization";
import { isUuid } from "@/lib/is-uuid";
import { loadScopedStudents } from "@/lib/leetcode-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { buildDojoReport, weeksWithRecords, type Cutoff } from "@/lib/exports/dojo-report";
import { XLSX_TYPE, fileSafe } from "@/lib/exports/xlsx-style";

const STAFF = ["mentor", "campus_manager", "super_admin"] as const;
export const maxDuration = 60;

/**
 * GET ?to=<week|YYYY-MM-DD>&from=<week|YYYY-MM-DD>&year&university_id&squad_id&split=batch:
 * the Dojo belt report (template layout) as Excel. Scope is one batch
 * (squad_id), one university (university_id, super admins) or everything the
 * caller can see. Belts are as of week `to` (default: latest); gains count
 * from `from` (default: same as `to`, i.e. no gain column). A date works across
 * universities whose week numbers differ (weeks starting on or before it count).
 * split=batch adds one sheet per batch.
 */
export async function GET(request: Request) {
  const authorization = await requireRoles(STAFF);
  if (authorization.response) return authorization.response;
  try {
    const params = new URL(request.url).searchParams;
    const universityId = params.get("university_id");
    const squadId = params.get("squad_id");
    let students = await loadScopedStudents(authorization.profile, { universityId: isUuid(universityId) ? universityId : null });
    if (isUuid(squadId)) students = students.filter((student) => student.squad_id === squadId);
    if (!students.length) return NextResponse.json({ error: "No students in that scope." }, { status: 404 });

    const universityIds = [...new Set(students.map((student) => student.university_id))];
    let year = Number(params.get("year")) || null;
    if (!year) {
      const { data } = await supabaseAdmin
        .from("weeks")
        .select("academic_year")
        .in("university_id", universityIds)
        .order("academic_year", { ascending: false })
        .limit(1);
      year = data?.[0]?.academic_year ?? null;
    }
    const cutoff = (raw: string | null): Cutoff | null =>
      raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? { date: raw } : Number(raw) > 0 ? { week: Number(raw) } : null;
    let to = cutoff(params.get("to"));
    if (!to) {
      // Default: the latest week (by number for one university, by date across several).
      if (universityIds.length === 1) to = { week: (await weeksWithRecords(supabaseAdmin, universityIds, year)).at(-1) ?? 1 };
      else to = { date: new Date().toISOString().slice(0, 10) };
    }
    const from = cutoff(params.get("from")) ?? to;

    const universities = [...new Set(students.map((student) => student.university_name ?? ""))];
    const scopeLabel =
      (universities.length === 1 ? universities[0] || "Campus" : "All universities") +
      (isUuid(squadId) ? ` · Batch ${students[0].squad_number}` : "");
    const book = await buildDojoReport(supabaseAdmin, {
      students,
      from,
      to,
      academicYear: year,
      scopeLabel,
      sheetPerBatch: params.get("split") === "batch",
    });
    const buffer = await book.xlsx.writeBuffer();
    const show = (point: Cutoff) => ("week" in point ? `week ${point.week}` : point.date);
    const weekPart = show(from) === show(to) ? show(to) : `${show(from)} to ${show(to)}`;
    return new NextResponse(buffer as ArrayBuffer, {
      headers: {
        "Content-Type": XLSX_TYPE,
        "Content-Disposition": `attachment; filename="${fileSafe(`Dojo belts ${scopeLabel} ${weekPart}`)}.xlsx"`,
      },
    });
  } catch (error) {
    console.error("Dojo export error:", error);
    return NextResponse.json({ error: "Couldn’t build the report. Please try again." }, { status: 500 });
  }
}
