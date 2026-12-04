import { z } from "zod";
import {
  ABSENCE_KIND_LABELS,
  Absence,
  AvailabilityRule,
  absencesOn,
  addDays,
  formatDate,
  formatRule,
  IsoDate,
  isoWeek,
  isSoft,
  mondayOf,
  rulesOn,
  SHORT_WEEKDAY,
  weekdayOf,
} from "./availability.js";
import {
  EmployeeLocation,
  isBlockedAt,
  isTrainedAt,
  LocationMode,
  preferenceAt,
} from "./employees.js";
import { TimeOfDay, TimeRange } from "./locations.js";

// Schichtplan (Teil 1): assignments of employees to shifts, plus the pure
// rule engine shared by the UI (hints, ranking) and the API (enforcing blocks).
// Dates "YYYY-MM-DD", times local "HH:MM" (ADR-004 "Planungsdaten mit Kalendertag").

const Version = z.number().int().positive();

export const toMin = (t: string) =>
  Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMin = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const overlaps = (a0: number, a1: number, b0: number, b1: number) =>
  a0 < b1 && b0 < a1;

// --- Schemas -------------------------------------------------------------------
const AssignFields = z.object({
  locationId: z.uuid(),
  employeeId: z.uuid(),
  date: IsoDate,
  start: TimeOfDay,
  end: TimeOfDay,
  shiftStart: TimeOfDay,
  shiftEnd: TimeOfDay,
});
export const AssignInput = AssignFields.extend({
  /** "trotzdem allein einteilen" (040cdd74) — not stored on the row, only in the audit. */
  aloneConfirmed: z.boolean().optional(),
}).refine((v) => v.start < v.end, {
  path: ["end"],
  error: "Das Ende muss nach dem Beginn liegen.",
});
export type AssignInput = z.infer<typeof AssignInput>;

export const Assignment = AssignFields.extend({
  id: z.uuid(),
  version: Version,
  updatedAt: z.iso.datetime({ offset: true }),
});
export type Assignment = z.infer<typeof Assignment>;

const Need = z.object({ qualificationId: z.uuid(), min: z.number().int() });
export type Need = z.infer<typeof Need>;
const StaffWindow = z.object({
  weekday: z.string(),
  start: z.string(),
  end: z.string(),
  people: z.number().int(),
  /** "davon mindestens n mit …" (4a6e2b45) */
  qualifications: z.array(Need).optional(),
});

export const ScheduleLocation = z.object({
  id: z.uuid(),
  name: z.string(),
  openingHours: z.array(TimeRange),
  staffingWindows: z.array(StaffWindow),
});
export type ScheduleLocation = z.infer<typeof ScheduleLocation>;

export const ScheduleEmployee = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  active: z.boolean(),
  isFloater: z.boolean(),
  weeklyTarget: z.number().int(),
  allowedShiftMinutes: z.array(z.number().int()),
  maxDailyMinutes: z.number().int().nullable(),
  locationMode: LocationMode.optional(),
  requiresPartner: z.boolean().optional(),
  qualificationIds: z.array(z.uuid()).optional(),
  locations: z.array(EmployeeLocation),
});
export type ScheduleEmployee = z.infer<typeof ScheduleEmployee>;

// --- Day overrides (Teil 2) ---------------------------------------------------------
export const OVERRIDE_KINDS = [
  "added",
  "changed",
  "cancelled",
  "closed",
] as const;
export const ShiftOverride = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  date: z.string(),
  kind: z.enum(OVERRIDE_KINDS),
  baseStart: z.string().nullable(),
  baseEnd: z.string().nullable(),
  start: z.string().nullable(),
  end: z.string().nullable(),
  people: z.number().int().nullable(),
  /** reason of a closed day (9ebfc3d5) */
  reason: z.string().nullable().optional(),
  version: Version,
  updatedAt: z.iso.datetime({ offset: true }),
});
export type ShiftOverride = z.infer<typeof ShiftOverride>;

const People = z
  .number({ error: "Bitte eine Personenzahl angeben." })
  .int({ error: "Bitte eine ganze Zahl angeben." })
  .min(1, { error: "Mindestens 1 Person." })
  .max(20, { error: "Höchstens 20 Personen." });
const Times = { start: TimeOfDay, end: TimeOfDay, people: People };
const Base = { baseStart: TimeOfDay, baseEnd: TimeOfDay };
const Where = {
  locationId: z.uuid(),
  date: IsoDate,
  removeAssignments: z.boolean().optional(),
};
const startBeforeEnd = (v: object) => {
  const t = v as { start?: string; end?: string };
  return !t.start || !t.end || t.start < t.end;
};

export const OverrideInput = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("added"), ...Where, ...Times }),
    z.object({ kind: z.literal("changed"), ...Where, ...Base, ...Times }),
    z.object({ kind: z.literal("cancelled"), ...Where, ...Base }),
  ])
  .refine(startBeforeEnd, {
    path: ["end"],
    error: "Das Ende muss nach dem Beginn liegen.",
  });
export type OverrideInput = z.infer<typeof OverrideInput>;

export const OverrideTimes = z.object(Times).refine(startBeforeEnd, {
  path: ["end"],
  error: "Das Ende muss nach dem Beginn liegen.",
});
export type OverrideTimes = z.infer<typeof OverrideTimes>;

export const OverrideUpdate = z.union([
  z
    .object({
      ...Times,
      version: Version,
      removeAssignments: z.boolean().optional(),
    })
    .refine(startBeforeEnd, {
      path: ["end"],
      error: "Das Ende muss nach dem Beginn liegen.",
    }),
  z.object({
    cancelled: z.literal(true),
    version: Version,
    removeAssignments: z.boolean().optional(),
  }),
]);
export type OverrideUpdate = z.infer<typeof OverrideUpdate>;

/** GET /schedule/overrides — exceptions of one location from a date on (16bb5be3). */
export const OverrideList = z.object({ overrides: z.array(ShiftOverride) });
export type OverrideList = z.infer<typeof OverrideList>;

// --- Veröffentlichen (f06c5243) ---------------------------------------------------
export const PublishedAssignment = z.object({
  employeeId: z.uuid(),
  locationId: z.uuid(),
  date: z.string(),
  start: z.string(),
  end: z.string(),
});
export type PublishedAssignment = z.infer<typeof PublishedAssignment>;
export const PublishedShift = z.object({
  locationId: z.uuid(),
  date: z.string(),
  start: z.string(),
  end: z.string(),
  people: z.number().int(),
});
export type PublishedShift = z.infer<typeof PublishedShift>;
/** Names and closures as published (1dbc152e) — optional: older snapshots lack them. */
export const PublishedLocation = z.object({ id: z.uuid(), name: z.string() });
export const PublishedEmployee = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
});
export const PublishedClosure = z.object({
  locationId: z.uuid(),
  date: z.string(),
  reason: z.string().nullable(),
});
export const PublicationSnapshot = z.object({
  assignments: z.array(PublishedAssignment),
  shifts: z.array(PublishedShift),
  locations: z.array(PublishedLocation).optional(),
  /** first and last name only — never contact data (1dbc152e AC6) */
  employees: z.array(PublishedEmployee).optional(),
  closures: z.array(PublishedClosure).optional(),
});
export type PublicationSnapshot = z.infer<typeof PublicationSnapshot>;
export const PublicationInfo = z.object({
  publishedAt: z.iso.datetime({ offset: true }),
  actorEmail: z.string().nullable(),
  version: Version,
});
export type PublicationInfo = z.infer<typeof PublicationInfo>;
export const Publication = PublicationInfo.extend({
  weekStart: z.string(),
  snapshot: PublicationSnapshot,
});
export type Publication = z.infer<typeof Publication>;

