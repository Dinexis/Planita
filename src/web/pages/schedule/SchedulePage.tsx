import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  addDays,
  formatDate,
  IsoDate,
  isoWeek,
  mondayOf,
  weekDays,
  weekdayOf,
} from "#shared/availability.js";
import type { Weekday } from "#shared/locations.js";
import {
  ALONE_NOTE,
  type Assignment,
  aloneEntries,
  aloneLine,
  coverageFor,
  coverageText,
  effectiveShifts,
  evaluateCandidate,
  hoursText,
  isAlone,
  isOutdated,
  leftAlone,
  type PublicationDiff,
  publicationDiff,
  qualificationGaps,
  qualificationGapText,
  type ScheduleLocation,
  ScheduleWeek,
  shiftsAt,
  snapRange,
  toMin,
  weekendPlanned,
  weekPlan,
} from "#shared/schedule.js";
import { PageShell } from "@/components/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { Status } from "@/components/ui/status";
import { WeekViewToggle } from "@/components/WeekViewToggle";
import { ApiError, apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/locations";
import { useCan, useCanAny } from "@/lib/permissions";
import { todayInBerlin } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useWeekView, visibleDays } from "@/lib/week-view";
import { AssignDialog, type Shift } from "./AssignDialog";
import { CloseDaysDialog, type CloseMode } from "./CloseDaysDialog";
import { CopyList } from "./CopyList";
import { CopyWeekDialog } from "./CopyWeekDialog";
import { PrintDialog } from "./PrintDialog";
import { PublishDialog } from "./PublishDialog";
import { ScheduleHistory } from "./ScheduleHistory";
import { employeeColor, layoutLanes, minuteAt, timeRange } from "./timeline";

const SHORT: Record<Weekday, string> = {
  mon: "Mo",
  tue: "Di",
  wed: "Mi",
  thu: "Do",
  fri: "Fr",
  sat: "Sa",
  sun: "So",
};

/** PC (≥ md) may edit; phones only read (story a238fced). jsdom has no matchMedia → desktop. */
function useIsDesktop() {
  const query = "(min-width: 768px)";
  const get = () =>
    typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : true;
  const [desktop, setDesktop] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const onChange = () => setDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return desktop;
}

// "seit Veröffentlichung geändert" (f06c5243): one diff per loaded week
const diffCache = new WeakMap<ScheduleWeek, PublicationDiff | null>();
export function diffOf(week: ScheduleWeek): PublicationDiff | null {
  if (!diffCache.has(week))
    diffCache.set(
      week,
      week.publication
        ? publicationDiff(week, week.publication.snapshot)
        : null,
    );
  return diffCache.get(week) ?? null;
}
const CHANGED = "seit Veröffentlichung geändert";

/** Notes in words for one assignment (ADR-011: never colour only). */
function notesFor(
  a: Assignment,
  week: ScheduleWeek,
  location: ScheduleLocation,
): string[] {
  const employee = week.employees.find((e) => e.id === a.employeeId);
  const notes: string[] = [];
  if (employee && !employee.active) notes.push("ausgeschieden");
  if (isOutdated(a, location, week.overrides)) notes.push("passt nicht mehr");
  // conflicts that appeared after the assignment (absence, rule, block, overlap)
  if (employee)
    for (const c of evaluateCandidate(
      {
        today: "0000-01-01",
        employee,
        locationId: a.locationId,
        locationNames: Object.fromEntries(
          week.locations.map((l) => [l.id, l.name]),
        ),
        absences: week.absences,
        rules: week.rules,
        assignments: week.assignments.filter((x) => x.id !== a.id),
      },
      a,
    ).blocks)
      notes.push(`Konflikt: ${c.message}`);
  if (isAlone(a, week)) notes.push(ALONE_NOTE);
  const diff = diffOf(week);
  if (diff?.added.some((x) => x.id === a.id)) notes.push(CHANGED);
  const moved = diff?.timeChanged.find((x) => x.assignment.id === a.id);
  if (moved)
    notes.push(`${CHANGED} (vorher ${moved.before.start}–${moved.before.end})`);
  return notes;
}

