import { NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/authorization";
import { isUuid } from "@/lib/is-uuid";
import { loadCards, loadScopedStudents } from "@/lib/leetcode-server";
import { istDay } from "@/lib/leetcode";
import { MAX_REPORT_DAYS, addDays, buildLeetCodeReport, daysBetween, isDay } from "@/lib/exports/leetcode-report";
import { XLSX_TYPE, fileSafe } from "@/lib/exports/xlsx-style";

const STAFF = ["mentor", "campus_manager", "super_admin"] as const;

/**
 * GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (any range up to MAX_REPORT_DAYS days;
 * the older ?week=any-day-in-it still gives that Monday–Sunday week)
 * &university_id&squad_id&squad=<number>: an Excel report of who was active on
 * LeetCode each day, for the students in the caller's scope.
 */
export async function GET(request: Request) {
  const authorization = await requireRoles(STAFF);
  if (authorization.response) return authorization.response;
  try {
    const params = new URL(request.url).searchParams;
    const today = istDay();
    let from = params.get("from");
    let to = params.get("to");
    if (!isDay(from) || !isDay(to)) {
      const week = params.get("week");
      const anchor = isDay(week) ? week : today;
      from = addDays(anchor, -((new Date(`${anchor}T00:00:00Z`).getUTCDay() + 6) % 7));
      to = addDays(from, 6);
    }
    const span = Math.abs(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (span > MAX_REPORT_DAYS)
      return NextResponse.json({ error: `Pick at most ${MAX_REPORT_DAYS} days.` }, { status: 400 });
    const days = daysBetween(from, to);

    const universityId = params.get("university_id");
    const squadId = params.get("squad_id");
    const squadNumber = params.get("squad");
    let students = await loadScopedStudents(authorization.profile, { universityId: isUuid(universityId) ? universityId : null });
    if (isUuid(squadId)) students = students.filter((student) => student.squad_id === squadId);
    if (squadNumber) students = students.filter((student) => student.squad_number === squadNumber);
    const cards = new Map((await loadCards(students)).map((card) => [card.student_id, card]));

    const universities = [...new Set(students.map((student) => student.university_name ?? ""))];
    const scopeLabel =
      (universities.length === 1 ? universities[0] || "Campus" : "All universities") + (squadNumber || isUuid(squadId) ? ` · Squad ${students[0]?.squad_number ?? squadNumber}` : "");
    const book = buildLeetCodeReport({ students, cards, days, today, scopeLabel });
    const buffer = await book.xlsx.writeBuffer();
    return new NextResponse(buffer as ArrayBuffer, {
      headers: {
        "Content-Type": XLSX_TYPE,
        "Content-Disposition": `attachment; filename="${fileSafe(`LeetCode activity ${scopeLabel} ${days[0]} to ${days[days.length - 1]}`)}.xlsx"`,
      },
    });
  } catch (error) {
    console.error("LeetCode report error:", error);
    return NextResponse.json({ error: "Couldn’t build the report. Please try again." }, { status: 500 });
  }
}