export const ScheduleWeek = z.object({
  start: z.string(),
  today: z.string(),
  locations: z.array(ScheduleLocation),
  employees: z.array(ScheduleEmployee),
  assignments: z.array(Assignment),
  absences: z.array(Absence),
  rules: z.array(AvailabilityRule),
  overrides: z.array(ShiftOverride).default([]),
  publication: Publication.nullable().optional(),
  /** names of qualifications used by windows or employees, incl. inactive (4a6e2b45) */
  qualifications: z
    .array(z.object({ id: z.uuid(), name: z.string(), active: z.boolean() }))
    .optional(),
});
export type ScheduleWeek = z.infer<typeof ScheduleWeek>;

export const BLOCK_CODES = [
  "past",
  "absence",
  "rule",
  "location_blocked",
  "overlap",
] as const;
export const WARNING_CODES = [
  "wish_off",
  "not_trained",
  "shift_length",
  "max_daily",
  "over_weekly",
  "alone",
  "qualification_missing",
] as const;
export type Reason = {
  code: (typeof BLOCK_CODES)[number] | (typeof WARNING_CODES)[number];
  message: string;
};

// --- Hours ---------------------------------------------------------------------
/** Arbeitszeitgesetz: > 6 h → 30 min, > 9 h → 45 min — on the day's summed gross time. */
export function breakMinutes(dayGross: number): number {
  if (dayGross > 9 * 60) return 45;
  if (dayGross > 6 * 60) return 30;
  return 0;
}
export const grossMinutes = (a: Pick<Assignment, "start" | "end">) =>
  toMin(a.end) - toMin(a.start);

/** Net minutes of a set of assignments, breaks applied per day. */
export function netMinutes(
  assignments: readonly Pick<Assignment, "date" | "start" | "end">[],
): number {
  const byDay = new Map<string, number>();
  for (const a of assignments)
    byDay.set(a.date, (byDay.get(a.date) ?? 0) + grossMinutes(a));
  let total = 0;
  for (const gross of byDay.values()) total += gross - breakMinutes(gross);
  return total;
}

/** "7,5 Std." */
export const hoursText = (minutes: number) =>
  `${(minutes / 60).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Std.`;

export function weekPlan(
  employee: Pick<ScheduleEmployee, "id" | "weeklyTarget">,
  assignments: readonly Assignment[],
) {
  const plannedNet = netMinutes(
    assignments.filter((a) => a.employeeId === employee.id),
  );
  return {
    plannedNet,
    target: employee.weeklyTarget,
    free: employee.weeklyTarget - plannedNet,
  };
}

// --- Rule engine -----------------------------------------------------------------
export type RuleContext = {
  today: string;
  employee: ScheduleEmployee;
  locationId: string;
  /** names for messages */
  locationNames: Record<string, string>;
  absences: readonly Absence[];
  rules: readonly AvailabilityRule[];
  /** all assignments of the week (any employee); the candidate itself must not be included */
  assignments: readonly Assignment[];
};
export type Candidate = { date: string; start: string; end: string };

export function evaluateCandidate(
  ctx: RuleContext,
  c: Candidate,
): { blocks: Reason[]; warnings: Reason[] } {
  const blocks: Reason[] = [];
  const warnings: Reason[] = [];
  const s = toMin(c.start);
  const e = toMin(c.end);
  const emp = ctx.employee;
  const mine = ctx.assignments.filter((a) => a.employeeId === emp.id);

  if (c.date < ctx.today)
    blocks.push({ code: "past", message: "Tag liegt in der Vergangenheit" });

  for (const a of absencesOn(
    ctx.absences.filter((x) => x.employeeId === emp.id),
    c.date,
  )) {
    const hit =
      !a.startTime ||
      !a.endTime ||
      overlaps(s, e, toMin(a.startTime), toMin(a.endTime));
    if (!hit) continue;
    const time = a.startTime ? ` ${a.startTime}–${a.endTime}` : "";
    if (isSoft(a.kind))
      warnings.push({ code: "wish_off", message: `Wunsch frei${time}` });
    else
      blocks.push({
        code: "absence",
        message: `abwesend: ${ABSENCE_KIND_LABELS[a.kind]}${time}`,
      });
  }

  for (const r of rulesOn(
    ctx.rules.filter((x) => x.employeeId === emp.id),
    c.date,
  )) {
    const r0 = r.startTime ? toMin(r.startTime) : 0;
    const r1 = r.endTime ? toMin(r.endTime) : 24 * 60;
    if (overlaps(s, e, r0, r1))
      blocks.push({
        code: "rule",
        message: `nicht verfügbar ${formatRule(r)}`,
      });
  }

  if (isBlockedAt(emp, ctx.locationId)) {
    blocks.push({
      code: "location_blocked",
      message:
        emp.locationMode === "only_selected"
          ? "nicht für diesen Standort freigegeben"
          : "am Standort gesperrt",
    });
  }

  for (const a of mine.filter((x) => x.date === c.date)) {
    if (overlaps(s, e, toMin(a.start), toMin(a.end))) {
      blocks.push({
        code: "overlap",
        message: `zeitgleich in ${ctx.locationNames[a.locationId] ?? "anderem Standort"} ${a.start}–${a.end}`,
      });
    }
  }

  if (!isTrainedAt(emp, ctx.locationId))
    warnings.push({ code: "not_trained", message: "nicht eingearbeitet" });

  const gross = e - s;
  if (
    emp.allowedShiftMinutes.length > 0 &&
    !emp.allowedShiftMinutes.includes(gross)
  ) {
    warnings.push({
      code: "shift_length",
      message: `Schichtlänge ${hoursText(gross)} nicht im Vertrag (${emp.allowedShiftMinutes.map((m) => hoursText(m).replace(" Std.", "")).join(" / ")} Std.)`,
    });
  }
  const dayGross =
    mine
      .filter((a) => a.date === c.date)
      .reduce((sum, a) => sum + grossMinutes(a), 0) + gross;
  if (emp.maxDailyMinutes !== null && dayGross > emp.maxDailyMinutes) {
    warnings.push({
      code: "max_daily",
      message: `über max. ${hoursText(emp.maxDailyMinutes)} pro Tag (${hoursText(dayGross)})`,
    });
  }
  const weekStart = mondayOf(c.date);
  const inWeek = mine.filter(
    (a) => a.date >= weekStart && a.date <= addDays(weekStart, 6),
  );
  const net = netMinutes([
    ...inWeek,
    { date: c.date, start: c.start, end: c.end },
  ]);
  if (net > emp.weeklyTarget) {
    warnings.push({
      code: "over_weekly",
      message: `Wochenstunden über Soll (${hoursText(net)} / ${hoursText(emp.weeklyTarget)})`,
    });
  }
  return { blocks, warnings };
}

// --- Effective shifts of a day (standard demand + day overrides) ------------------
export type EffectiveShift = {
  start: string;
  end: string;
  people: number;
  source: "standard" | "added" | "changed";
  base?: { start: string; end: string };
  override?: ShiftOverride;
  /** qualification demand (4a6e2b45): from the window, inherited by a changed shift */
  qualifications: Need[];
};
export type CancelledShift = {
  base: { start: string; end: string };
  override: ShiftOverride;
  baseExists: boolean;
};