/** "Ben B." — short label for narrow bars; the full name is in title and aria. */
const shortName = (a: Assignment, week: ScheduleWeek) => {
  const e = week.employees.find((x) => x.id === a.employeeId);
  return e ? `${e.firstName} ${e.lastName.slice(0, 1)}.` : "unbekannt";
};

const nameOf = (a: Assignment, week: ScheduleWeek) => {
  const e = week.employees.find((x) => x.id === a.employeeId);
  return e ? `${e.lastName}, ${e.firstName}` : "unbekannt";
};

function NotePills({ notes }: { notes: string[] }) {
  return notes.map((n) => (
    <Pill
      key={n}
      variant={
        n.startsWith("Konflikt")
          ? "accent"
          : n.startsWith(CHANGED)
            ? "brand"
            : undefined
      }
      className={n === "passt nicht mehr" ? "border-dashed" : undefined}
    >
      {n}
    </Pill>
  ));
}

/** Details of the clicked bar: name, times, notes and "Austeilen". */
function AssignmentDetail({
  a,
  week,
  notes,
  editable,
  onClose,
}: {
  a: Assignment;
  week: ScheduleWeek;
  notes: string[];
  editable: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = nameOf(a, week);
  // "X wäre dann allein" before unassigning (040cdd74)
  const aloneLines = confirm
    ? aloneEntries(leftAlone(week, { removedIds: [a.id] }), week).map(aloneLine)
    : [];
  async function remove() {
    setError(null);
    try {
      await apiFetch(`/schedule/assignments/${a.id}?version=${a.version}`, {
        method: "DELETE",
        auth: true,
      });
      onClose();
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === "version_conflict"
          ? "Wurde inzwischen geändert."
          : "Austeilen fehlgeschlagen.",
      );
    }
    setConfirm(false);
    void queryClient.invalidateQueries({ queryKey: ["schedule-week"] });
    void queryClient.invalidateQueries({ queryKey: ["schedule-history"] });
  }
  return (
    <div className="grid gap-1 rounded-md border bg-surface-inset p-1.5 text-caption">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">{name}</span>
        <span className="tabular-nums text-ink-2">
          {a.start}–{a.end}
        </span>
        <NotePills notes={notes} />
      </span>
      {editable && !confirm && (
        <span className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2"
            onClick={() => setConfirm(true)}
            aria-label={`${name} austeilen`}
          >
            Austeilen
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            onClick={onClose}
          >
            Schließen
          </Button>
        </span>
      )}
      {confirm && aloneLines.length > 0 && (
        <ul aria-label="Wäre dann allein" className="grid gap-0.5">
          {aloneLines.map((l) => (
            <li key={l}>⚠ {l}</li>
          ))}
        </ul>
      )}
      {confirm && (
        <span className="flex flex-wrap items-center gap-1.5">
          Austeilen?
          <Button
            size="sm"
            variant="destructive"
            className="h-6 px-2"
            onClick={remove}
          >
            Ja
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            onClick={() => setConfirm(false)}
          >
            Nein
          </Button>
        </span>
      )}
      {error && <span className="text-destructive">{error}</span>}
    </div>
  );
}

const HOUR = 40; // px per hour in the timeline
const AXIS = "1.75rem"; // room for the hour labels

