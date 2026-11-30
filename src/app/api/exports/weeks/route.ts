import { NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/authorization";
import { isUuid } from "@/lib/is-uuid";
import { supabaseAdmin } from "@/lib/supabase/server";

const STAFF = ["mentor", "campus_manager", "super_admin"] as const;

const shortDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shiftDay = (day: string, delta: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
};

/**
 * GET ?university_id: options for the export week pickers, oldest first.
 * One university → its week numbers ("Week 18 · 14 Nov 2026"). Several
 * universities (their week numbers differ) → calendar weeks by date, valued by
 * that week's Sunday, so "as of" includes every university's week starting in it.
 * Non-super-admins always get their own university.
 */
export async function GET(request: Request) {
  const authorization = await requireRoles(STAFF);
  if (authorization.response) return authorization.response;
  const asked = new URL(request.url).searchParams.get("university_id");
  const profile = authorization.profile;
  const universityId = profile.role === "super_admin" ? (isUuid(asked) ? asked : null) : profile.university_id;
  let query = supabaseAdmin.from("weeks").select("week_number, academic_year, start_date, university_id");
  if (universityId) query = query.eq("university_id", universityId);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "Couldn’t load weeks." }, { status: 500 });
  // Only universities that have batches.
  const { data: squads } = await supabaseAdmin.from("squads").select("university_id");
  const withSquads = new Set((squads ?? []).map((squad) => squad.university_id));
  const weeks = (data ?? []).filter((week) => withSquads.has(week.university_id));
  const year = Math.max(0, ...weeks.map((week) => Number(week.academic_year) || 0)) || null;
  const current = weeks.filter((week) => !year || Number(week.academic_year) === year);
  const universities = new Set(current.map((week) => week.university_id));

  if (universities.size <= 1) {
    const byNumber = new Map<number, string | null>();
    for (const week of current) byNumber.set(week.week_number, week.start_date);
    return NextResponse.json({
      mode: "week",
      academicYear: year,
      options: [...byNumber.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([number, start]) => ({ value: String(number), label: `Week ${number}${start ? ` · ${shortDate(start)}` : ""}` })),
    });
  }
  // Across universities: Monday–Sunday calendar weeks that have any imported week.
  const sundays = new Set<string>();
  for (const week of current) {
    if (!week.start_date) continue;
    const monday = shiftDay(week.start_date, -((new Date(`${week.start_date}T00:00:00Z`).getUTCDay() + 6) % 7));
    sundays.add(shiftDay(monday, 6));
  }
  return NextResponse.json({
    mode: "date",
    academicYear: year,
    options: [...sundays]
      .sort()
      .slice(-60)
      .map((sunday) => ({ value: sunday, label: `Week of ${shortDate(shiftDay(sunday, -6))}` })),
  });
}
