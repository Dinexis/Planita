import { type Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { addDays, IsoDate, mondayOf } from "#shared/availability.js";
import { TimeOfDay, VersionOnly } from "#shared/locations.js";
import {
  ALONE_WARNING,
  AssignInput,
  type Assignment,
  affectedAssignments,
  aloneEntries,
  aloneLine,
  assignmentWindowOk,
  buildSnapshot,
  CloseDaysInput,
  CopyInput,
  changeLines,
  DeactivateBody,
  datesBetween,
  effectiveShifts,
  evaluateCandidate,
  isAlone,
  leftAlone,
  MAX_PUBLISH_WEEKS,
  OverrideInput,
  OverrideUpdate,
  type PrintFallback,
  type PublicationDiff,
  PublishInput,
  planCopy,
  printPlan,
  publicationDiff,
  ReopenDaysInput,
  type ScheduleWeek,
  type ShiftOverride,
  todayInBerlin,
} from "#shared/schedule.js";
import { requireAnyPermission, requirePermission } from "../auth/middleware.js";
import type {
  OverrideResult,
  OverrideWrite,
  ScheduleRepository,
  Target,
} from "../schedule/repository.js";
import type { AppEnv } from "../types.js";
import { parseJson } from "../validation.js";
import { notFound, UUID } from "./catalogs.js";

export const SCHEDULE_MANAGE = "schedule.manage";
/** View the plan, staffing demand and day exceptions (Planungsassistenz, 49452a82). */
export const SCHEDULE_READ = "schedule.read";

/** The only routes open with schedule.read; everything else needs schedule.manage. */
const READ_ROUTES = new Set([
  "/schedule/week",
  "/schedule/history",
  "/schedule/overrides",
]);

/**
 * Default deny: the reads listed above need schedule.read (or schedule.manage,
 * so a planner token issued before schedule.read existed keeps working),
 * anything else schedule.manage.
 */
const readGuard = requireAnyPermission(SCHEDULE_READ, SCHEDULE_MANAGE);
const writeGuard = requirePermission(SCHEDULE_MANAGE);
const scheduleGuard = createMiddleware<AppEnv>(async (c, next) =>
  c.req.method === "GET" && READ_ROUTES.has(c.req.path)
    ? readGuard(c, next)
    : writeGuard(c, next),
);

const TimeRangeQuery = z
  .object({ startTime: TimeOfDay.optional(), endTime: TimeOfDay.optional() })
  .refine(
    (v) =>
      !v.startTime === !v.endTime &&
      (!v.startTime || v.startTime < (v.endTime as string)),
  );

const badDate = (c: Context<AppEnv>, field: string) =>
  c.json(
    {
      error: "validation_failed",
      issues: [{ field, message: "Kein gültiges Datum." }],
      requestId: c.get("requestId"),
    },
    400,
  );

/** Schichtplan. Mounted behind requireAuth; see scheduleGuard for the rights (ADR-010). */
export function scheduleRoutes(
  repo: ScheduleRepository,
  today: () => string = () => todayInBerlin(),
) {
  const app = new Hono<AppEnv>();
  app.use("/schedule", scheduleGuard);
  app.use("/schedule/*", scheduleGuard);

  app.get("/schedule/week", async (c) => {
    const start = IsoDate.safeParse(c.req.query("start"));
    if (!start.success) return badDate(c, "start");
    return c.json(await repo.week(mondayOf(start.data), today()), 200);
  });

  app.post("/schedule/assignments", async (c) => {
    const parsed = await parseJson(c, AssignInput);
    if ("response" in parsed) return parsed.response;
    const input = parsed.data;
    // The week payload is the rule context — same data the UI evaluated.
    const week = await repo.week(mondayOf(input.date), today());
    const employee = week.employees.find(
      (e) => e.id === input.employeeId && e.active,
    );
    const location = week.locations.find((l) => l.id === input.locationId);
    if (!employee || !location) return notFound(c);
    const anchorExists = effectiveShifts(
      location,
      input.date,
      week.overrides,
    ).shifts.some(
      (sh) => sh.start === input.shiftStart && sh.end === input.shiftEnd,
    );
    if (!anchorExists) {
      return c.json(
        {
          error: "unknown_shift",
          reasons: [
            {
              code: "unknown_shift",
              message: "Diese Schicht gibt es an dem Tag nicht (mehr).",
            },
          ],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    // inside the opening hours, or inside an (added/changed) shift outside them (Teil 2)
    if (!assignmentWindowOk(location, week.overrides, input)) {
      return c.json(
        {
          error: "validation_failed",
          issues: [
            { field: "start", message: "Liegt außerhalb der Öffnungszeiten." },
          ],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    const { blocks } = evaluateCandidate(
      {
        today: week.today,
        employee,
        locationId: location.id,
        locationNames: Object.fromEntries(
          week.locations.map((l) => [l.id, l.name]),
        ),
        absences: week.absences,
        rules: week.rules,
        assignments: week.assignments,
      },
      input,
    );
    if (blocks.length > 0) {
      return c.json(
        {
          error: "assignment_blocked",
          reasons: blocks,
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    // "nur in Doppelbesetzung" (040cdd74): einteilbar only after confirming
    const alone = isAlone(input, week);
    if (alone && input.aloneConfirmed !== true) {
      return c.json(
        {
          error: "alone_unconfirmed",
          reasons: [{ code: "alone", message: ALONE_WARNING }],
          requestId: c.get("requestId"),
        },
        409,
      );
    }
    const result = await repo.assign(
      { ...input, aloneConfirmed: alone || undefined },
      c.get("auth").userId,
    );
    if (result.kind === "overlap") {
      return c.json(
        {
          error: "overlap",
          reasons: [
            {
              code: "overlap",
              message: "Gleichzeitig schon anders eingeteilt.",
            },
          ],
          requestId: c.get("requestId"),
        },
        409,
      );
    }
    return c.json(result.assignment, 201);
  });

  app.delete("/schedule/assignments/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const version = Number(c.req.query("version"));
    if (!Number.isInteger(version) || version < 1) {
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "version", message: "Version fehlt." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    const current = await repo.get(id);
    if (!current) return notFound(c);
    if (current.date < today()) {
      return c.json(
        {
          error: "assignment_blocked",
          reasons: [
            { code: "past", message: "Tag liegt in der Vergangenheit" },
          ],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    const result = await repo.unassign(id, version, c.get("auth").userId);
    if (result.kind === "ok") return c.body(null, 204);
    if (result.kind === "conflict") {
      return c.json(
        {
          error: "version_conflict",
          current: result.current,
          requestId: c.get("requestId"),
        },
        409,
      );
    }
    return notFound(c);
  });

  /**
   * Who would be left alone if `employeeId` is absent / removed in [from, to]
   * (optionally only startTime–endTime). `to=last` = her last assignment (040cdd74).
   */
  app.get("/schedule/alone-impact", async (c) => {
    const employeeId = c.req.query("employeeId") ?? "";
    if (!UUID.test(employeeId)) return notFound(c);
    const t = today();
    const rawFrom = c.req.query("from");
    const from = rawFrom === undefined ? t : IsoDate.safeParse(rawFrom);
    if (typeof from !== "string" && !from.success) return badDate(c, "from");
    const start = typeof from === "string" ? from : from.data;
    // ISO dates compare as strings; from is clamped to today
    let clamped = start;
    if (clamped < t) clamped = t;
    const rawTo = c.req.query("to");
    let end: string;
    if (rawTo === "last") {
      const last = await repo.lastAssignmentDate(employeeId, clamped);
      if (!last) return c.json({ entries: [] }, 200);
      end = last;
    } else {
      const to = IsoDate.safeParse(rawTo);
      if (!to.success) return badDate(c, "to");
      end = to.data;
    }
    if (end < clamped) return c.json({ entries: [] }, 200);
    if (Date.parse(end) - Date.parse(clamped) > 366 * 86_400_000)
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "to", message: "Höchstens ein Jahr." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    const times = TimeRangeQuery.safeParse({
      startTime: c.req.query("startTime"),
      endTime: c.req.query("endTime"),
    });
    if (!times.success) return badDate(c, "startTime");
    const range = await repo.range(clamped, end, t);
    const list = leftAlone(range, {
      absence: {
        employeeId,
        startDate: clamped,
        endDate: end,
        startTime: times.data.startTime ?? null,
        endTime: times.data.endTime ?? null,
      },
    });
    return c.json({ entries: aloneEntries(list, range) }, 200);
  });

  // --- Tage schließen (9ebfc3d5) ------------------------------------------------
  const isClosed = (week: ScheduleWeek, locationId: string, date: string) =>
    week.overrides.some(
      (o) =>
        o.kind === "closed" && o.locationId === locationId && o.date === date,
    );
  const dayClosed = (c: Context<AppEnv>) =>
    c.json(
      {
        error: "day_closed",
        reasons: [
          {
            code: "day_closed",
            message:
              "Der Tag ist geschlossen. Einzelne Schichten erst nach dem Wiederöffnen anpassen.",
          },
        ],
        requestId: c.get("requestId"),
      },
      409,
    );
  const closedRow = (c: Context<AppEnv>) =>
    c.json(
      {
        error: "validation_failed",
        issues: [
          {
            field: "kind",
            message: "Geschlossene Tage werden über „wieder öffnen“ geöffnet.",
          },
        ],
        requestId: c.get("requestId"),
      },
      400,
    );

  app.post("/schedule/closures", async (c) => {
    const parsed = await parseJson(c, CloseDaysInput);
    if ("response" in parsed) return parsed.response;
    const input = parsed.data;
    if (input.from < today()) return past(c);
    const data = await repo.range(input.from, input.to, today());
    const ids = [...new Set(input.locationIds)];
    if (ids.some((id) => !data.locations.some((l) => l.id === id)))
      return notFound(c);
    const remove = data.assignments.filter((a) => ids.includes(a.locationId));
    if (remove.length > 0 && !input.removeAssignments) {
      return c.json(
        {
          error: "has_assignments",
          count: remove.length,
          names: [...new Set(names(data, remove))],
          requestId: c.get("requestId"),
        },
        409,
      );
    }
    const days = datesBetween(input.from, input.to).flatMap((date) =>
      ids.map((locationId) => ({ locationId, date })),
    );
    const result = await repo.closeDays(
      { days, reason: input.reason, remove },
      c.get("auth").userId,
    );
    return c.json(result, 201);
  });

  app.post("/schedule/closures/reopen", async (c) => {
    const parsed = await parseJson(c, ReopenDaysInput);
    if ("response" in parsed) return parsed.response;
    const input = parsed.data;
    if (input.from < today()) return past(c);
    const ids = [...new Set(input.locationIds)];
    const days = datesBetween(input.from, input.to).flatMap((date) =>
      ids.map((locationId) => ({ locationId, date })),
    );
    const reopened = await repo.reopenDays(days, c.get("auth").userId);
    return c.json({ reopened }, 200);
  });

  // --- Veröffentlichen (f06c5243) -------------------------------------------------
  /** Change lines of each published week in [from, from + n weeks). */
  async function publicationWeeks(from: string, n: number) {
    const end = addDays(from, n * 7 - 1);
    const [data, pubs] = await Promise.all([
      repo.range(from, end, today()),
      repo.publications(from, end),
    ]);
    const removedIds = new Set<string>();
    const diffs = new Map<string, PublicationDiff>();
    for (const p of pubs) {
      const d = publicationDiff({ ...data, start: p.weekStart }, p.snapshot);
      diffs.set(p.weekStart, d);
      for (const r of d.removed) removedIds.add(r.employeeId);
    }
    const known = new Map(
      data.employees.map((e) => [e.id, `${e.lastName}, ${e.firstName}`]),
    );
    const extra = await repo.employeeNames(
      [...removedIds].filter((id) => !known.has(id)),
    );
    const names = {
      employee: (id: string) => known.get(id) ?? extra[id] ?? "unbekannt",
      location: (id: string) =>
        data.locations.find((l) => l.id === id)?.name ?? "inaktiver Standort",
    };
    return {
      data,
      weeks: Array.from({ length: n }, (_, i) => {
        const start = addDays(from, i * 7);
        const p = pubs.find((x) => x.weekStart === start);
        const d = diffs.get(start);
        return {
          start,
          publication: p
            ? {
                publishedAt: p.publishedAt,
                actorEmail: p.actorEmail,
                version: p.version,
              }
            : null,
          changes: d ? changeLines(d, names) : [],
          count: d?.count ?? 0,
        };
      }),
    };
  }

  app.get("/schedule/publications", async (c) => {
    const rawFrom = c.req.query("from");
    const from = rawFrom === undefined ? today() : IsoDate.safeParse(rawFrom);
    if (typeof from !== "string" && !from.success) return badDate(c, "from");
    const n = Number(c.req.query("weeks") ?? 9);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PUBLISH_WEEKS)
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "weeks", message: "1 bis 12 Wochen." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    const start = mondayOf(typeof from === "string" ? from : from.data);
    const { weeks } = await publicationWeeks(start, n);
    return c.json({ weeks: weeks.map(({ count: _, ...w }) => w) }, 200);
  });

  // Aushang (1dbc152e): exactly the published snapshots; schedule.manage via
  // scheduleGuard (not a READ_ROUTE). Read-only, so no audit entry.
  app.get("/schedule/print", async (c) => {
    const from = IsoDate.safeParse(c.req.query("from"));
    if (!from.success) return badDate(c, "from");
    const n = Number(c.req.query("weeks") ?? 1);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PUBLISH_WEEKS)
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "weeks", message: "1 bis 12 Wochen." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    const start = mondayOf(from.data);
    const last = addDays(start, (n - 1) * 7);
    const pubs = await repo.publications(start, last);
    const legacy = pubs.filter(
      (p) =>
        !p.snapshot.locations || !p.snapshot.employees || !p.snapshot.closures,
    );
    let fallback: PrintFallback = {
      locationNames: {},
      employeeNames: {},
      overrides: [],
    };
    if (legacy.length > 0) {
      const ids = (pick: (p: (typeof legacy)[number]) => string[]) => [
        ...new Set(legacy.flatMap(pick)),
      ];
      const [names, data] = await Promise.all([
        repo.printNames(
          ids((p) => p.snapshot.assignments.map((a) => a.employeeId)),
          ids((p) => [
            ...p.snapshot.shifts.map((s) => s.locationId),
            ...p.snapshot.assignments.map((a) => a.locationId),
          ]),
        ),
        repo.range(start, addDays(last, 6), today()),
      ]);
      const closedIds = data.overrides
        .filter((o) => o.kind === "closed")
        .map((o) => o.locationId)
        .filter((id) => !(id in names.locations));
      const more =
        closedIds.length > 0
          ? (await repo.printNames([], [...new Set(closedIds)])).locations
          : {};
      fallback = {
        locationNames: { ...names.locations, ...more },
        employeeNames: names.employees,
        overrides: data.overrides,
      };
    }
    return c.json(printPlan(pubs, start, n, fallback), 200);
  });

  app.post("/schedule/publications", async (c) => {
    const parsed = await parseJson(c, PublishInput);
    if ("response" in parsed) return parsed.response;
    const weeks = [...parsed.data.weeks].sort((a, b) =>
      a.start.localeCompare(b.start),
    );
    const current = mondayOf(today());
    if (weeks.some((w) => w.start < current)) return past(c);
    const first = (weeks[0] as { start: string }).start;
    const last = (weeks.at(-1) as { start: string }).start;
    const span =
      Math.round((Date.parse(last) - Date.parse(first)) / 604_800_000) + 1;
    const { data, weeks: status } = await publicationWeeks(first, span);
    const result = await repo.publish(
      weeks.map((w) => ({
        start: w.start,
        version: w.version,
        snapshot: buildSnapshot(data, w.start),
        changes: status.find((s) => s.start === w.start)?.count ?? 0,
      })),
      data.locations.map((l) => l.id),
      c.get("auth").userId,
    );
    if (result.kind === "conflict")
      return c.json(
        {
          error: "version_conflict",
          weeks: result.weeks,
          requestId: c.get("requestId"),
        },
        409,
      );
    const pubs = await repo.publications(first, last);
    return c.json(
      {
        weeks: weeks.map((w) => {
          const p = pubs.find((x) => x.weekStart === w.start);
          return {
            start: w.start,
            publication: p
              ? {
                  publishedAt: p.publishedAt,
                  actorEmail: p.actorEmail,
                  version: p.version,
                }
              : null,
          };
        }),
      },
      201,
    );
  });

  app.delete("/schedule/publications/:start", async (c) => {
    const start = IsoDate.safeParse(c.req.param("start"));
    if (!start.success || mondayOf(start.data) !== start.data)
      return badDate(c, "start");
    const version = Number(c.req.query("version"));
    if (!Number.isInteger(version) || version < 1) {
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "version", message: "Version fehlt." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    if (start.data < mondayOf(today())) return past(c);
    const data = await repo.range(start.data, addDays(start.data, 6), today());
    const result = await repo.unpublish(
      start.data,
      version,
      data.locations.map((l) => l.id),
      c.get("auth").userId,
    );
    if (result.kind === "ok") return c.body(null, 204);
    if (result.kind === "conflict")
      return c.json(
        {
          error: "version_conflict",
          current: result.current,
          requestId: c.get("requestId"),
        },
        409,
      );
    return notFound(c);
  });

  app.get("/schedule/history", async (c) => {
    const locationId = c.req.query("locationId") ?? "";
    if (!UUID.test(locationId)) return notFound(c);
    const start = IsoDate.safeParse(c.req.query("start"));
    if (!start.success) return badDate(c, "start");
    return c.json(
      { entries: await repo.history(locationId, mondayOf(start.data)) },
      200,
    );
  });

  // --- Day overrides (Teil 2) -------------------------------------------------------
  const past = (c: Context<AppEnv>) =>
    c.json(
      {
        error: "assignment_blocked",
        reasons: [{ code: "past", message: "Tag liegt in der Vergangenheit" }],
        requestId: c.get("requestId"),
      },
      400,
    );
  const unknownShift = (c: Context<AppEnv>) =>
    c.json(
      {
        error: "unknown_shift",
        reasons: [
          {
            code: "unknown_shift",
            message: "Diese Schicht gibt es an dem Tag nicht (mehr).",
          },
        ],
        requestId: c.get("requestId"),
      },
      400,
    );

  /** Confirmation rule shared by create/update/delete: listed removals need removeAssignments. */
  async function apply(
    c: Context<AppEnv>,
    week: ScheduleWeek,
    write: OverrideWrite,
    confirmed: boolean | undefined,
    okStatus: 200 | 201 | 204,
  ) {
    if (write.remove.length > 0 && !confirmed) {
      return c.json(
        {
          error: "has_assignments",
          count: write.remove.length,
          names: names(week, write.remove),
          aloneNames: aloneEntries(
            leftAlone(week, { removedIds: write.remove.map((a) => a.id) }),
            week,
          ).map(aloneLine),
          requestId: c.get("requestId"),
        },
        409,
      );
    }
    return respondOverride(
      c,
      await repo.writeOverride(write, c.get("auth").userId),
      okStatus,
    );
  }

  app.get("/schedule/overrides", async (c) => {
    const locationId = c.req.query("locationId") ?? "";
    if (!UUID.test(locationId)) {
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "locationId", message: "Kein gültiger Standort." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    const rawFrom = c.req.query("from");
    let from = today();
    if (rawFrom !== undefined) {
      const parsed = IsoDate.safeParse(rawFrom);
      if (!parsed.success) return badDate(c, "from");
      from = parsed.data;
    }
    return c.json(
      { overrides: await repo.listOverrides(locationId, from) },
      200,
    );
  });

  app.post("/schedule/overrides", async (c) => {
    const parsed = await parseJson(c, OverrideInput);
    if ("response" in parsed) return parsed.response;
    const input = parsed.data;
    if (input.date < today()) return past(c);
    const week = await repo.week(mondayOf(input.date), today());
    const location = week.locations.find((l) => l.id === input.locationId);
    if (!location) return notFound(c);
    if (isClosed(week, input.locationId, input.date)) return dayClosed(c);
    if (input.kind === "added") {
      const row = {
        locationId: input.locationId,
        date: input.date,
        kind: "added" as const,
        baseStart: null,
        baseEnd: null,
        start: input.start,
        end: input.end,
        people: input.people,
      };
      return apply(
        c,
        week,
        {
          op: { type: "insert", row },
          keep: [],
          anchor: null,
          remove: [],
          action: "shift_added",
          snapshot: snapshot(row),
        },
        input.removeAssignments,
        201,
      );
    }
    const base = { start: input.baseStart, end: input.baseEnd };
    const day = effectiveShifts(
      { staffingWindows: location.staffingWindows },
      input.date,
    ).shifts;
    if (!day.some((sh) => sh.start === base.start && sh.end === base.end))
      return unknownShift(c);
    const to =
      input.kind === "changed" ? { start: input.start, end: input.end } : null;
    const { keep, remove } = affectedAssignments(
      week.assignments,
      location.id,
      input.date,
      base,
      to,
    );
    const row = {
      locationId: input.locationId,
      date: input.date,
      kind: input.kind,
      baseStart: base.start,
      baseEnd: base.end,
      start: input.kind === "changed" ? input.start : null,
      end: input.kind === "changed" ? input.end : null,
      people: input.kind === "changed" ? input.people : null,
    };
    return apply(
      c,
      week,
      {
        op: { type: "insert", row },
        keep: keep.map((a) => a.id),
        anchor: to,
        remove,
        action: input.kind === "changed" ? "shift_changed" : "shift_cancelled",
        snapshot: snapshot(row),
      },
      input.removeAssignments,
      201,
    );
  });

  app.put("/schedule/overrides/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const parsed = await parseJson(c, OverrideUpdate);
    if ("response" in parsed) return parsed.response;
    const body = parsed.data;
    const cur = await repo.getOverride(id);
    if (!cur) return notFound(c);
    if (cur.date < today()) return past(c);
    if (cur.kind === "closed") return closedRow(c);
    const week = await repo.week(mondayOf(cur.date), today());
    if (isClosed(week, cur.locationId, cur.date)) return dayClosed(c);
    const anchorOld =
      cur.kind === "cancelled"
        ? null
        : { start: cur.start as string, end: cur.end as string };
    let set: Pick<ShiftOverride, "kind" | "start" | "end" | "people">;
    let to: { start: string; end: string } | null;
    if ("cancelled" in body) {
      if (cur.kind === "added") {
        return c.json(
          {
            error: "validation_failed",
            issues: [
              {
                field: "cancelled",
                message:
                  "Zusätzliche Schichten werden gelöscht, nicht abgesagt.",
              },
            ],
            requestId: c.get("requestId"),
          },
          400,
        );
      }
      set = { kind: "cancelled", start: null, end: null, people: null };
      to = null;
    } else {
      set = {
        kind: cur.kind === "added" ? "added" : "changed",
        start: body.start,
        end: body.end,
        people: body.people,
      };
      to = { start: body.start, end: body.end };
    }
    const { keep, remove } = anchorOld
      ? affectedAssignments(
          week.assignments,
          cur.locationId,
          cur.date,
          anchorOld,
          to,
        )
      : { keep: [], remove: [] };
    return apply(
      c,
      week,
      {
        op: { type: "update", id, version: body.version, set },
        keep: keep.map((a) => a.id),
        anchor: to,
        remove,
        action: set.kind === "cancelled" ? "shift_cancelled" : "shift_changed",
        snapshot: snapshot({ ...cur, ...set }),
      },
      body.removeAssignments,
      200,
    );
  });

  app.delete("/schedule/overrides/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const version = Number(c.req.query("version"));
    if (!Number.isInteger(version) || version < 1) {
      return c.json(
        {
          error: "validation_failed",
          issues: [{ field: "version", message: "Version fehlt." }],
          requestId: c.get("requestId"),
        },
        400,
      );
    }
    const confirmed = c.req.query("removeAssignments") === "true";
    const cur = await repo.getOverride(id);
    if (!cur) return notFound(c);
    if (cur.date < today()) return past(c);
    if (cur.kind === "closed") return closedRow(c);
    const week = await repo.week(mondayOf(cur.date), today());
    if (isClosed(week, cur.locationId, cur.date)) return dayClosed(c);
    // added → delete (assignments go), changed → reset to base (fitting ones re-anchored), cancelled → reset
    const anchorOld =
      cur.kind === "cancelled"
        ? null
        : { start: cur.start as string, end: cur.end as string };
    const to =
      cur.kind === "changed"
        ? { start: cur.baseStart as string, end: cur.baseEnd as string }
        : null;
    const { keep, remove } = anchorOld
      ? affectedAssignments(
          week.assignments,
          cur.locationId,
          cur.date,
          anchorOld,
          to,
        )
      : { keep: [], remove: [] };
    return apply(
      c,
      week,
      {
        op: { type: "delete", id, version },
        keep: keep.map((a) => a.id),
        anchor: to,
        remove,
        action: cur.kind === "added" ? "shift_deleted" : "shift_reset",
        snapshot: snapshot(cur),
      },
      confirmed,
      204,
    );
  });

  // --- Teil 3: copy a template week into up to 4 target weeks (story 4456a836) ---
  app.post("/schedule/copies", async (c) => {
    const parsed = await parseJson(c, CopyInput);
    if ("response" in parsed) return parsed.response;
    const input = parsed.data;
    const now = today();
    const invalid = (field: string, message: string) =>
      c.json(
        {
          error: "validation_failed",
          issues: [{ field, message }],
          requestId: c.get("requestId"),
        },
        400,
      );
    if (input.targetStarts.some((t) => addDays(t, 6) < now))
      return invalid(
        "targetStarts",
        "Zielwochen dürfen nicht in der Vergangenheit liegen.",
      );
    const source = await repo.week(input.sourceStart, now);
    const known = new Set(source.locations.map((l) => l.id));
    if (input.locationIds.some((id) => !known.has(id)))
      return invalid("locationIds", "Unbekannter oder inaktiver Standort.");
    const targets = await Promise.all(
      [...input.targetStarts].sort().map((t) => repo.week(t, now)),
    );
    const plan = planCopy({
      source,
      targets,
      locationIds: input.locationIds,
      today: now,
    });
    let copy = null;
    if (plan.create.length > 0) {
      const result = await repo.createCopy(
        input,
        plan.create,
        c.get("auth").userId,
        now,
      );
      if (result.kind === "overlap")
        return c.json(
          {
            error: "overlap",
            reasons: [
              {
                code: "overlap",
                message:
                  "Plan wurde gerade geändert – bitte erneut übernehmen.",
              },
            ],
            requestId: c.get("requestId"),
          },
          409,
        );
      copy = result.copy;
    }
    return c.json(
      {
        copy,
        copied: plan.create.length,
        alreadyPresent: plan.alreadyPresent,
        skipped: plan.skipped,
      },
      201,
    );
  });

  app.get("/schedule/copies", async (c) =>
    c.json({ items: await repo.listCopies(today()) }, 200),
  );

  app.post("/schedule/copies/:id/undo", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const parsed = await parseJson(c, VersionOnly);
    if ("response" in parsed) return parsed.response;
    const result = await repo.undoCopy(
      id,
      parsed.data.version,
      today(),
      c.get("auth").userId,
    );
    if (result.kind === "not_found") return notFound(c);
    if (result.kind === "conflict")
      return c.json(
        {
          error: "version_conflict",
          current: result.current,
          requestId: c.get("requestId"),
        },
        409,
      );
    return c.json({ removed: result.removed, copy: result.copy }, 200);
  });

  return app;
}

/**
 * Deactivation gate for employees and locations (story a238fced): with
 * assignments after today the caller must confirm `removeAssignments`; that
 * path also needs schedule.manage and runs as ONE statement. Returns a
 * response to send, or `null` to continue with the normal deactivation.
 */
export async function deactivationGate(
  c: Context<AppEnv>,
  schedule: ScheduleRepository,
  target: Target,
  today: () => string = () => todayInBerlin(),
): Promise<
  { response: Response } | { proceed: { version: number } } | { done: true }
> {
  const parsed = await parseJson(c, DeactivateBody);
  if ("response" in parsed) return parsed;
  const { version, removeAssignments } = parsed.data;
  const count = await schedule.futureCount(target, today());
  if (count === 0) return { proceed: { version } };
  if (!removeAssignments) {
    return {
      response: c.json(
        { error: "has_assignments", count, requestId: c.get("requestId") },
        409,
      ),
    };
  }
  if (!c.get("auth").permissions.includes(SCHEDULE_MANAGE)) {
    return {
      response: c.json(
        { error: "forbidden", requestId: c.get("requestId") },
        403,
      ),
    };
  }
  const result = await schedule.removeFutureAndDeactivate(
    target,
    version,
    today(),
    c.get("auth").userId,
  );
  if (result.kind === "not_found") return { response: notFound(c) };
  if (result.kind === "conflict") {
    return {
      response: c.json(
        { error: "version_conflict", requestId: c.get("requestId") },
        409,
      ),
    };
  }
  // deactivated together with the removal — the route returns the entity
  return { done: true };
}

const names = (week: ScheduleWeek, list: Assignment[]) =>
  list.map((a) => {
    const e = week.employees.find((x) => x.id === a.employeeId);
    return e ? `${e.firstName} ${e.lastName}` : "unbekannt";
  });

const snapshot = (
  o: Pick<
    ShiftOverride,
    "date" | "kind" | "baseStart" | "baseEnd" | "start" | "end" | "people"
  >,
) => ({
  date: o.date,
  kind: o.kind,
  baseStart: o.baseStart,
  baseEnd: o.baseEnd,
  start: o.start,
  end: o.end,
  people: o.people,
});

function respondOverride(
  c: Context<AppEnv>,
  result: OverrideResult,
  okStatus: 200 | 201 | 204 = 200,
) {
  const requestId = c.get("requestId");
  switch (result.kind) {
    case "ok":
      return okStatus === 204
        ? c.body(null, 204)
        : c.json(result.override as object, okStatus);
    case "conflict":
      return c.json(
        { error: "version_conflict", current: result.current, requestId },
        409,
      );
    case "already_overridden":
      return c.json({ error: "already_overridden", requestId }, 409);
    case "not_found":
      return c.json({ error: "not_found", requestId }, 404);
  }
}