/** Outlook-like day timeline: demand tint, hatched gaps, one bar per assignment. */
function DayTimeline({
  location,
  date,
  week,
  here,
  notes,
  range,
  selected,
  onSelect,
  editable,
  onPick,
}: {
  location: ScheduleLocation;
  date: string;
  week: ScheduleWeek;
  here: Assignment[];
  notes: Map<string, string[]>;
  range: { from: number; to: number };
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** desktop, day not past: click/drag on an empty spot assigns (16bb5be3) */
  editable: boolean;
  onPick: (shift: Shift) => void;
}) {
  const top = (t: string) => ((toMin(t) - range.from * 60) * HOUR) / 60;
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    y0: number;
    a: number;
    b: number;
    moved: boolean;
  } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 4000);
    return () => clearTimeout(t);
  }, [hint]);
  useEffect(() => {
    if (!drag) return;
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && setDrag(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drag]);
  const minuteOf = (clientY: number) =>
    minuteAt(
      clientY - (box.current?.getBoundingClientRect().top ?? 0),
      range,
      HOUR,
    );
  const finish = (d: NonNullable<typeof drag>) => {
    const [first, ...rest] = shiftsAt(
      location,
      date,
      week.overrides,
      here,
      d.a,
    );
    if (!first) {
      setHint("keine Schicht zu dieser Zeit");
      return;
    }
    const base = { location, date, start: first.start, end: first.end };
    if (!d.moved) {
      onPick({
        ...base,
        alternatives: rest.map(({ start, end }) => ({ start, end })),
      });
      return;
    }
    const r = snapRange(d.a, d.b, first);
    onPick({ ...base, from: r.start, to: r.end, clipped: r.clipped });
  };
  const preview =
    drag?.moved && snapRange(drag.a, drag.b, { start: "00:00", end: "24:00" });
  const interact = editable
    ? {
        onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
          // only empty spots: bars are buttons, everything else is pointer-events-none
          if (e.button !== 0 || e.target !== e.currentTarget) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const m = minuteOf(e.clientY);
          setHint(null);
          setDrag({ y0: e.clientY, a: m, b: m, moved: false });
        },
        onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
          if (!drag) return;
          setDrag({
            ...drag,
            b: minuteOf(e.clientY),
            moved: drag.moved || Math.abs(e.clientY - drag.y0) >= 6,
          });
        },
        onPointerUp: () => {
          if (!drag) return;
          setDrag(null);
          finish(drag);
        },
        onPointerCancel: () => setDrag(null),
      }
    : {};
  const segments = coverageFor(location, date, here, week.overrides);
  const lanes = layoutLanes(here);
  const hours = Array.from(
    { length: range.to - range.from + 1 },
    (_, i) => range.from + i,
  );
  return (
    <div className="grid gap-1">
      <div
        ref={box}
        className={cn(
          "relative touch-none select-none overflow-hidden rounded-sm border bg-surface",
          editable && "cursor-crosshair",
        )}
        style={{ height: (range.to - range.from) * HOUR }}
        data-testid="timeline"
        {...interact}
      >
        {segments
          .filter((s) => s.required > 0)
          .map((s) => (
            <div
              key={`${s.start}-${s.end}`}
              aria-hidden
              className={cn(
                "pointer-events-none absolute right-0",
                s.status === "gap" ? "bg-destructive-100" : "bg-brand-050",
              )}
              style={{
                left: AXIS,
                top: top(s.start),
                height: top(s.end) - top(s.start),
                backgroundImage:
                  s.status === "gap"
                    ? "repeating-linear-gradient(135deg, transparent 0 6px, rgba(200,71,47,.18) 6px 8px)"
                    : undefined,
              }}
            ></div>
          ))}
        {hours.map((h) => (
          <div
            key={h}
            aria-hidden
            className="pointer-events-none absolute right-0 left-0 border-t border-border"
            style={{ top: (h - range.from) * HOUR }}
          >
            <span className="absolute left-0.5 top-0 text-[10px] leading-none text-ink-3 tabular-nums">
              {String(h).padStart(2, "0")}
            </span>
          </div>
        ))}
        {here.map((a) => {
          const { lane, lanes: n } = lanes.get(a) ?? { lane: 0, lanes: 1 };
          const color = employeeColor(a.employeeId);
          const name = nameOf(a, week);
          const own = notes.get(a.id) ?? [];
          const employee = week.employees.find((e) => e.id === a.employeeId);
          const height = Math.max(top(a.end) - top(a.start), 22);
          return (
            <button
              key={a.id}
              type="button"
              title={`${name}, ${a.start}–${a.end}${own.length ? ` · ${own.join(" · ")}` : ""}`}
              aria-label={`${name}, ${a.start}–${a.end}${own.length ? ` (${own.join(", ")})` : ""}`}
              aria-pressed={selected === a.id}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onSelect(selected === a.id ? null : a.id)}
              className={cn(
                "absolute overflow-hidden rounded-xs border border-l-4 px-1 py-0.5 text-left text-[11px] leading-tight text-ink shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                own.length > 0 && "border-dashed",
                selected === a.id && "ring-2 ring-ink",
              )}
              style={{
                top: top(a.start),
                height,
                left: `calc(${AXIS} + (100% - ${AXIS}) * ${lane / n})`,
                width: `calc((100% - ${AXIS}) / ${n} - 2px)`,
                background: color.bg,
                borderColor: own.length > 0 ? "var(--danger)" : color.border,
                borderLeftColor: color.border,
              }}
            >
              <span
                className={cn(
                  "block truncate font-medium",
                  employee && !employee.active && "line-through",
                )}
              >
                {own.length > 0 && "! "}
                {shortName(a, week)}
              </span>
              {height >= 34 && (
                <span className="block tabular-nums text-ink-2">
                  {/* may wrap after the dash in narrow lanes */}
                  {a.start}–{"\u200B"}
                  {a.end}
                </span>
              )}
            </button>
          );
        })}
        {/* gap labels above the bars, so a bar never hides what is missing */}
        {segments
          .filter((s) => s.status === "gap")
          .map((s) => (
            <span
              key={`gap-${s.start}`}
              className="pointer-events-none absolute right-1 z-10 rounded-xs bg-surface/90 px-0.5 text-[11px] font-medium leading-tight text-destructive"
              style={{ top: Math.max(top(s.end) - 15, top(s.start)) }}
            >
              fehlt {s.required - s.assigned}
            </span>
          ))}
        {preview && (
          <div
            aria-hidden
            data-testid="drag-preview"
            className="pointer-events-none absolute right-0 z-20 rounded-xs border border-brand-700 bg-brand-100/70 px-1 text-[11px] tabular-nums text-ink"
            style={{
              left: AXIS,
              top: top(preview.start),
              height: top(preview.end) - top(preview.start),
            }}
          >
            {preview.start}–{preview.end}
          </div>
        )}
      </div>
      {hint && (
        <p role="status" className="text-caption text-ink-2">
          {hint}
        </p>
      )}
    </div>
  );
}