export function effectiveShifts(
  location:
    | Pick<ScheduleLocation, "id" | "staffingWindows">
    | Pick<ScheduleLocation, "staffingWindows">,
  date: string,
  overrides: readonly ShiftOverride[] = [],
): {
  shifts: EffectiveShift[];
  cancelled: CancelledShift[];
  /** the whole day is closed (9ebfc3d5) — no shifts at all */
  closed?: ShiftOverride;
} {
  const day = weekdayOf(date);
  const locId = "id" in location ? location.id : undefined;
  const all = overrides.filter(
    (o) => o.date === date && (locId === undefined || o.locationId === locId),
  );
  const closed = all.find((o) => o.kind === "closed");
  if (closed) return { shifts: [], cancelled: [], closed };
  const mine = all;
  const byBase = (start: string, end: string) =>
    mine.find(
      (o) => o.kind !== "added" && o.baseStart === start && o.baseEnd === end,
    );
  const windows = location.staffingWindows.filter((w) => w.weekday === day);
  const shifts: EffectiveShift[] = [];
  // Overrides whose standard shift was edited later in the demand keep owning
  // that slot (PO: "Abweichung gilt weiter, Änderung wirkt nur auf Tage ohne
  // Abweichung"). Demand windows have no identity, so a new standard window
  // that shares its start or end with such an orphaned base counts as the same
  // shift and is suppressed on that day.
  const orphans = mine.filter(
    (o) =>
      o.kind !== "added" &&
      !windows.some((w) => w.start === o.baseStart && w.end === o.baseEnd),
  );
  const ownedByOrphan = (w: { start: string; end: string }) =>
    orphans.some((o) => o.baseStart === w.start || o.baseEnd === w.end);
  for (const w of windows) {
    const o = byBase(w.start, w.end);
    if (!o && ownedByOrphan(w)) continue;
    if (!o)
      shifts.push({
        start: w.start,
        end: w.end,
        people: w.people,
        source: "standard",
        qualifications: w.qualifications ?? [],
      });
    else if (o.kind === "changed")
      shifts.push({
        start: o.start as string,
        end: o.end as string,
        people: o.people as number,
        source: "changed",
        base: { start: w.start, end: w.end },
        override: o,
        // inherited, never more than the shift's people
        qualifications: (w.qualifications ?? []).map((q) => ({
          ...q,
          min: Math.min(q.min, o.people as number),
        })),
      });
  }
  // a changed override whose base vanished from the demand still applies (PO)
  for (const o of mine.filter((x) => x.kind === "changed")) {
    if (!windows.some((w) => w.start === o.baseStart && w.end === o.baseEnd)) {
      shifts.push({
        start: o.start as string,
        end: o.end as string,
        people: o.people as number,
        source: "changed",
        base: { start: o.baseStart as string, end: o.baseEnd as string },
        override: o,
        qualifications: [],
      });
    }
  }
  for (const o of mine.filter((x) => x.kind === "added")) {
    shifts.push({
      start: o.start as string,
      end: o.end as string,
      people: o.people as number,
      source: "added",
      override: o,
      qualifications: [],
    });
  }
  const cancelled = mine
    .filter((o) => o.kind === "cancelled")
    .map((o) => ({
      base: { start: o.baseStart as string, end: o.baseEnd as string },
      override: o,
      baseExists: windows.some(
        (w) => w.start === o.baseStart && w.end === o.baseEnd,
      ),
    }));
  shifts.sort(
    (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end),
  );
  return { shifts, cancelled };
}

// --- Picking a shift in the timeline (story 16bb5be3) -------------------------------
export type ShiftAt = EffectiveShift & { gap: number };

/**
 * Effective shifts covering `minute` (start <= minute < end), ordered by the
 * largest gap at that minute; ties: earlier start, then the shorter shift.
 * gap = people − assignments anchored to the shift that cover the minute.
 */
export function shiftsAt(
  location: Pick<ScheduleLocation, "id" | "staffingWindows">,
  date: string,
  overrides: readonly ShiftOverride[],
  assignments: readonly Pick<
    Assignment,
    "locationId" | "date" | "start" | "end" | "shiftStart" | "shiftEnd"
  >[],
  minute: number,
): ShiftAt[] {
  const { shifts } = effectiveShifts(location, date, overrides);
  return shifts
    .filter((sh) => toMin(sh.start) <= minute && minute < toMin(sh.end))
    .map((sh) => {
      const covering = assignments.filter(
        (a) =>
          a.locationId === location.id &&
          a.date === date &&
          a.shiftStart === sh.start &&
          a.shiftEnd === sh.end &&
          toMin(a.start) <= minute &&
          minute < toMin(a.end),
      ).length;
      return { ...sh, gap: sh.people - covering };
    })
    .sort(
      (a, b) =>
        b.gap - a.gap ||
        toMin(a.start) - toMin(b.start) ||
        toMin(a.end) - toMin(b.end),
    );
}

export const SNAP_MINUTES = 30;

/**
 * A dragged range [a, b] (minutes, either direction) snapped outward to the
 * 30-minute grid (at least one step) and clipped to `shift`.
 */
export function snapRange(
  a: number,
  b: number,
  shift: { start: string; end: string },
  step = SNAP_MINUTES,
): { start: string; end: string; clipped: boolean } {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  let start = Math.floor(lo / step) * step;
  let end = Math.ceil(hi / step) * step;
  if (end - start < step) end = start + step;
  const s0 = toMin(shift.start);
  const e0 = toMin(shift.end);
  // Snapping alone must not count as clipping: only the raw drag is compared.
  const clipped = lo < s0 || hi > e0;
  start = Math.max(start, s0);
  end = Math.min(end, e0);
  if (end <= start) {
    start = s0;
    end = Math.min(e0, s0 + step);
  }
  return { start: fromMin(start), end: fromMin(end), clipped };
}

/** Assignment time is fine inside the opening hours, or inside the effective shift it is anchored to. */
export function assignmentWindowOk(
  location: Pick<ScheduleLocation, "openingHours" | "staffingWindows"> & {
    id?: string;
  },
  overrides: readonly ShiftOverride[],
  a: Pick<Assignment, "date" | "start" | "end" | "shiftStart" | "shiftEnd">,
): boolean {
  if (insideOpening(location, a.date, a.start, a.end)) return true;
  const shift = effectiveShifts(location, a.date, overrides).shifts.find(
    (s) => s.start === a.shiftStart && s.end === a.shiftEnd,
  );
  return !!shift && shift.start <= a.start && a.end <= shift.end;
}

/**
 * Assignments anchored to a shift whose times change: those that still fit
 * the new times are kept (re-anchored), the rest must be removed after a
 * confirmation. `to = null` = the shift disappears (cancel / delete).
 */
export function affectedAssignments(
  assignments: readonly Assignment[],
  locationId: string,
  date: string,
  anchor: { start: string; end: string },
  to: { start: string; end: string } | null,
): { keep: Assignment[]; remove: Assignment[] } {
  const anchored = assignments.filter(
    (a) =>
      a.locationId === locationId &&
      a.date === date &&
      a.shiftStart === anchor.start &&
      a.shiftEnd === anchor.end,
  );
  if (!to) return { keep: [], remove: anchored };
  const fits = (a: Assignment) => to.start <= a.start && a.end <= to.end;
  return {
    keep: anchored.filter(fits),
    remove: anchored.filter((a) => !fits(a)),
  };
}

// --- Coverage ----------------------------------------------------------------------
export type CoverageStatus = "covered" | "gap" | "over";
export type CoverageSegment = {
  start: string;
  end: string;
  required: number;
  assigned: number;
  status: CoverageStatus;
};

