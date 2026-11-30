"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Award, Code2, Download, FileSpreadsheet, Users } from "lucide-react";
import { Frame, FrameTitle, Page } from "@/components/ui/frame";
import { Dropdown } from "@/components/ui/dropdown";
import { FormBanner } from "@/components/ui/form";
import { istDay } from "@/lib/leetcode";

type Squad = { id: string; squad_number: string; university_id: string; university_name: string | null };
/** A week picker option: a week number (one university) or a date (several). */
type WeekOption = { value: string; label: string };

const REPORT_MAX_DAYS = 92;
const shiftDay = (day: string, delta: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/** "" = everyone you can see, "u:<id>" = one university, "s:<id>" = one batch. */
function scopeQuery(scope: string): Record<string, string> {
  if (scope.startsWith("u:")) return { university_id: scope.slice(2) };
  if (scope.startsWith("s:")) return { squad_id: scope.slice(2) };
  return {};
}

/** Insights → Exports: the Dojo belt report, LeetCode activity and student details, each for any scope. */
export default function ExportsPage() {
  const [squads, setSquads] = useState<Squad[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/squads", { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as { squads?: Squad[]; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Couldn’t load batches.");
        if (active) setSquads(result.squads ?? []);
      })
      .catch((loadError) => active && setError(loadError instanceof Error ? loadError.message : "Couldn’t load batches."));
    return () => {
      active = false;
    };
  }, []);

  const universities = useMemo(() => {
    const map = new Map<string, string>();
    for (const squad of squads ?? []) map.set(squad.university_id, squad.university_name ?? "University");
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [squads]);

  return (
    <Page>
      <Frame>
        <FrameTitle
          eyebrow="Insights"
          title="Exports"
          description="Download Excel reports for one batch, one university or everyone you can see. Each report is built fresh from the latest data."
        />
        {error ? (
          <div className="p-5">
            <FormBanner tone="error">{error}</FormBanner>
          </div>
        ) : null}
        <div className="grid gap-px bg-line xl:grid-cols-3">
          <DojoCard squads={squads} universities={universities} />
          <LeetCodeCard squads={squads} universities={universities} />
          <DetailsCard squads={squads} universities={universities} />
        </div>
      </Frame>
    </Page>
  );
}

type CardProps = { squads: Squad[] | null; universities: Array<[string, string]> };

function ScopePicker({ value, onChange, squads, universities }: CardProps & { value: string; onChange: (value: string) => void }) {
  const multi = universities.length > 1;
  return (
    <Field label="Scope">
      <Dropdown chevron aria-label="Scope" value={value} onChange={onChange} className={FIELD}>
        <option value="">{multi ? "All universities" : (universities[0]?.[1] ?? "Everyone")}</option>
        {multi
          ? universities.map(([id, name]) => (
              <option key={id} value={`u:${id}`}>
                {name}
              </option>
            ))
          : null}
        {(squads ?? []).map((squad) => (
          <option key={squad.id} value={`s:${squad.id}`}>
            {`Batch ${squad.squad_number}${multi ? ` · ${squad.university_name ?? ""}` : ""}`}
          </option>
        ))}
      </Dropdown>
    </Field>
  );
}

const FIELD =
  "h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-[13px] text-ink transition hover:border-ink/30";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-[12px] font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

function Card({
  icon,
  title,
  description,
  columns,
  children,
  actions,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  columns: string[];
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 bg-surface p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#ef3837]/10 text-[#ef3837]">{icon}</span>
        <div className="min-w-0">
          <h2 className="font-display text-[16px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{description}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {columns.map((column) => (
          <span key={column} className="rounded-md bg-sunken px-2 py-0.5 text-[11.5px] text-ink-2">
            {column}
          </span>
        ))}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
      <div className="mt-auto flex flex-wrap gap-2 pt-1">{actions}</div>
    </section>
  );
}