function DayCell({
  location,
  date,
  week,
  range,
  editableWeek,
  onAssign,
  onReopen,
}: {
  location: ScheduleLocation;
  date: string;
  week: ScheduleWeek;
  range: { from: number; to: number };
  editableWeek: boolean;
  onAssign: (shift: Shift) => void;
  onReopen: (preset: { date: string; locationId: string }) => void;
}) {
  const day = weekdayOf(date);
  const past = date < week.today;
  const editable = editableWeek && !past;
  const open = location.openingHours.some((o) => o.weekday === day);
  const [selected, setSelected] = useState<string | null>(null);
  const { shifts, cancelled, closed } = effectiveShifts(
    location,
    date,
    week.overrides,
  );
  const hasException = week.overrides.some(
    (o) => o.locationId === location.id && o.date === date,
  );
  const here = week.assignments.filter(
    (a) => a.locationId === location.id && a.date === date,
  );
  const notes = new Map(here.map((a) => [a.id, notesFor(a, week, location)]));
  const flagged = here.filter((a) => (notes.get(a.id) ?? []).length > 0);
  const chosen = here.find((a) => a.id === selected);
  const cov = coverageText(coverageFor(location, date, here, week.overrides));
  // Qualifikationsbedarf (4a6e2b45): minute-exact gaps as text lines
  const qualGaps = qualificationGaps(
    location,
    date,
    here,
    week.overrides,
    week.employees,
  ).map((g) =>
    qualificationGapText(
      g,
      (week.qualifications ?? []).find((q) => q.id === g.qualificationId),
    ),
  );
  const dayLabel = `${SHORT[day]} ${formatDate(date, false)}`;
  const diff = diffOf(week);
  const shiftChanges = (diff?.shifts ?? []).filter(
    (s) => s.locationId === location.id && s.date === date,
  );
  const changeOf = (w: { start: string; end: string }) =>
    shiftChanges.find(
      (s) => s.after && s.after.start === w.start && s.after.end === w.end,
    );
  const goneShifts = shiftChanges.filter((s) => s.kind === "cancelled");
  const removed = (diff?.removed ?? []).filter(
    (r) => r.locationId === location.id && r.date === date,
  );
  const removedName = (id: string) => {
    const e = week.employees.find((x) => x.id === id);
    return e ? `${e.lastName}, ${e.firstName}` : "unbekannt";
  };
  return (
    <section
      aria-label={dayLabel}
      className={cn(
        "grid content-start gap-2 rounded-md border p-2 text-sm md:row-span-3 md:grid-rows-subgrid",
        past && "bg-paper-2",
        date === week.today && "border-brand-700",
      )}
    >
      <div className="grid content-start gap-1.5">
        <h3 className="flex flex-wrap items-baseline justify-between gap-1 font-medium">
          <span>{dayLabel}</span>
          {date === week.today && (
            <span className="text-caption text-brand-700">heute</span>
          )}
          {past && (
            <span className="text-caption text-muted-foreground">
              abgeschlossen
            </span>
          )}
        </h3>
        {closed && (
          <span className="flex flex-wrap items-center gap-1 text-caption">
            <Pill variant="accent">geschlossen</Pill>
            {closed.reason && <span>{closed.reason}</span>}
            {editable && (
              <Button
                size="sm"
                variant="ghost"
                className="h-5 px-1.5 text-brand-700 underline underline-offset-4"
                onClick={() => onReopen({ date, locationId: location.id })}
                aria-label={`${dayLabel}: wieder öffnen`}
              >
                wieder öffnen
              </Button>
            )}
          </span>
        )}
        {!closed &&
          shifts.length === 0 &&
          cancelled.length === 0 &&
          here.length === 0 && (
            <p className="text-muted-foreground">
              {open ? "kein Bedarf" : "geschlossen"}
            </p>
          )}
        {shifts.map((w) => (
          <span
            key={`${w.start}-${w.end}`}
            className="flex flex-wrap items-center gap-1 text-caption tabular-nums text-ink-2"
          >
            {w.start}–{w.end} · Soll {w.people}
            {w.source === "added" && <Pill variant="brand">zusätzlich</Pill>}
            {w.source === "changed" && w.base && (
              <Pill variant="brand">
                angepasst (normal {w.base.start}–{w.base.end})
              </Pill>
            )}
            {changeOf(w)?.kind === "added" && (
              <Pill variant="brand">zusätzlich seit Veröffentlichung</Pill>
            )}
            {changeOf(w)?.kind === "changed" && (
              <Pill variant="brand">
                geändert seit Veröffentlichung (vorher{" "}
                {changeOf(w)?.before?.start}–{changeOf(w)?.before?.end}, Soll{" "}
                {changeOf(w)?.before?.people})
              </Pill>
            )}
            {editable && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-5 px-1.5 text-ink-2"
                title="einteilen"
                onClick={() =>
                  onAssign({ location, date, start: w.start, end: w.end })
                }
                aria-label={`${dayLabel} ${w.start}–${w.end} einteilen`}
              >
                +
              </Button>
            )}
          </span>
        ))}
        {cancelled.map((c) => (
          <span
            key={c.override.id}
            className="flex flex-wrap items-center gap-1 text-caption"
          >
            <span className="tabular-nums text-ink-2 line-through">
              {c.base.start}–{c.base.end}
            </span>
            <Pill>entfällt</Pill>
          </span>
        ))}
        {goneShifts.map((s) => (
          <span
            key={`gone-${s.before?.start}-${s.before?.end}`}
            className="flex flex-wrap items-center gap-1 text-caption"
          >
            <span className="tabular-nums text-ink-2 line-through">
              {s.before?.start}–{s.before?.end}
            </span>
            <Pill variant="brand">entfällt seit Veröffentlichung</Pill>
          </span>
        ))}
        {!past && hasException && !closed && (
          <Link
            to={`/standorte/${location.id}?datum=${date}#ausnahmen`}
            className="text-caption text-brand-700 underline underline-offset-4"
            aria-label={`${dayLabel}: Ausnahmen im Standort bearbeiten`}
          >
            im Standort bearbeiten
          </Link>
        )}
      </div>
      <DayTimeline
        location={location}
        date={date}
        week={week}
        here={here}
        notes={notes}
        range={range}
        selected={selected}
        onSelect={setSelected}
        editable={editable}
        onPick={onAssign}
      />
      <div className="grid content-start gap-1.5">
        {chosen && (
          <AssignmentDetail
            key={chosen.id}
            a={chosen}
            week={week}
            notes={notes.get(chosen.id) ?? []}
            editable={editable}
            onClose={() => setSelected(null)}
          />
        )}
        {removed.length > 0 && (
          <div className="grid gap-0.5">
            <span className="text-caption text-ink-2">
              Ausgeteilt seit Veröffentlichung
            </span>
            <ul
              aria-label="Ausgeteilt seit Veröffentlichung"
              className="grid gap-0.5 text-caption"
            >
              {removed.map((r) => (
                <li
                  key={`${r.employeeId}-${r.start}`}
                  className="text-ink-2 line-through"
                >
                  ausgeteilt: {removedName(r.employeeId)} {r.start}–{r.end}
                </li>
              ))}
            </ul>
          </div>
        )}
        {(cov.status !== "none" || qualGaps.length > 0) && (
          <div className="grid gap-0.5">
            {cov.lines.map((line) => (
              <Status
                key={line}
                tone={
                  cov.status === "covered"
                    ? "ok"
                    : cov.status === "gap"
                      ? "error"
                      : "warn"
                }
                className="text-caption"
              >
                {line}
              </Status>
            ))}
            {qualGaps.map((line) => (
              <Status key={line} tone="error" className="text-caption">
                {line}
              </Status>
            ))}
          </div>
        )}
        {flagged.length > 0 && (
          <div className="grid gap-1">
            <span className="text-caption text-ink-2">Hinweise</span>
            <ul className="grid gap-1 text-caption">
              {flagged.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-1">
                  <span>{nameOf(a, week)}</span>
                  <NotePills notes={notes.get(a.id) ?? []} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function HoursTable({ week }: { week: ScheduleWeek }) {
  const rows = week.employees
    .filter((e) => e.active)
    .map((e) => ({ e, ...weekPlan(e, week.assignments) }));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stunden dieser Woche</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Keine aktiven Mitarbeiter.
          </p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">
              Geplante Stunden (nach Pausenabzug) gegen Soll je Mitarbeiter
            </caption>
            <thead>
              <tr className="text-left">
                <th scope="col" className="border-b p-2 font-medium">
                  Mitarbeiter
                </th>
                <th scope="col" className="border-b p-2 font-medium">
                  geplant (netto)
                </th>
                <th scope="col" className="border-b p-2 font-medium">
                  Soll
                </th>
                <th scope="col" className="border-b p-2 font-medium">
                  Stand
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, plannedNet, target }) => {
                const diff = plannedNet - target;
                return (
                  <tr key={e.id}>
                    <th
                      scope="row"
                      className="border-b p-2 text-left font-normal"
                    >
                      {e.lastName}, {e.firstName}
                    </th>
                    <td className="border-b p-2 tabular-nums">
                      {hoursText(plannedNet)}
                    </td>
                    <td className="border-b p-2 tabular-nums">
                      {hoursText(target)}
                    </td>
                    <td className="border-b p-2">
                      {diff > 0 ? (
                        <Pill variant="accent">
                          überplant +{hoursText(diff)}
                        </Pill>
                      ) : diff < 0 ? (
                        <Pill>unterplant −{hoursText(-diff)}</Pill>
                      ) : (
                        <Pill variant="brand">passt</Pill>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

/** "veröffentlicht am …" / "nicht veröffentlicht" + withdraw (f06c5243). */
function PublicationStatus({
  week,
  editable,
}: {
  week: ScheduleWeek;
  editable: boolean;
}) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = week.publication;
  if (!p) return <p className="text-sm text-ink-2">nicht veröffentlicht</p>;
  const count = diffOf(week)?.count ?? 0;
  async function withdraw() {
    if (!p) return;
    setError(null);
    try {
      await apiFetch(
        `/schedule/publications/${week.start}?version=${p.version}`,
        { method: "DELETE", auth: true },
      );
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === "version_conflict"
          ? "Inzwischen geändert – bitte erneut prüfen."
          : "Zurücknehmen fehlgeschlagen.",
      );
    }
    setConfirm(false);
    void queryClient.invalidateQueries({ queryKey: ["schedule-week"] });
    void queryClient.invalidateQueries({ queryKey: ["schedule-publications"] });
    void queryClient.invalidateQueries({ queryKey: ["schedule-history"] });
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Pill variant="brand">veröffentlicht</Pill>
      <span>
        am {formatDateTime(p.publishedAt)}
        {p.actorEmail ? ` (${p.actorEmail})` : ""}
        {count > 0 &&
          ` · ${count} ${count === 1 ? "Änderung" : "Änderungen"} seitdem`}
      </span>
      {editable && !confirm && (
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2"
          onClick={() => setConfirm(true)}
        >
          Zurücknehmen
        </Button>
      )}
      {confirm && (
        <fieldset
          aria-label="Veröffentlichung zurücknehmen"
          className="flex flex-wrap items-center gap-1.5"
        >
          Veröffentlichung von KW {isoWeek(week.start)} zurücknehmen?
          Markierungen verschwinden.
          <Button
            size="sm"
            variant="destructive"
            className="h-6 px-2"
            onClick={withdraw}
          >
            Ja, zurücknehmen
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            onClick={() => setConfirm(false)}
          >
            Abbrechen
          </Button>
        </fieldset>
      )}
      {error && <span className="text-destructive">{error}</span>}
    </div>
  );
}

/** /schichtplan — weekly plan per location (story a238fced). */
export function SchedulePage() {
  // schedule.read views, schedule.manage edits (Planungsassistenz, 49452a82)
  const canView = useCanAny("schedule.read", "schedule.manage");
  const canEdit = useCan("schedule.manage");
  const desktop = useIsDesktop();
  const edit = desktop && canEdit;
  const [params, setParams] = useSearchParams();
  const requested = IsoDate.safeParse(params.get("woche"));
  const today = todayInBerlin();
  const start = mondayOf(requested.success ? requested.data : today);
  const days = weekDays(start);
  const [shift, setShift] = useState<Shift | null>(null);
  const [copying, setCopying] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [closing, setClosing] = useState<{
    mode: CloseMode;
    preset?: { date: string; locationId: string };
  } | null>(null);
  const [view, setView] = useWeekView();

  const query = useQuery({
    queryKey: ["schedule-week", start],
    queryFn: () =>
      apiFetch(`/schedule/week?start=${start}`, {
        schema: ScheduleWeek,
        auth: true,
      }),
    enabled: canView,
  });

  if (!canView) {
    return (
      <PageShell>
        <Alert variant="destructive">
          <AlertDescription>
            Dir fehlt das Recht, den Schichtplan zu sehen.
          </AlertDescription>
        </Alert>
      </PageShell>
    );
  }

  const go = (date: string) => setParams({ woche: date });
  const thisWeek = mondayOf(today);
  const jumps = Array.from({ length: 5 }, (_, i) => addDays(thisWeek, 7 * i));
  const week = query.data;
  // Arbeitswoche: weekend days only when chosen or something is planned there
  const autoFull = view === "work" && !!week && weekendPlanned(week);
  const shown = autoFull ? days : visibleDays(days, view);

  return (
    <PageShell wide>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-h3 font-bold">Schichtplan</h1>
          <p className="text-muted-foreground">
            KW {isoWeek(start)} · {formatDate(start, false)}–
            {formatDate(addDays(start, 6))}
          </p>
          {week && (
            <PublicationStatus
              week={week}
              editable={edit && start >= thisWeek}
            />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {edit && week && week.locations.length > 0 && (
            <Button size="sm" onClick={() => setCopying(true)}>
              Woche übernehmen
            </Button>
          )}
          {edit && week && week.locations.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPublishing(true)}
            >
              Veröffentlichen
            </Button>
          )}
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPrinting(true)}
            >
              Drucken / PDF
            </Button>
          )}
          {edit && week && week.locations.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setClosing({ mode: "close" })}
            >
              Tage schließen
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => go(addDays(start, -7))}
          >
            ← Vorwoche
          </Button>
          <Button variant="ghost" size="sm" onClick={() => go(thisWeek)}>
            Diese Woche
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => go(addDays(start, 7))}
          >
            Nächste Woche →
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <WeekViewToggle value={view} onChange={setView} />
        {autoFull && (
          <p role="status" className="text-sm text-ink-2">
            Ganze Woche, weil am Wochenende geplant ist.
          </p>
        )}
      </div>
      <nav aria-label="Schnellsprung" className="flex flex-wrap gap-2">
        {jumps.map((w) => (
          <Button
            key={w}
            size="sm"
            variant={w === start ? "default" : "outline"}
            aria-current={w === start ? "true" : undefined}
            onClick={() => go(w)}
          >
            KW {isoWeek(w)}
          </Button>
        ))}
      </nav>
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">
          Nur Ansicht – den Schichtplan ändert die Planerin.
        </p>
      ) : (
        !desktop && (
          <p className="text-sm text-muted-foreground">
            Auf dem Handy nur lesen – geplant wird am PC.
          </p>
        )
      )}

      {query.isPending && (
        <p className="text-muted-foreground">Schichtplan wird geladen …</p>
      )}
      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            Der Schichtplan konnte nicht geladen werden.
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>
              Erneut versuchen
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {week && week.locations.length === 0 && (
        <p className="text-muted-foreground">Noch keine aktiven Standorte.</p>
      )}

      {week && week.locations.length > 1 && (
        <nav aria-label="Standorte" className="flex flex-wrap gap-3 text-sm">
          {week.locations.map((l) => (
            <a
              key={l.id}
              href={`#standort-${l.id}`}
              className="underline underline-offset-4"
            >
              {l.name}
            </a>
          ))}
        </nav>
      )}

      {week?.locations.map((location) => (
        <Card
          key={location.id}
          id={`standort-${location.id}`}
          className="scroll-mt-24"
        >
          <CardHeader>
            <CardTitle>{location.name}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            {location.staffingWindows.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Kein Besetzungsbedarf hinterlegt.{" "}
                <Link
                  to={`/standorte/${location.id}/bedarf`}
                  className="underline underline-offset-4"
                >
                  Bedarf hinterlegen
                </Link>
              </p>
            )}
            <div
              className={cn(
                "grid gap-2",
                shown.length === 7 ? "md:grid-cols-7" : "md:grid-cols-5",
              )}
            >
              {shown.map((d) => (
                <DayCell
                  key={d}
                  location={location}
                  date={d}
                  week={week}
                  range={timeRange(
                    location,
                    shown,
                    week.assignments.filter(
                      (a) => a.locationId === location.id,
                    ),
                    week.overrides,
                  )}
                  editableWeek={edit}
                  onAssign={setShift}
                  onReopen={(preset) => setClosing({ mode: "reopen", preset })}
                />
              ))}
            </div>
            <ScheduleHistory locationId={location.id} week={week} />
          </CardContent>
        </Card>
      ))}

      {canEdit && week && week.locations.length > 0 && (
        <Card>
          <CardContent className="pt-4">
            <CopyList week={week} editable={desktop} />
          </CardContent>
        </Card>
      )}
      {week && <HoursTable week={week} />}
      {week && closing && (
        <CloseDaysDialog
          locations={week.locations}
          mode={closing.mode}
          preset={closing.preset}
          onClose={() => setClosing(null)}
        />
      )}
      {publishing && (
        <PublishDialog
          from={thisWeek}
          preselect={start >= thisWeek ? start : null}
          onClose={() => setPublishing(false)}
        />
      )}
      {printing && (
        <PrintDialog start={start} onClose={() => setPrinting(false)} />
      )}
      {week && copying && (
        <CopyWeekDialog week={week} onClose={() => setCopying(false)} />
      )}
      {week && shift && (
        <AssignDialog
          week={week}
          shift={shift}
          onClose={() => setShift(null)}
        />
      )}
    </PageShell>
  );
}