/** Minute-exact coverage of one location and day: summed demand vs assigned people. */
export function coverageFor(
  location: Pick<ScheduleLocation, "openingHours" | "staffingWindows"> & {
    id?: string;
  },
  date: string,
  assignments: readonly Pick<Assignment, "date" | "start" | "end">[],
  overrides: readonly ShiftOverride[] = [],
): CoverageSegment[] {
  const windows = effectiveShifts(location, date, overrides).shifts;
  const asg = assignments.filter((a) => a.date === date);
  const bounds = [
    ...new Set(
      [...windows, ...asg].flatMap((r) => [toMin(r.start), toMin(r.end)]),
    ),
  ].sort((a, b) => a - b);
  const out: CoverageSegment[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const s = bounds[i] as number;
    const e = bounds[i + 1] as number;
    const required = windows
      .filter((w) => toMin(w.start) <= s && e <= toMin(w.end))
      .reduce((n, w) => n + w.people, 0);
    const assigned = asg.filter(
      (a) => toMin(a.start) <= s && e <= toMin(a.end),
    ).length;
    if (required === 0 && assigned === 0) continue;
    const status: CoverageStatus =
      assigned < required ? "gap" : assigned > required ? "over" : "covered";
    const prev = out.at(-1);
    if (
      prev &&
      toMin(prev.end) === s &&
      prev.required === required &&
      prev.assigned === assigned
    )
      prev.end = fromMin(e);
    else
      out.push({
        start: fromMin(s),
        end: fromMin(e),
        required,
        assigned,
        status,
      });
  }
  return out;
}

/** "gedeckt" | "Lücke 08:00–10:00 (1 fehlt)" … */
export function coverageText(segments: readonly CoverageSegment[]): {
  status: CoverageStatus | "none";
  lines: string[];
} {
  if (segments.length === 0) return { status: "none", lines: [] };
  const gaps = segments.filter((s) => s.status === "gap");
  const over = segments.filter((s) => s.status === "over");
  if (gaps.length === 0 && over.length === 0)
    return { status: "covered", lines: ["gedeckt"] };
  const lines = [
    ...gaps.map(
      (g) => `Lücke ${g.start}–${g.end} (${g.required - g.assigned} fehlt)`,
    ),
    ...over.map(
      (o) => `überbesetzt ${o.start}–${o.end} (+${o.assigned - o.required})`,
    ),
  ];
  return { status: gaps.length > 0 ? "gap" : "over", lines };
}

/** "passt nicht mehr": the shift no longer exists that day, or the time left the opening hours. */
export function isOutdated(
  a: Pick<Assignment, "date" | "start" | "end" | "shiftStart" | "shiftEnd">,
  location: Pick<ScheduleLocation, "openingHours" | "staffingWindows"> & {
    id?: string;
  },
  overrides: readonly ShiftOverride[] = [],
): boolean {
  const shiftExists = effectiveShifts(location, a.date, overrides).shifts.some(
    (s) => s.start === a.shiftStart && s.end === a.shiftEnd,
  );
  return !shiftExists || !assignmentWindowOk(location, overrides, a);
}

export function insideOpening(
  location: Pick<ScheduleLocation, "openingHours">,
  date: string,
  start: string,
  end: string,
): boolean {
  const day = weekdayOf(date);
  return location.openingHours.some(
    (o) => o.weekday === day && o.start <= start && end <= o.end,
  );
}

// --- Ranking -----------------------------------------------------------------------
export type RankedCandidate = {
  employee: ScheduleEmployee;
  blocks: Reason[];
  warnings: Reason[];
  free: number;
};

/** Active employees, best fit first: not blocked, trained, preferred, most free hours, name. */
export function rankCandidates(
  week: Pick<
    ScheduleWeek,
    "today" | "employees" | "assignments" | "absences" | "rules" | "locations"
  > &
    Partial<Pick<ScheduleWeek, "overrides" | "qualifications">>,
  locationId: string,
  c: Candidate,
): RankedCandidate[] {
  const names = Object.fromEntries(week.locations.map((l) => [l.id, l.name]));
  const loc = week.locations.find((l) => l.id === locationId);
  const gaps = loc
    ? qualificationGaps(
        loc,
        c.date,
        week.assignments,
        week.overrides ?? [],
        week.employees,
      )
    : [];
  const filling = new Set<string>();
  return week.employees
    .filter((e) => e.active)
    .map((employee) => {
      const { blocks, warnings } = evaluateCandidate(
        {
          today: week.today,
          employee,
          locationId,
          locationNames: names,
          absences: week.absences,
          rules: week.rules,
          assignments: week.assignments,
        },
        c,
      );
      // Qualifikationsbedarf (4a6e2b45): fills a gap → ranked up, else a hint
      const overlapping = gaps.filter((g) =>
        overlaps(toMin(c.start), toMin(c.end), toMin(g.start), toMin(g.end)),
      );
      const has = new Set(employee.qualificationIds ?? []);
      if (overlapping.some((g) => has.has(g.qualificationId)))
        filling.add(employee.id);
      for (const qid of new Set(overlapping.map((g) => g.qualificationId))) {
        if (has.has(qid)) continue;
        const worst = overlapping
          .filter((g) => g.qualificationId === qid)
          .sort((a, b) => a.present - a.required - (b.present - b.required))[0];
        if (!worst) continue;
        const q = (week.qualifications ?? []).find((x) => x.id === qid);
        warnings.push({
          code: "qualification_missing",
          message: `${q?.name ?? "Qualifikation"} fehlt noch (${worst.present} von ${worst.required})`,
        });
      }
      if (
        isAlone(
          { employeeId: employee.id, locationId, ...c },
          {
            employees: week.employees,
            assignments: week.assignments,
            absences: week.absences,
            rules: week.rules,
          },
        )
      )
        warnings.push({ code: "alone", message: ALONE_WARNING });
      return {
        employee,
        blocks,
        warnings,
        free: weekPlan(employee, week.assignments).free,
      };
    })
    .sort((a, b) => {
      const score = (r: RankedCandidate) => [
        r.blocks.length > 0 ? 1 : 0,
        filling.has(r.employee.id) ? 0 : 1,
        isTrainedAt(r.employee, locationId) ? 0 : 1,
        preferenceAt(r.employee, locationId) === "preferred" ? 0 : 1,
      ];
      const [a0, aq, a1, a2] = score(a);
      const [b0, bq, b1, b2] = score(b);
      return (
        (a0 as number) - (b0 as number) ||
        (aq as number) - (bq as number) ||
        (a1 as number) - (b1 as number) ||
        (a2 as number) - (b2 as number) ||
        b.free - a.free ||
        a.employee.lastName.localeCompare(b.employee.lastName, "de") ||
        a.employee.firstName.localeCompare(b.employee.firstName, "de")
      );
    });
}

/** Today in Europe/Berlin as YYYY-MM-DD (server and browser). */
export const todayInBerlin = (now: Date = new Date()) =>
  now.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

export const DeactivateBody = z.object({
  version: Version,
  /** Remove assignments from tomorrow on and deactivate in one step. */
  removeAssignments: z.boolean().optional(),
});

// --- Teil 3: copy a template week into up to 4 target weeks -----------------------
const isMonday = (d: string) => weekdayOf(d) === "mon";
export const MAX_COPY_TARGETS = 4;