const PRIMARY =
  "inline-flex h-9 items-center gap-2 rounded-lg bg-ink px-3.5 text-[13px] font-semibold text-page transition hover:-translate-y-px hover:opacity-90 active:scale-[0.97]";
const SECONDARY =
  "inline-flex h-9 items-center gap-2 rounded-lg border border-line-strong px-3.5 text-[13px] font-medium text-ink-2 transition hover:-translate-y-px hover:border-ink/30 hover:text-ink active:scale-[0.97]";
const DISABLED = "pointer-events-none opacity-50";

function BatchSplit({ scope, checked, onChange }: { scope: string; checked: boolean; onChange: (value: boolean) => void }) {
  if (scope.startsWith("s:")) return null;
  return (
    <label className="flex w-fit cursor-pointer items-center gap-2 rounded-lg px-1 py-0.5 text-[13px] text-ink-2 transition hover:text-ink">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="size-4 accent-[#ef3837]" />
      One sheet per batch <span className="text-faint">(plus an all-students sheet)</span>
    </label>
  );
}

function DojoCard({ squads, universities }: CardProps) {
  const [scope, setScope] = useState("");
  const [split, setSplit] = useState(false);
  const [weeks, setWeeks] = useState<{ key: string; list: WeekOption[] } | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Weeks belong to a university: a batch uses its university's weeks.
  const universityId = scope.startsWith("u:")
    ? scope.slice(2)
    : scope.startsWith("s:")
      ? (squads?.find((squad) => squad.id === scope.slice(2))?.university_id ?? "")
      : "";
  useEffect(() => {
    let active = true;
    fetch(`/api/exports/weeks${universityId ? `?university_id=${universityId}` : ""}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((result: { options?: WeekOption[] }) => active && setWeeks({ key: universityId, list: result.options ?? [] }))
      .catch(() => active && setWeeks({ key: universityId, list: [] }));
    return () => {
      active = false;
    };
  }, [universityId]);
  const list = weeks?.key === universityId ? weeks.list : [];
  const index = (value: string) => list.findIndex((option) => option.value === value);
  const endIndex = index(to) >= 0 ? index(to) : list.length - 1;
  const startIndex = index(from) >= 0 ? Math.min(index(from), endIndex) : endIndex;
  const end = list[endIndex]?.value;
  const start = list[startIndex]?.value;
  const query = new URLSearchParams({
    ...scopeQuery(scope),
    ...(end ? { to: end, from: start ?? end } : {}),
    ...(split && !scope.startsWith("s:") ? { split: "batch" } : {}),
  });

  return (
    <Card
      icon={<Award size={18} />}
      title="Dojo belt report"
      description="Your template: each student's primary belt, secondary belt and other languages as of any week, plus belts gained since any earlier week. Includes a batch summary sheet."
      columns={["Sno.", "Batch", "Name", "Mail", "Primary belt", "Secondary belt", "Primary + secondary", "Other languages", "Total", "Gained"]}
      actions={
        <a href={`/api/exports/dojo?${query}`} className={`${PRIMARY} ${end ? "" : DISABLED}`}>
          <Download size={14} /> Download Excel
        </a>
      }
    >
      <ScopePicker value={scope} onChange={setScope} squads={squads} universities={universities} />
      <div className="flex gap-3">
        <Field label="Gains since">
          <Dropdown chevron aria-label="Gains since week" value={start ?? ""} onChange={setFrom} className={FIELD}>
            {list.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Dropdown>
        </Field>
        <Field label="Belts as of">
          <Dropdown chevron aria-label="Belts as of week" value={end ?? ""} onChange={setTo} className={FIELD}>
            {list.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Dropdown>
        </Field>
      </div>
      <p className="text-[12px] text-faint">
        Pick the same week in both to leave out the gain column.
        {universityId ? "" : " Across universities weeks go by date, since each numbers its weeks differently."}
      </p>
      <BatchSplit scope={scope} checked={split} onChange={setSplit} />
    </Card>
  );
}

function LeetCodeCard({ squads, universities }: CardProps) {
  const [scope, setScope] = useState("");
  const [today] = useState(() => istDay());
  const [from, setFrom] = useState(() => mondayOf(istDay()));
  const [to, setTo] = useState(() => istDay());
  const days = from && to ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1 : 0;
  const invalid = days < 1 || days > REPORT_MAX_DAYS;
  const preset = (start: string, end: string) => {
    setFrom(start);
    setTo(end);
  };
  const query = new URLSearchParams({ ...scopeQuery(scope), from, to });

  return (
    <Card
      icon={<Code2 size={18} />}
      title="LeetCode activity"
      description="For any range of days (up to 92), a ✓ or ✗ per student per day for at least one LeetCode submission, with active days, activity % and the days they missed."
      columns={["Sno.", "Student", "Batch", "Mail", "LeetCode", "One column per day", "Active days", "Activity %", "Inactive on"]}
      actions={
        <a href={`/api/leetcode/report?${query}`} className={`${PRIMARY} ${invalid ? DISABLED : ""}`}>
          <Download size={14} /> Download Excel
        </a>
      }
    >
      <ScopePicker value={scope} onChange={setScope} squads={squads} universities={universities} />
      <div className="flex gap-3">
        <Field label="From">
          <input type="date" value={from} max={to || today} onChange={(event) => setFrom(event.target.value)} className={FIELD} />
        </Field>
        <Field label="To">
          <input type="date" value={to} min={from} max={today} onChange={(event) => setTo(event.target.value)} className={FIELD} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ["This week", mondayOf(today), today],
            ["Last week", shiftDay(mondayOf(today), -7), shiftDay(mondayOf(today), -1)],
            ["Last 14 days", shiftDay(today, -13), today],
            ["Last 30 days", shiftDay(today, -29), today],
            ["This month", `${today.slice(0, 8)}01`, today],
          ] as const
        ).map(([label, start, end]) => (
          <button
            key={label}
            type="button"
            onClick={() => preset(start, end)}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition active:scale-[0.96] ${
              from === start && to === end ? "bg-ink text-page" : "bg-sunken text-ink-2 hover:bg-line hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
        <span className={`ml-auto text-[12px] ${invalid ? "font-medium text-[#ef3837]" : "text-faint"}`}>
          {days < 1 ? "“To” is before “From”" : days > REPORT_MAX_DAYS ? `${days} days · max ${REPORT_MAX_DAYS}` : `${days} day${days === 1 ? "" : "s"}`}
        </span>
      </div>
    </Card>
  );
}

function DetailsCard({ squads, universities }: CardProps) {
  const [scope, setScope] = useState("");
  const [split, setSplit] = useState(false);
  const query = new URLSearchParams({ ...scopeQuery(scope), ...(split && !scope.startsWith("s:") ? { split: "batch" } : {}) });
  return (
    <Card
      icon={<Users size={18} />}
      title="Student details"
      description="Everything we hold on each student in one sheet: contact, batch, languages, latest belts, LeetCode stats and profile links. Blank cells show what's missing."
      columns={["Name", "Kalvium mail", "University", "Batch", "Languages", "Belts", "LeetCode + link", "Solved E/M/H", "GitHub", "LinkedIn", "CodeChef"]}
      actions={
        <>
          <a href={`/api/exports/students?${query}`} className={PRIMARY}>
            <Download size={14} /> Download Excel
          </a>
          <a href={`/api/exports/students?${new URLSearchParams({ ...scopeQuery(scope), format: "csv" })}`} className={SECONDARY}>
            <FileSpreadsheet size={14} /> CSV
          </a>
        </>
      }
    >
      <ScopePicker value={scope} onChange={setScope} squads={squads} universities={universities} />
      <BatchSplit scope={scope} checked={split} onChange={setSplit} />
    </Card>
  );
}
