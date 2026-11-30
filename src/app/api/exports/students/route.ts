import { NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/authorization";
import { isUuid } from "@/lib/is-uuid";
import { loadScopedStudents } from "@/lib/leetcode-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { detailsCsv, detailsWorkbook, studentDetailRows } from "@/lib/exports/student-details";
import { XLSX_TYPE, fileSafe } from "@/lib/exports/xlsx-style";

const STAFF = ["mentor", "campus_manager", "super_admin"] as const;
export const maxDuration = 60;

/**
 * GET ?university_id&squad_id&format=xlsx|csv&split=batch (xlsx: one sheet per batch): every detail we hold on each
 * student in scope (one batch, one university, or everyone the caller sees).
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

    const { data: latest } = await supabaseAdmin
      .from("weeks")
      .select("academic_year")
      .in("university_id", [...new Set(students.map((student) => student.university_id))])
      .order("academic_year", { ascending: false })
      .limit(1);
    const rows = await studentDetailRows(supabaseAdmin, students, latest?.[0]?.academic_year ?? null);
    const universities = [...new Set(students.map((student) => student.university_name ?? ""))];
    const scopeLabel =
      (universities.length === 1 ? universities[0] || "Campus" : "All universities") +
      (isUuid(squadId) ? ` · Batch ${students[0].squad_number}` : "");
    const name = fileSafe(`Student details ${scopeLabel}`);

    if (params.get("format") === "csv")
      return new NextResponse(detailsCsv(rows), {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
      });
    const buffer = await detailsWorkbook(rows, scopeLabel, { sheetPerBatch: params.get("split") === "batch" }).xlsx.writeBuffer();
    return new NextResponse(buffer as ArrayBuffer, {
      headers: { "Content-Type": XLSX_TYPE, "Content-Disposition": `attachment; filename="${name}.xlsx"` },
    });
  } catch (error) {
    console.error("Student details export error:", error);
    return NextResponse.json({ error: "Couldn’t build the export. Please try again." }, { status: 500 });
  }
}