export const CopyInput = z
  .object({
    sourceStart: IsoDate.refine(isMonday, "Die Woche muss am Montag beginnen."),
    targetStarts: z
      .array(IsoDate.refine(isMonday, "Die Woche muss am Montag beginnen."))
      .min(1, "Bitte mindestens eine Zielwoche wählen.")
      .max(MAX_COPY_TARGETS, `Höchstens ${MAX_COPY_TARGETS} Zielwochen.`),
    locationIds: z
      .array(z.uuid())
      .min(1, "Bitte mindestens einen Standort wählen."),
  })
  .refine((v) => new Set(v.targetStarts).size === v.targetStarts.length, {
    path: ["targetStarts"],
    error: "Jede Zielwoche nur einmal.",
  })
  .refine((v) => !v.targetStarts.includes(v.sourceStart), {
    path: ["targetStarts"],
    error: "Die Quellwoche kann nicht Zielwoche sein.",
  });
export type CopyInput = z.infer<typeof CopyInput>;

export const COPY_SKIP_REASONS = [
  "absence",
  "rule",
  "location_blocked",
  "overlap",
  "inactive",
  "no_shift",
  "full",
  "closed",
] as const;
export const CopySkip = z.object({
  employeeId: z.uuid(),
  employeeName: z.string(),
  locationId: z.uuid(),
  locationName: z.string(),
  date: IsoDate,
  start: TimeOfDay,
  end: TimeOfDay,
  reason: z.enum(COPY_SKIP_REASONS),
  message: z.string(),
});
export type CopySkip = z.infer<typeof CopySkip>;

export const ScheduleCopy = z.object({
  id: z.uuid(),
  sourceStart: IsoDate,
  targetStarts: z.array(IsoDate),
  locationIds: z.array(z.uuid()),
  copied: z.number().int(),
  remaining: z.number().int(),
  actorEmail: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  undoneAt: z.iso.datetime({ offset: true }).nullable(),
  version: Version,
});
export type ScheduleCopy = z.infer<typeof ScheduleCopy>;

export const CopyResult = z.object({
  copy: ScheduleCopy.nullable(),
  copied: z.number().int(),
  alreadyPresent: z.number().int(),
  skipped: z.array(CopySkip),
});
export type CopyResult = z.infer<typeof CopyResult>;

export type CopyPlan = {
  create: AssignInput[];
  alreadyPresent: number;
  skipped: CopySkip[];
};

/**
 * Pure plan of a week copy (story 4456a836). Walks the source assignments of
 * the chosen locations by date/start and maps each to the same weekday of every
 * target week. Hard blocks, missing and full shifts are skipped and listed;
 * soft warnings never stop it. Planned assignments count for the next checks.
 */
export function planCopy(p: {
  source: ScheduleWeek;
  targets: readonly ScheduleWeek[];
  locationIds: readonly string[];
  today: string;
}): CopyPlan {
  const create: AssignInput[] = [];
  const skipped: CopySkip[] = [];
  let alreadyPresent = 0;
  const sourceAsg = p.source.assignments
    .filter((a) => p.locationIds.includes(a.locationId))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.start.localeCompare(b.start) ||
        a.end.localeCompare(b.end),
    );
  const sourceName = (id: string) => {
    const e = p.source.employees.find((x) => x.id === id);
    return e ? `${e.lastName}, ${e.firstName}` : "unbekannt";
  };
  for (const target of p.targets) {
    // working copy: planned assignments become visible to the following checks
    const planned: Assignment[] = [...target.assignments];
    const locationNames = Object.fromEntries(
      target.locations.map((l) => [l.id, l.name]),
    );
    for (const src of sourceAsg) {
      const offset = Math.round(
        (Date.parse(src.date) - Date.parse(p.source.start)) / 86_400_000,
      );
      const date = addDays(target.start, offset);
      if (date < p.today) continue;
      const cand = {
        locationId: src.locationId,
        employeeId: src.employeeId,
        date,
        start: src.start,
        end: src.end,
        shiftStart: src.shiftStart,
        shiftEnd: src.shiftEnd,
      };
      const location = target.locations.find((l) => l.id === src.locationId);
      const skip = (reason: CopySkip["reason"], message: string) =>
        skipped.push({
          employeeId: src.employeeId,
          employeeName: sourceName(src.employeeId),
          locationId: src.locationId,
          locationName:
            location?.name ??
            p.source.locations.find((l) => l.id === src.locationId)?.name ??
            "unbekannt",
          date,
          start: src.start,
          end: src.end,
          reason,
          message,
        });
      if (
        planned.some(
          (a) =>
            a.employeeId === cand.employeeId &&
            a.locationId === cand.locationId &&
            a.date === date &&
            a.start === cand.start &&
            a.end === cand.end,
        )
      ) {
        alreadyPresent++;
        continue;
      }
      const employee = target.employees.find((e) => e.id === src.employeeId);
      if (!employee?.active) {
        skip("inactive", "nicht mehr aktiv");
        continue;
      }
      if (!location) {
        skip("no_shift", "Standort nicht aktiv");
        continue;
      }
      const day = effectiveShifts(location, date, target.overrides);
      if (day.closed) {
        skip(
          "closed",
          day.closed.reason
            ? `Tag geschlossen (${day.closed.reason})`
            : "Tag geschlossen",
        );
        continue;
      }
      const shift = day.shifts.find(
        (s) => s.start === cand.shiftStart && s.end === cand.shiftEnd,
      );
      if (!shift || !assignmentWindowOk(location, target.overrides, cand)) {
        skip("no_shift", "Schicht gibt es an dem Tag nicht");
        continue;
      }
      const anchored = planned.filter(
        (a) =>
          a.locationId === location.id &&
          a.date === date &&
          a.shiftStart === shift.start &&
          a.shiftEnd === shift.end,
      ).length;
      if (anchored >= shift.people) {
        skip("full", `Schicht schon voll (${anchored} / ${shift.people})`);
        continue;
      }
      const { blocks } = evaluateCandidate(
        {
          today: p.today,
          employee,
          locationId: location.id,
          locationNames,
          absences: target.absences,
          rules: target.rules,
          assignments: planned,
        },
        cand,
      );
      const block = blocks.find((b) => b.code !== "past");
      if (block) {
        skip(block.code as CopySkip["reason"], block.message);
        continue;
      }
      create.push(cand);
      planned.push({
        ...cand,
        id: `00000000-0000-7000-8000-${String(create.length).padStart(12, "0")}`,
        version: 1,
        updatedAt: new Date(0).toISOString(),
      });
    }
  }
  return { create, alreadyPresent, skipped };
}

// --- "nur in Doppelbesetzung" (story 040cdd74) -------------------------------------
export const ALONE_WARNING = "wäre allein am Standort (nur in Doppelbesetzung)";
export const ALONE_NOTE = "Konflikt: allein am Standort";

export type AloneContext = Pick<
  ScheduleWeek,
  "employees" | "assignments" | "absences" | "rules"
>;
type AloneTarget = Pick<
  Assignment,
  "employeeId" | "locationId" | "date" | "start" | "end"
> & { id?: string };
export type AloneAbsence = {
  employeeId: string;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
};
export type AloneChange = {
  removedIds?: readonly string[];
  absence?: AloneAbsence;
};

/** A hard absence or an availability rule of the employee overlaps `b`. */
function unavailable(
  ctx: Pick<AloneContext, "absences" | "rules">,
  b: Pick<Assignment, "employeeId" | "date" | "start" | "end">,
  extra?: AloneAbsence,
): boolean {
  const s = toMin(b.start);
  const e = toMin(b.end);
  const hits = (a: { startTime?: string | null; endTime?: string | null }) =>
    !a.startTime ||
    !a.endTime ||
    overlaps(s, e, toMin(a.startTime), toMin(a.endTime));
  const absences = absencesOn(
    ctx.absences.filter(
      (x) => x.employeeId === b.employeeId && !isSoft(x.kind),
    ),
    b.date,
  );
  if (absences.some(hits)) return true;
  if (
    extra &&
    extra.employeeId === b.employeeId &&
    extra.startDate <= b.date &&
    b.date <= extra.endDate &&
    hits(extra)
  )
    return true;
  return rulesOn(
    ctx.rules.filter((x) => x.employeeId === b.employeeId),
    b.date,
  ).some((r) =>
    overlaps(
      s,
      e,
      r.startTime ? toMin(r.startTime) : 0,
      r.endTime ? toMin(r.endTime) : 24 * 60,
    ),
  );
}

/**
 * true if the employee of `a` must not be alone ("nur in Doppelbesetzung") and
 * no other active, available person at the same location overlaps `a` even
 * partly. Two rule holders cover each other (PO).
 */
export function isAlone(
  a: AloneTarget,
  ctx: AloneContext,
  change: AloneChange = {},
): boolean {
  const employee = ctx.employees.find((e) => e.id === a.employeeId);
  if (!employee?.requiresPartner) return false;
  const removed = new Set(change.removedIds ?? []);
  const s = toMin(a.start);
  const e = toMin(a.end);
  return !ctx.assignments.some(
    (b) =>
      b.id !== a.id &&
      !removed.has(b.id) &&
      b.employeeId !== a.employeeId &&
      b.locationId === a.locationId &&
      b.date === a.date &&
      overlaps(s, e, toMin(b.start), toMin(b.end)) &&
      ctx.employees.some((x) => x.id === b.employeeId && x.active) &&
      !unavailable(ctx, b, change.absence),
  );
}

/** Assignments not alone now that would be alone after `change` (removed ones excluded). */
export function leftAlone(
  ctx: AloneContext,
  change: AloneChange,
): Assignment[] {
  const removed = new Set(change.removedIds ?? []);
  return ctx.assignments
    .filter(
      (a) => !removed.has(a.id) && !isAlone(a, ctx) && isAlone(a, ctx, change),
    )
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start),
    );
}

export const AloneImpactEntry = z.object({
  employeeId: z.uuid(),
  employeeName: z.string(),
  locationId: z.uuid(),
  locationName: z.string(),
  date: z.string(),
  start: z.string(),
  end: z.string(),
});
export type AloneImpactEntry = z.infer<typeof AloneImpactEntry>;
export const AloneImpact = z.object({ entries: z.array(AloneImpactEntry) });
export type AloneImpact = z.infer<typeof AloneImpact>;

export function aloneEntries(
  list: readonly Assignment[],
  ctx: Pick<ScheduleWeek, "employees" | "locations">,
): AloneImpactEntry[] {
  return list.map((a) => {
    const e = ctx.employees.find((x) => x.id === a.employeeId);
    return {
      employeeId: a.employeeId,
      employeeName: e ? `${e.firstName} ${e.lastName}` : "unbekannt",
      locationId: a.locationId,
      locationName:
        ctx.locations.find((l) => l.id === a.locationId)?.name ?? "unbekannt",
      date: a.date,
      start: a.start,
      end: a.end,
    };
  });
}

/** "Anna Berg wäre dann allein: Gebäude 21 Mi 18.11. 08:00–12:00" */
export const aloneLine = (x: AloneImpactEntry) =>
  `${x.employeeName} wäre dann allein: ${x.locationName} ${SHORT_WEEKDAY[weekdayOf(x.date)]} ${formatDate(x.date, false)} ${x.start}–${x.end}`;

// --- Veröffentlichen (f06c5243): snapshot and diff ------------------------------------
export const MAX_PUBLISH_WEEKS = 12;
const isMondayDate = (d: string) => weekdayOf(d) === "mon";
export const PublishInput = z
  .object({
    weeks: z
      .array(
        z.object({
          start: IsoDate.refine(
            isMondayDate,
            "Die Woche muss am Montag beginnen.",
          ),
          version: Version.nullable(),
        }),
      )
      .min(1, "Bitte mindestens eine Woche wählen.")
      .max(MAX_PUBLISH_WEEKS, `Höchstens ${MAX_PUBLISH_WEEKS} Wochen.`),
  })
  .refine((v) => new Set(v.weeks.map((w) => w.start)).size === v.weeks.length, {
    path: ["weeks"],
    error: "Jede Woche nur einmal.",
  });
export type PublishInput = z.infer<typeof PublishInput>;

export const PublicationWeek = z.object({
  start: z.string(),
  publication: PublicationInfo.nullable(),
  changes: z.array(z.string()),
});
export type PublicationWeek = z.infer<typeof PublicationWeek>;
export const PublicationList = z.object({ weeks: z.array(PublicationWeek) });
export type PublicationList = z.infer<typeof PublicationList>;

/**
 * Snapshot of one week (Mon–Sun) of all active locations in `data`, with the
 * names and closure reasons the print needs (1dbc152e).
 */
export function buildSnapshot(
  data: Pick<ScheduleWeek, "locations" | "assignments" | "overrides"> &
    Partial<Pick<ScheduleWeek, "employees">>,
  weekStart: string,
): PublicationSnapshot {
  const end = addDays(weekStart, 6);
  const assignments = data.assignments
    .filter((a) => a.date >= weekStart && a.date <= end)
    .map(({ employeeId, locationId, date, start, end }) => ({
      employeeId,
      locationId,
      date,
      start,
      end,
    }))
    .sort(byPlace);
  const shifts: PublishedShift[] = [];
  for (const l of data.locations)
    for (let i = 0; i < 7; i++) {
      const date = addDays(weekStart, i);
      for (const s of effectiveShifts(l, date, data.overrides).shifts)
        shifts.push({
          locationId: l.id,
          date,
          start: s.start,
          end: s.end,
          people: s.people,
        });
    }
  const assigned = new Set(assignments.map((a) => a.employeeId));
  const locationIds = new Set(data.locations.map((l) => l.id));
  return {
    assignments,
    shifts: shifts.sort(byPlace),
    locations: data.locations.map(({ id, name }) => ({ id, name })),
    employees: (data.employees ?? [])
      .filter((e) => assigned.has(e.id))
      .map(({ id, firstName, lastName }) => ({ id, firstName, lastName })),
    closures: data.overrides
      .filter(
        (o) =>
          o.kind === "closed" &&
          o.date >= weekStart &&
          o.date <= end &&
          locationIds.has(o.locationId),
      )
      .map((o) => ({
        locationId: o.locationId,
        date: o.date,
        reason: o.reason ?? null,
      }))
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.locationId.localeCompare(b.locationId),
      ),
  };
}

const byPlace = (
  a: { locationId: string; date: string; start: string; end: string },
  b: { locationId: string; date: string; start: string; end: string },
) =>
  a.date.localeCompare(b.date) ||
  a.locationId.localeCompare(b.locationId) ||
  a.start.localeCompare(b.start) ||
  a.end.localeCompare(b.end);

type Times = { start: string; end: string };
type ShiftTimes = Times & { people: number };
export type ShiftChange = {
  locationId: string;
  date: string;
  kind: "added" | "changed" | "cancelled";
  before?: ShiftTimes;
  after?: ShiftTimes;
};
export type PublicationDiff = {
  added: Assignment[];
  timeChanged: { assignment: Assignment; before: Times }[];
  removed: PublishedAssignment[];
  shifts: ShiftChange[];
  count: number;
};

const sameAsg = (a: PublishedAssignment, b: PublishedAssignment) =>
  a.employeeId === b.employeeId &&
  a.locationId === b.locationId &&
  a.date === b.date;

/**
 * Current week vs. the published snapshot — a pure diff, so "out and in again
 * identically" is no change (AC3). Matching is greedy and ordered by time.
 */
export function publicationDiff(
  week: Pick<ScheduleWeek, "locations" | "assignments" | "overrides" | "start">,
  snap: PublicationSnapshot,
): PublicationDiff {
  const end = addDays(week.start, 6);
  const current = week.assignments
    .filter((a) => a.date >= week.start && a.date <= end)
    .sort(byPlace);
  const left = [...snap.assignments].sort(byPlace);
  const rest: Assignment[] = [];
  for (const a of current) {
    const i = left.findIndex(
      (p) => sameAsg(p, a) && p.start === a.start && p.end === a.end,
    );
    if (i >= 0) left.splice(i, 1);
    else rest.push(a);
  }
  const added: Assignment[] = [];
  const timeChanged: PublicationDiff["timeChanged"] = [];
  for (const a of rest) {
    const i = left.findIndex(
      (p) =>
        sameAsg(p, a) &&
        overlaps(toMin(a.start), toMin(a.end), toMin(p.start), toMin(p.end)),
    );
    if (i >= 0) {
      const [p] = left.splice(i, 1) as [PublishedAssignment];
      timeChanged.push({
        assignment: a,
        before: { start: p.start, end: p.end },
      });
    } else added.push(a);
  }
  const removed = left;

  // shifts per location and day
  const now = buildSnapshot(week, week.start).shifts;
  const before = [...snap.shifts];
  const newOnes: PublishedShift[] = [];
  for (const s of now) {
    const i = before.findIndex(
      (p) =>
        p.locationId === s.locationId &&
        p.date === s.date &&
        p.start === s.start &&
        p.end === s.end &&
        p.people === s.people,
    );
    if (i >= 0) before.splice(i, 1);
    else newOnes.push(s);
  }
  const shifts: ShiftChange[] = [];
  const t = (s: PublishedShift): ShiftTimes => ({
    start: s.start,
    end: s.end,
    people: s.people,
  });
  for (const s of newOnes) {
    const i = before.findIndex(
      (p) =>
        p.locationId === s.locationId &&
        p.date === s.date &&
        (p.start === s.start || p.end === s.end),
    );
    if (i >= 0) {
      const [p] = before.splice(i, 1) as [PublishedShift];
      shifts.push({
        locationId: s.locationId,
        date: s.date,
        kind: "changed",
        before: t(p),
        after: t(s),
      });
    } else
      shifts.push({
        locationId: s.locationId,
        date: s.date,
        kind: "added",
        after: t(s),
      });
  }
  for (const p of before)
    shifts.push({
      locationId: p.locationId,
      date: p.date,
      kind: "cancelled",
      before: t(p),
    });
  shifts.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.locationId.localeCompare(b.locationId) ||
      (a.after ?? a.before)?.start.localeCompare(
        (b.after ?? b.before)?.start ?? "",
      ) ||
      0,
  );
  return {
    added,
    timeChanged,
    removed,
    shifts,
    count: added.length + timeChanged.length + removed.length + shifts.length,
  };
}

/** German lines for the publish dialog (AC4). */
export function changeLines(
  diff: PublicationDiff,
  names: {
    employee: (id: string) => string;
    location: (id: string) => string;
  },
): string[] {
  const day = (d: string) =>
    `${SHORT_WEEKDAY[weekdayOf(d)]} ${formatDate(d, false)}`;
  const who = (a: PublishedAssignment) =>
    `${names.employee(a.employeeId)} · ${names.location(a.locationId)} · ${day(a.date)}`;
  type Line = { key: string; text: string };
  const lines: Line[] = [
    ...diff.added.map((a) => ({
      key: `${a.date}${a.start}`,
      text: `neu: ${who(a)} ${a.start}–${a.end}`,
    })),
    ...diff.timeChanged.map(({ assignment: a, before: b }) => ({
      key: `${a.date}${a.start}`,
      text: `Zeit geändert: ${who(a)} ${a.start}–${a.end} (vorher ${b.start}–${b.end})`,
    })),
    ...diff.removed.map((a) => ({
      key: `${a.date}${a.start}`,
      text: `ausgeteilt: ${who(a)} ${a.start}–${a.end}`,
    })),
    ...diff.shifts.map((s) => {
      const where = `${names.location(s.locationId)} · ${day(s.date)}`;
      const x = (v?: ShiftTimes) =>
        v ? `${v.start}–${v.end} (Soll ${v.people})` : "";
      const text =
        s.kind === "added"
          ? `Schicht zusätzlich: ${where} ${x(s.after)}`
          : s.kind === "cancelled"
            ? `Schicht entfällt: ${where} ${x(s.before)}`
            : `Schicht geändert: ${where} ${x(s.after)} (vorher ${x(s.before)})`;
      return { key: `${s.date}${(s.after ?? s.before)?.start}`, text };
    }),
  ];
  return lines.sort((a, b) => a.key.localeCompare(b.key)).map((l) => l.text);
}

// --- Arbeitswoche (b9055739) --------------------------------------------------------
/** Demand, an added/changed shift or an assignment on Sat/Sun at any shown location. */
export function weekendPlanned(
  week: Pick<ScheduleWeek, "start" | "locations" | "assignments" | "overrides">,
): boolean {
  const weekend = [addDays(week.start, 5), addDays(week.start, 6)];
  if (week.assignments.some((a) => weekend.includes(a.date))) return true;
  return week.locations.some((l) =>
    weekend.some(
      (d) => effectiveShifts(l, d, week.overrides).shifts.length > 0,
    ),
  );
}

// --- Tage schließen (9ebfc3d5) -------------------------------------------------------
export const MAX_CLOSE_DAYS = 31;
const Range = {
  from: IsoDate,
  to: IsoDate,
  locationIds: z
    .array(z.uuid())
    .min(1, "Bitte mindestens einen Standort wählen."),
};
const rangeOk = (v: { from: string; to: string }, ctx: z.RefinementCtx) => {
  if (v.to < v.from)
    ctx.addIssue({
      code: "custom",
      path: ["to"],
      message: "Das Ende muss nach dem Beginn liegen.",
    });
  else if (
    Math.round((Date.parse(v.to) - Date.parse(v.from)) / 86_400_000) + 1 >
    MAX_CLOSE_DAYS
  )
    ctx.addIssue({
      code: "custom",
      path: ["to"],
      message: `Höchstens ${MAX_CLOSE_DAYS} Tage auf einmal.`,
    });
};
export const CloseDaysInput = z
  .object({
    ...Range,
    reason: z
      .string()
      .trim()
      .max(80, "Höchstens 80 Zeichen.")
      .nullish()
      .transform((v) => (v ? v : null)),
    removeAssignments: z.boolean().optional(),
  })
  .superRefine(rangeOk);
export type CloseDaysInput = z.infer<typeof CloseDaysInput>;
export const ReopenDaysInput = z.object(Range).superRefine(rangeOk);
export type ReopenDaysInput = z.infer<typeof ReopenDaysInput>;

/** All dates of [from, to]. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// --- Qualifikationsbedarf (4a6e2b45) -------------------------------------------------
export type QualificationGap = {
  qualificationId: string;
  start: string;
  end: string;
  required: number;
  present: number;
};

/**
 * Minute-exact qualification gaps of one location and day: per qualification
 * the summed minimum of the covering shifts vs. assigned people who have it.
 */
export function qualificationGaps(
  location: Pick<ScheduleLocation, "id" | "staffingWindows">,
  date: string,
  assignments: readonly Pick<
    Assignment,
    "locationId" | "employeeId" | "date" | "start" | "end"
  >[],
  overrides: readonly ShiftOverride[],
  employees: readonly Pick<ScheduleEmployee, "id" | "qualificationIds">[],
): QualificationGap[] {
  const shifts = effectiveShifts(location, date, overrides).shifts.filter(
    (s) => s.qualifications.length > 0,
  );
  if (shifts.length === 0) return [];
  const here = assignments.filter(
    (a) => a.locationId === location.id && a.date === date,
  );
  const quals = new Map(
    employees.map((e) => [e.id, new Set(e.qualificationIds ?? [])]),
  );
  const ids = [
    ...new Set(
      shifts.flatMap((s) => s.qualifications.map((q) => q.qualificationId)),
    ),
  ];
  const out: QualificationGap[] = [];
  for (const q of ids) {
    const bounds = [
      ...new Set(
        [...shifts, ...here].flatMap((r) => [toMin(r.start), toMin(r.end)]),
      ),
    ].sort((a, b) => a - b);
    for (let i = 0; i < bounds.length - 1; i++) {
      const s = bounds[i] as number;
      const e = bounds[i + 1] as number;
      const required = shifts
        .filter((sh) => toMin(sh.start) <= s && e <= toMin(sh.end))
        .reduce(
          (n, sh) =>
            n +
            (sh.qualifications.find((x) => x.qualificationId === q)?.min ?? 0),
          0,
        );
      if (required === 0) continue;
      const present = here.filter(
        (a) =>
          toMin(a.start) <= s &&
          e <= toMin(a.end) &&
          quals.get(a.employeeId)?.has(q),
      ).length;
      if (present >= required) continue;
      const prev = out.at(-1);
      if (
        prev &&
        prev.qualificationId === q &&
        toMin(prev.end) === s &&
        prev.required === required &&
        prev.present === present
      )
        prev.end = fromMin(e);
      else
        out.push({
          qualificationId: q,
          start: fromMin(s),
          end: fromMin(e),
          required,
          present,
        });
    }
  }
  return out;
}

/** "Kundenbereich 08:00–12:00: 1 fehlt" (+ " (deaktiviert)") */
export function qualificationGapText(
  gap: QualificationGap,
  q: { name: string; active: boolean } | undefined,
): string {
  const name = q
    ? `${q.name}${q.active ? "" : " (deaktiviert)"}`
    : "Qualifikation";
  return `${name} ${gap.start}–${gap.end}: ${gap.required - gap.present} fehlt`;
}

// --- Aushang drucken (1dbc152e) ------------------------------------------------------
const PrintTimes = z.object({ start: z.string(), end: z.string() });
export const PrintDay = z.object({
  date: z.string(),
  closed: z.object({ reason: z.string().nullable() }).nullable(),
  shifts: z.array(PrintTimes),
  /** name only, "Nachname, Vorname" — no contact data (AC6) */
  assignments: z.array(PrintTimes.extend({ name: z.string() })),
});
export type PrintDay = z.infer<typeof PrintDay>;
export const PrintLocation = z.object({
  id: z.uuid(),
  name: z.string(),
  days: z.array(PrintDay),
});
export type PrintLocation = z.infer<typeof PrintLocation>;
export const PrintWeek = z.object({
  start: z.string(),
  isoWeek: z.number().int(),
  published: z.boolean(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  locations: z.array(PrintLocation),
});
export type PrintWeek = z.infer<typeof PrintWeek>;
export const PrintPlan = z.object({ weeks: z.array(PrintWeek) });
export type PrintPlan = z.infer<typeof PrintPlan>;

/** Current data for snapshots published before 1dbc152e (legacy fallback). */
export type PrintFallback = {
  /** current names, deactivated locations included */
  locationNames: Record<string, string>;
  employeeNames: Record<string, { firstName: string; lastName: string }>;
  /** current overrides of the range; only `closed` ones are used */
  overrides: readonly Pick<
    ShiftOverride,
    "locationId" | "date" | "kind" | "reason"
  >[];
};

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, "de");

/**
 * The print of `weeks` weeks from Monday `from`: exactly the published
 * snapshots, one entry per location and week; unpublished weeks are flagged.
 */
export function printPlan(
  pubs: readonly Pick<Publication, "weekStart" | "publishedAt" | "snapshot">[],
  from: string,
  weeks: number,
  fallback: PrintFallback,
): PrintPlan {
  return {
    weeks: Array.from({ length: weeks }, (_, i): PrintWeek => {
      const start = addDays(from, i * 7);
      const week = { start, isoWeek: isoWeek(start) };
      const p = pubs.find((x) => x.weekStart === start);
      if (!p)
        return { ...week, published: false, publishedAt: null, locations: [] };
      const snap = p.snapshot;
      const end = addDays(start, 6);

      // Legacy snapshots (before 1dbc152e) carry no names and closures:
      // fall back to the current data, the best possible approximation.
      const closures =
        snap.closures ??
        fallback.overrides
          .filter(
            (o) => o.kind === "closed" && o.date >= start && o.date <= end,
          )
          .map((o) => ({
            locationId: o.locationId,
            date: o.date,
            reason: o.reason ?? null,
          }));
      const locations =
        snap.locations ??
        [
          ...new Set([
            ...snap.shifts.map((s) => s.locationId),
            ...snap.assignments.map((a) => a.locationId),
            ...closures.map((c) => c.locationId),
          ]),
        ].map((id) => ({
          id,
          name: fallback.locationNames[id] ?? "unbekannter Standort",
        }));
      const people = new Map(
        (snap.employees ?? []).map((e) => [e.id, e] as const),
      );
      const nameOf = (id: string) => {
        const e = people.get(id) ?? fallback.employeeNames[id];
        return e ? `${e.lastName}, ${e.firstName}` : "unbekannt";
      };

      return {
        ...week,
        published: true,
        publishedAt: p.publishedAt,
        locations: [...locations].sort(byName).map((l) => ({
          id: l.id,
          name: l.name,
          days: Array.from({ length: 7 }, (_, d) => addDays(start, d)).flatMap(
            (date): PrintDay[] => {
              const closure = closures.find(
                (c) => c.locationId === l.id && c.date === date,
              );
              if (closure)
                return [
                  {
                    date,
                    closed: { reason: closure.reason },
                    shifts: [],
                    assignments: [],
                  },
                ];
              const shifts = snap.shifts
                .filter((s) => s.locationId === l.id && s.date === date)
                .map(({ start, end }) => ({ start, end }))
                .sort((a, b) => a.start.localeCompare(b.start));
              const assignments = snap.assignments
                .filter((a) => a.locationId === l.id && a.date === date)
                .map((a) => ({
                  name: nameOf(a.employeeId),
                  start: a.start,
                  end: a.end,
                }))
                .sort((a, b) => a.start.localeCompare(b.start) || byName(a, b));
              return shifts.length + assignments.length > 0
                ? [{ date, closed: null, shifts, assignments }]
                : [];
            },
          ),
        })),
      };
    }),
  };
}
