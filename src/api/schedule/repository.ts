import { sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { Absence, AvailabilityRule } from "#shared/availability.js";
import { addDays } from "#shared/availability.js";
import {
  absences,
  auditEvents,
  availabilityRules,
  contractTypes,
  employeeLocations,
  employeeQualifications,
  employees,
  locationStaffing,
  locations,
  qualifications,
  scheduleCopies,
  schedulePublications,
  shiftAssignments,
  shiftOverrides,
  users,
} from "#shared/db/schema.js";
import type { AuditEntry } from "#shared/locations.js";
import type {
  AssignInput,
  Assignment,
  CopyInput,
  Publication,
  PublicationSnapshot,
  ScheduleCopy,
  ScheduleWeek,
  ShiftOverride,
} from "#shared/schedule.js";
import type { Db } from "../db/client.js";

export const ENTITY_TYPE = "shift_assignment";

export type AssignResult =
  | { kind: "ok"; assignment: Assignment }
  | { kind: "overlap" };
export type RemoveResult =
  | { kind: "ok"; assignment: Assignment }
  | { kind: "conflict"; current: Assignment }
  | { kind: "not_found" };
export type DeactivateResult =
  | { kind: "ok"; removed: number }
  | { kind: "conflict" }
  | { kind: "not_found" };
export type ScheduleHistoryEntry = AuditEntry & { employeeName: string | null };
/** One override write incl. the assignment consequences, as ONE statement. */
export type OverrideWrite = {
  op:
    | {
        type: "insert";
        row: Omit<ShiftOverride, "id" | "version" | "updatedAt">;
      }
    | {
        type: "update";
        id: string;
        version: number;
        set: Pick<ShiftOverride, "kind" | "start" | "end" | "people">;
      }
    | { type: "delete"; id: string; version: number };
  /** assignments that still fit → re-anchored to `anchor` */
  keep: string[];
  anchor: { start: string; end: string } | null;
  /** assignments that no longer fit → removed (confirmed by the planner) */
  remove: Assignment[];
  action:
    | "shift_added"
    | "shift_changed"
    | "shift_cancelled"
    | "shift_reset"
    | "shift_deleted";
  snapshot: Record<string, unknown>;
};
export type OverrideResult =
  | { kind: "ok"; override: ShiftOverride | null }
  | { kind: "conflict"; current: ShiftOverride }
  | { kind: "not_found" }
  | { kind: "already_overridden" };

export type Target = { employeeId: string } | { locationId: string };
export type CreateCopyResult =
  | { kind: "ok"; copy: ScheduleCopy }
  | { kind: "overlap" };
export type UndoCopyResult =
  | { kind: "ok"; removed: number; copy: ScheduleCopy }
  | { kind: "conflict"; current: ScheduleCopy }
  | { kind: "not_found" };

/** One week to publish (f06c5243); `version` null = first publication. */
export type PublishWrite = {
  start: string;
  version: number | null;
  snapshot: PublicationSnapshot;
  changes: number;
};
export type PublishResult =
  | { kind: "ok" }
  | { kind: "conflict"; weeks: string[] };
export type UnpublishResult =
  | { kind: "ok" }
  | { kind: "conflict"; current: Publication }
  | { kind: "not_found" };

/** Close location×day pairs (9ebfc3d5). */
export type CloseWrite = {
  days: { locationId: string; date: string }[];
  reason: string | null;
  remove: Assignment[];
};

export interface ScheduleRepository {
  week(start: string, today: string): Promise<ScheduleWeek>;
  /** Same shape as `week` for any date range [start, end] (040cdd74). */
  range(start: string, end: string, today: string): Promise<ScheduleWeek>;
  /** Publications with week_start in [from, to] (f06c5243). */
  publications(from: string, to: string): Promise<Publication[]>;
  /** ONE statement: publish all weeks (version-checked) + audit per location; all or nothing. */
  publish(
    weeks: PublishWrite[],
    locationIds: string[],
    actorId: string,
  ): Promise<PublishResult>;
  /** ONE statement: version-checked delete + audit per location. */
  unpublish(
    start: string,
    version: number,
    locationIds: string[],
    actorId: string,
  ): Promise<UnpublishResult>;
  /**
   * ONE statement: drop the days' other overrides and the given assignments
   * (audited), upsert one 'closed' override per location×day (+ audit).
   */
  closeDays(
    w: CloseWrite,
    actorId: string,
  ): Promise<{ closed: number; removed: number }>;
  /** ONE statement: delete 'closed' overrides of the location×day pairs (+ audit). */
  reopenDays(
    days: { locationId: string; date: string }[],
    actorId: string,
  ): Promise<number>;
  /** "Vorname Nachname" by id, including inactive employees. */
  employeeNames(ids: string[]): Promise<Record<string, string>>;
  /** Current names incl. inactive rows — print fallback for old snapshots (1dbc152e). */
  printNames(
    employeeIds: string[],
    locationIds: string[],
  ): Promise<{
    employees: Record<string, { firstName: string; lastName: string }>;
    locations: Record<string, string>;
  }>;
  /** Date of the employee's last assignment on or after `from`, or null. */
  lastAssignmentDate(employeeId: string, from: string): Promise<string | null>;
  get(id: string): Promise<Assignment | null>;
  assign(input: AssignInput, actorId: string): Promise<AssignResult>;
  unassign(id: string, version: number, actorId: string): Promise<RemoveResult>;
  history(locationId: string, start: string): Promise<ScheduleHistoryEntry[]>;
  /** Assignments with date > today. */
  futureCount(target: Target, today: string): Promise<number>;
  /** ONE statement: remove assignments after today, audit them, deactivate the employee/location (+ its audit). */
  removeFutureAndDeactivate(
    target: Target,
    version: number,
    today: string,
    actorId: string,
  ): Promise<DeactivateResult>;
  getOverride(id: string): Promise<ShiftOverride | null>;
  /** Overrides of one location with date >= from, ordered by date, then time (16bb5be3). */
  listOverrides(locationId: string, from: string): Promise<ShiftOverride[]>;
  writeOverride(write: OverrideWrite, actorId: string): Promise<OverrideResult>;
  /** ONE statement: copy row + all assignments (with copy_id) + their audit rows (Teil 3). */
  createCopy(
    meta: CopyInput,
    inputs: AssignInput[],
    actorId: string,
    today: string,
  ): Promise<CreateCopyResult>;
  /** Latest 20 copies; `remaining` = assignments of the copy from today on. */
  listCopies(today: string): Promise<ScheduleCopy[]>;
  getCopy(id: string, today: string): Promise<ScheduleCopy | null>;
  /** ONE statement: mark undone (version-checked), remove its assignments from today on, audit them. */
  undoCopy(
    id: string,
    version: number,
    today: string,
    actorId: string,
  ): Promise<UndoCopyResult>;
}

const COLS =
  sql.raw(`id, location_id as "locationId", employee_id as "employeeId", date::text as "date",
  start_time as "start", end_time as "end", shift_start as "shiftStart", shift_end as "shiftEnd", version, updated_at as "updatedAt"`);
type Raw<T> = Omit<T, "updatedAt"> & { updatedAt: string | Date };
const iso = (v: string | Date) => new Date(v).toISOString();
const OV_COLS =
  sql.raw(`id, location_id as "locationId", date::text as "date", kind, base_start as "baseStart", base_end as "baseEnd",
  start_time as "start", end_time as "end", people, reason, version, updated_at as "updatedAt"`);
type RawOverride = Omit<ShiftOverride, "updatedAt"> & {
  updatedAt: string | Date;
};
const toOverride = (r: RawOverride): ShiftOverride => ({
  ...r,
  updatedAt: iso(r.updatedAt),
});
function isUnique(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  return (e.code ?? e.cause?.code) === "23505";
}
const toAssignment = (r: Raw<Assignment>): Assignment => ({
  ...r,
  updatedAt: iso(r.updatedAt),
});
const snapshot = (
  a: Pick<
    Assignment,
    "date" | "employeeId" | "start" | "end" | "shiftStart" | "shiftEnd"
  >,
) => ({
  date: a.date,
  employeeId: a.employeeId,
  start: a.start,
  end: a.end,
  shiftStart: a.shiftStart,
  shiftEnd: a.shiftEnd,
});

function isDivisionByZero(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  return (e.code ?? e.cause?.code) === "22012";
}

function isExclusionViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  return (e.code ?? e.cause?.code) === "23P01";
}

type RawCopy = Omit<ScheduleCopy, "createdAt" | "undoneAt"> & {
  createdAt: string | Date;
  undoneAt: string | Date | null;
};
const toCopy = (r: RawCopy): ScheduleCopy => ({
  ...r,
  createdAt: iso(r.createdAt),
  undoneAt: r.undoneAt ? iso(r.undoneAt) : null,
});
const copyCols = (
  today: string,
) => sql`c.id, c.source_start::text as "sourceStart", c.target_starts as "targetStarts",
  c.location_ids as "locationIds", c.copied, c.version, c.created_at as "createdAt", c.undone_at as "undoneAt",
  u.email as "actorEmail",
  (select count(*)::int from ${shiftAssignments} s where s.copy_id = c.id and s.date >= ${today}::date) as remaining`;

export class DrizzleScheduleRepository implements ScheduleRepository {
  constructor(private readonly db: Db) {}

  async week(start: string, today: string): Promise<ScheduleWeek> {
    const [data, pubs] = await Promise.all([
      this.range(start, addDays(start, 6), today),
      this.publications(start, start),
    ]);
    return { ...data, publication: pubs[0] ?? null };
  }

  async publications(from: string, to: string): Promise<Publication[]> {
    const r = await this.db.execute<{
      weekStart: string;
      snapshot: PublicationSnapshot;
      publishedAt: string | Date;
      actorEmail: string | null;
      version: number;
    }>(sql`
      select p.week_start::text as "weekStart", p.snapshot, p.published_at as "publishedAt",
        u.email as "actorEmail", p.version
      from ${schedulePublications} p left join ${users} u on u.id = p.published_by
      where p.week_start between ${from}::date and ${to}::date
      order by p.week_start`);
    return r.rows.map((x) => ({ ...x, publishedAt: iso(x.publishedAt) }));
  }

  async publish(
    weeks: PublishWrite[],
    locationIds: string[],
    actorId: string,
  ): Promise<PublishResult> {
    const rows = JSON.stringify(
      weeks.map((w) => ({
        week_start: w.start,
        version: w.version,
        snapshot: w.snapshot,
      })),
    );
    // audit ids come from the application (ADR-004): one row per week × location
    const audits = JSON.stringify(
      weeks.flatMap((w) =>
        locationIds.map((l) => ({
          id: uuidv7(),
          location_id: l,
          changes: {
            entry: {
              from: null,
              to: { date: w.start, kind: "week", changes: w.changes },
            },
          },
        })),
      ),
    );
    try {
      // All or nothing: a duplicate first publication fails on the primary key,
      // a stale version makes the hit count short → division by zero aborts
      // the whole statement (neon-http has no transactions, ADR-004).
      await this.db.execute(sql`
        with r as (
          select * from jsonb_to_recordset(${rows}::jsonb) as x(week_start date, version int, snapshot jsonb)
        ), ins as (
          insert into ${schedulePublications} (week_start, snapshot, published_by)
          select r.week_start, r.snapshot, ${actorId}::uuid from r where r.version is null
          returning week_start
        ), upd as (
          update ${schedulePublications} p
          set snapshot = r.snapshot, published_by = ${actorId}::uuid, published_at = now(),
            version = p.version + 1, updated_at = now()
          from r where r.version is not null and p.week_start = r.week_start and p.version = r.version
          returning p.week_start
        ), a as (
          insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
          select x.id, ${ENTITY_TYPE}::text, x.location_id, 'published', ${actorId}::uuid, x.changes
          from jsonb_to_recordset(${audits}::jsonb) as x(id uuid, location_id uuid, changes jsonb)
        )
        select 1 / (case when (select count(*) from ins) + (select count(*) from upd) = ${weeks.length} then 1 else 0 end) as ok`);
      return { kind: "ok" };
    } catch (error) {
      if (!isUnique(error) && !isDivisionByZero(error)) throw error;
      const current = await this.publications(
        weeks.map((w) => w.start).sort()[0] as string,
        weeks
          .map((w) => w.start)
          .sort()
          .at(-1) as string,
      );
      const stale = weeks
        .filter((w) => {
          const c = current.find((p) => p.weekStart === w.start);
          return (c?.version ?? null) !== w.version;
        })
        .map((w) => w.start);
      return { kind: "conflict", weeks: stale };
    }
  }

  async unpublish(
    start: string,
    version: number,
    locationIds: string[],
    actorId: string,
  ): Promise<UnpublishResult> {
    const audits = JSON.stringify(
      locationIds.map((l) => ({
        id: uuidv7(),
        location_id: l,
        changes: { entry: { from: { date: start, kind: "week" }, to: null } },
      })),
    );
    const r = await this.db.execute<{ n: number }>(sql`
      with d as (
        delete from ${schedulePublications} where week_start = ${start}::date and version = ${version}
        returning week_start
      ), a as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select x.id, ${ENTITY_TYPE}::text, x.location_id, 'unpublished', ${actorId}::uuid, x.changes
        from jsonb_to_recordset(${audits}::jsonb) as x(id uuid, location_id uuid, changes jsonb)
        where exists (select 1 from d)
      )
      select count(*)::int as n from d`);
    if ((r.rows[0]?.n ?? 0) > 0) return { kind: "ok" };
    const [current] = await this.publications(start, start);
    return current ? { kind: "conflict", current } : { kind: "not_found" };
  }

  async closeDays(w: CloseWrite, actorId: string) {
    const days = JSON.stringify(
      w.days.map((d) => ({
        id: uuidv7(),
        audit: uuidv7(),
        location_id: d.locationId,
        date: d.date,
      })),
    );
    const pairs = JSON.stringify(
      w.remove.map((a) => ({ a: a.id, audit: uuidv7() })),
    );
    const r = await this.db.execute<{ closed: number; removed: number }>(sql`
      with x as (
        select * from jsonb_to_recordset(${days}::jsonb) as x(id uuid, audit uuid, location_id uuid, date date)
      ), o as (
        delete from ${shiftOverrides} s using x
        where s.location_id = x.location_id and s.date = x.date and s.kind <> 'closed'
        returning s.id
      ), p as (
        select (y->>'a')::uuid as assignment_id, (y->>'audit')::uuid as audit_id from jsonb_array_elements(${pairs}::jsonb) y
      ), d as (
        delete from ${shiftAssignments} s using p where s.id = p.assignment_id
        returning p.audit_id, s.location_id, s.employee_id, s.date::text as date, s.start_time, s.end_time, s.shift_start, s.shift_end
      ), a1 as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select d.audit_id, ${ENTITY_TYPE}::text, d.location_id, 'unassigned', ${actorId}::uuid,
          jsonb_build_object('entry', jsonb_build_object('from', jsonb_build_object(
            'date', d.date, 'employeeId', d.employee_id, 'start', d.start_time, 'end', d.end_time,
            'shiftStart', d.shift_start, 'shiftEnd', d.shift_end), 'to', null),
            'reason', jsonb_build_object('from', null, 'to', 'day_closed'))
        from d
      ), c as (
        insert into ${shiftOverrides} (id, location_id, date, kind, reason, created_by)
        select x.id, x.location_id, x.date, 'closed', ${w.reason}::text, ${actorId}::uuid from x
        on conflict (location_id, date) where kind = 'closed'
        do update set reason = excluded.reason, version = ${shiftOverrides}.version + 1, updated_at = now()
        returning location_id
      ), a2 as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select x.audit, ${ENTITY_TYPE}::text, x.location_id, 'day_closed', ${actorId}::uuid,
          jsonb_build_object('entry', jsonb_build_object('from', null, 'to',
            jsonb_build_object('date', x.date::text, 'kind', 'closed', 'reason', ${w.reason}::text)))
        from x
      )
      select (select count(*)::int from c) as closed, (select count(*)::int from d) as removed`);
    return r.rows[0] ?? { closed: 0, removed: 0 };
  }

  async reopenDays(
    days: { locationId: string; date: string }[],
    actorId: string,
  ) {
    const rows = JSON.stringify(
      days.map((d) => ({
        audit: uuidv7(),
        location_id: d.locationId,
        date: d.date,
      })),
    );
    const r = await this.db.execute<{ n: number }>(sql`
      with x as (
        select * from jsonb_to_recordset(${rows}::jsonb) as x(audit uuid, location_id uuid, date date)
      ), d as (
        delete from ${shiftOverrides} s using x
        where s.location_id = x.location_id and s.date = x.date and s.kind = 'closed'
        returning s.location_id, s.date, s.reason
      ), a as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select x.audit, ${ENTITY_TYPE}::text, d.location_id, 'day_reopened', ${actorId}::uuid,
          jsonb_build_object('entry', jsonb_build_object('from',
            jsonb_build_object('date', d.date::text, 'kind', 'closed', 'reason', d.reason), 'to', null))
        from d join x on x.location_id = d.location_id and x.date = d.date
      )
      select count(*)::int as n from d`);
    return r.rows[0]?.n ?? 0;
  }

  async employeeNames(ids: string[]) {
    if (ids.length === 0) return {};
    const r = await this.db.execute<{ id: string; name: string }>(sql`
      select id, first_name || ' ' || last_name as name from ${employees}
      where id::text in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`);
    return Object.fromEntries(r.rows.map((x) => [x.id, x.name]));
  }

  async printNames(employeeIds: string[], locationIds: string[]) {
    const [emps, locs] = await Promise.all([
      this.db.execute<{ id: string; firstName: string; lastName: string }>(sql`
        select id, first_name as "firstName", last_name as "lastName" from ${employees}
        where id::text in (select jsonb_array_elements_text(${JSON.stringify(employeeIds)}::jsonb))`),
      this.db.execute<{ id: string; name: string }>(sql`
        select id, name from ${locations}
        where id::text in (select jsonb_array_elements_text(${JSON.stringify(locationIds)}::jsonb))`),
    ]);
    return {
      employees: Object.fromEntries(
        emps.rows.map(({ id, firstName, lastName }) => [
          id,
          { firstName, lastName },
        ]),
      ),
      locations: Object.fromEntries(locs.rows.map((l) => [l.id, l.name])),
    };
  }

  async lastAssignmentDate(employeeId: string, from: string) {
    const r = await this.db.execute<{ d: string | null }>(sql`
      select max(date)::text as d from ${shiftAssignments}
      where employee_id = ${employeeId} and date >= ${from}::date`);
    return r.rows[0]?.d ?? null;
  }

  async range(
    start: string,
    end: string,
    today: string,
  ): Promise<ScheduleWeek> {
    const ovs = await this.db.execute<RawOverride>(sql`
      select ${OV_COLS} from ${shiftOverrides} where date between ${start}::date and ${end}::date
      order by date, start_time nulls last`);
    const [locs, asg] = await Promise.all([
      this.db.execute<{
        id: string;
        name: string;
        openingHours: ScheduleWeek["locations"][number]["openingHours"];
        windows: unknown;
      }>(sql`
        select l.id, l.name, l.opening_hours as "openingHours", coalesce(s.windows, '[]'::jsonb) as windows
        from ${locations} l left join ${locationStaffing} s on s.location_id = l.id
        where l.active order by lower(l.name)`),
      this.db.execute<Raw<Assignment>>(sql`
        select ${COLS} from ${shiftAssignments} where date between ${start}::date and ${end}::date
        order by date, start_time`),
    ]);
    const assignments = asg.rows.map(toAssignment);
    const assignedIds = [...new Set(assignments.map((a) => a.employeeId))];
    const emps = await this.db.execute<ScheduleWeek["employees"][number]>(sql`
      select e.id, e.first_name as "firstName", e.last_name as "lastName", e.active, e.is_floater as "isFloater",
        e.location_mode as "locationMode",
        e.requires_partner as "requiresPartner",
        coalesce((select json_agg(eq.qualification_id) from ${employeeQualifications} eq where eq.employee_id = e.id), '[]') as "qualificationIds",
        coalesce(e.weekly_minutes_override, ct.weekly_minutes) as "weeklyTarget",
        ct.allowed_shift_minutes as "allowedShiftMinutes", ct.max_daily_minutes as "maxDailyMinutes",
        coalesce((select json_agg(json_build_object('locationId', el.location_id, 'trained', el.trained, 'preference', el.preference, 'released', el.released))
          from ${employeeLocations} el where el.employee_id = e.id), '[]') as locations
      from ${employees} e join ${contractTypes} ct on ct.id = e.contract_type_id
      where e.active or e.id::text in (select jsonb_array_elements_text(${JSON.stringify(assignedIds)}::jsonb))
      order by lower(e.last_name), lower(e.first_name)`);
    const ids = JSON.stringify(emps.rows.map((e) => e.id));
    const [abs, rules, quals] = await Promise.all([
      this.db.execute<Raw<Absence>>(sql`
        select id, employee_id as "employeeId", kind, start_date::text as "startDate", end_date::text as "endDate",
          start_time as "startTime", end_time as "endTime", note, version, updated_at as "updatedAt"
        from ${absences}
        where employee_id::text in (select jsonb_array_elements_text(${ids}::jsonb))
          and start_date <= ${end}::date and end_date >= ${start}::date`),
      this.db.execute<Raw<AvailabilityRule>>(sql`
        select id, employee_id as "employeeId", weekdays, start_time as "startTime", end_time as "endTime", version, updated_at as "updatedAt"
        from ${availabilityRules} where employee_id::text in (select jsonb_array_elements_text(${ids}::jsonb))`),
      this.db.execute<{ id: string; name: string; active: boolean }>(sql`
        select id, name, active from ${qualifications} order by lower(name)`),
    ]);
    return {
      start,
      today,
      locations: locs.rows.map((l) => ({
        id: l.id,
        name: l.name,
        openingHours: l.openingHours,
        staffingWindows:
          l.windows as ScheduleWeek["locations"][number]["staffingWindows"],
      })),
      employees: emps.rows.map((e) => ({
        ...e,
        allowedShiftMinutes: (e.allowedShiftMinutes ?? []).map(Number),
      })),
      assignments,
      absences: abs.rows.map((a) => ({ ...a, updatedAt: iso(a.updatedAt) })),
      rules: rules.rows.map((r) => ({ ...r, updatedAt: iso(r.updatedAt) })),
      overrides: ovs.rows.map(toOverride),
      qualifications: quals.rows,
    };
  }

  async get(id: string) {
    const r = await this.db.execute<Raw<Assignment>>(
      sql`select ${COLS} from ${shiftAssignments} where id = ${id}`,
    );
    return r.rows[0] ? toAssignment(r.rows[0]) : null;
  }

  async assign(input: AssignInput, actorId: string): Promise<AssignResult> {
    try {
      const r = await this.db.execute<Raw<Assignment>>(sql`
        with t as (
          insert into ${shiftAssignments} (id, location_id, employee_id, date, start_time, end_time, shift_start, shift_end, created_by)
          values (${uuidv7()}, ${input.locationId}, ${input.employeeId}, ${input.date}::date, ${input.start}, ${input.end},
            ${input.shiftStart}, ${input.shiftEnd}, ${actorId})
          returning ${COLS}
        ), a as (
          insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
          select ${uuidv7()}, ${ENTITY_TYPE}, t."locationId", 'assigned', ${actorId},
            ${JSON.stringify({ entry: { from: null, to: input.aloneConfirmed ? { ...snapshot(input), aloneConfirmed: true } : snapshot(input) } })}::jsonb from t
        )
        select * from t`);
      return {
        kind: "ok",
        assignment: toAssignment(r.rows[0] as Raw<Assignment>),
      };
    } catch (error) {
      if (isExclusionViolation(error)) return { kind: "overlap" };
      throw error;
    }
  }

  async unassign(
    id: string,
    version: number,
    actorId: string,
  ): Promise<RemoveResult> {
    const before = await this.get(id);
    if (!before) return { kind: "not_found" };
    const r = await this.db.execute<Raw<Assignment>>(sql`
      with t as (
        delete from ${shiftAssignments} where id = ${id} and version = ${version} returning ${COLS}
      ), a as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select ${uuidv7()}, ${ENTITY_TYPE}, t."locationId", 'unassigned', ${actorId},
          ${JSON.stringify({ entry: { from: snapshot(before), to: null } })}::jsonb from t
      )
      select * from t`);
    if (r.rows[0]) return { kind: "ok", assignment: toAssignment(r.rows[0]) };
    const current = await this.get(id);
    return current ? { kind: "conflict", current } : { kind: "not_found" };
  }

  async history(
    locationId: string,
    start: string,
  ): Promise<ScheduleHistoryEntry[]> {
    const end = addDays(start, 6);
    const r = await this.db.execute<{
      id: string;
      action: AuditEntry["action"];
      actorEmail: string | null;
      occurredAt: string | Date;
      changes: AuditEntry["changes"];
      employeeName: string | null;
    }>(sql`
      select a.id, a.action, u.email as "actorEmail", a.occurred_at as "occurredAt", a.changes,
        e.first_name || ' ' || e.last_name as "employeeName"
      from ${auditEvents} a left join ${users} u on u.id = a.actor_user_id
      left join ${employees} e on e.id = (coalesce(a.changes->'entry'->'to'->>'employeeId', a.changes->'entry'->'from'->>'employeeId'))::uuid
      where a.entity_type = ${ENTITY_TYPE} and a.entity_id = ${locationId}
        and coalesce(a.changes->'entry'->'to'->>'date', a.changes->'entry'->'from'->>'date') between ${start} and ${end}
      order by a.occurred_at desc, a.id desc`);
    return r.rows.map((x) => ({ ...x, occurredAt: iso(x.occurredAt) }));
  }

  private where(target: Target) {
    return "employeeId" in target
      ? sql`employee_id = ${target.employeeId}`
      : sql`location_id = ${target.locationId}`;
  }

  async futureCount(target: Target, today: string) {
    const r = await this.db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${shiftAssignments} where ${this.where(target)} and date > ${today}::date`,
    );
    return r.rows[0]?.n ?? 0;
  }

  async removeFutureAndDeactivate(
    target: Target,
    version: number,
    today: string,
    actorId: string,
  ): Promise<DeactivateResult> {
    const isEmployee = "employeeId" in target;
    const table = isEmployee ? employees : locations;
    const id = isEmployee ? target.employeeId : target.locationId;
    const reason = isEmployee ? "employee_deactivated" : "location_deactivated";
    // Audit IDs come from the application (ADR-004): read the affected
    // assignments first and pair each with a v7 id. An assignment created in
    // the tiny window in between survives and shows up as a conflict.
    const future = await this.db.execute<{ id: string }>(
      sql`select id from ${shiftAssignments} where ${this.where(target)} and date > ${today}::date`,
    );
    const pairs = JSON.stringify(
      future.rows.map((r) => ({ a: r.id, audit: uuidv7() })),
    );
    const r = await this.db.execute<{ removed: number; updated: number }>(sql`
      with t as (
        update ${table} set active = false, version = version + 1, updated_at = now()
        where id = ${id} and version = ${version} and active
        returning id
      ), p as (
        select (x->>'a')::uuid as assignment_id, (x->>'audit')::uuid as audit_id from jsonb_array_elements(${pairs}::jsonb) x
      ), d as (
        delete from ${shiftAssignments} s using p
        where s.id = p.assignment_id and exists (select 1 from t)
        returning p.audit_id, s.location_id, s.employee_id, s.date::text as date, s.start_time, s.end_time, s.shift_start, s.shift_end
      ), a1 as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select ${uuidv7()}::uuid, ${isEmployee ? "employee" : "location"}::text, t.id, 'deactivated', ${actorId}::uuid,
          '{"active":{"from":true,"to":false}}'::jsonb from t
      ), a2 as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select d.audit_id, ${ENTITY_TYPE}::text, d.location_id, 'unassigned', ${actorId}::uuid,
          jsonb_build_object('entry', jsonb_build_object('from', jsonb_build_object(
            'date', d.date, 'employeeId', d.employee_id, 'start', d.start_time, 'end', d.end_time,
            'shiftStart', d.shift_start, 'shiftEnd', d.shift_end), 'to', null), 'reason', jsonb_build_object('from', null, 'to', ${reason}::text))
        from d
      )
      select (select count(*)::int from d) as removed, (select count(*)::int from t) as updated`);
    const row = r.rows[0];
    if (row && row.updated > 0) return { kind: "ok", removed: row.removed };
    const exists = await this.db.execute(
      sql`select 1 from ${table} where id = ${id}`,
    );
    return exists.rows.length ? { kind: "conflict" } : { kind: "not_found" };
  }

  async getOverride(id: string) {
    const r = await this.db.execute<RawOverride>(
      sql`select ${OV_COLS} from ${shiftOverrides} where id = ${id}`,
    );
    return r.rows[0] ? toOverride(r.rows[0]) : null;
  }

  async listOverrides(locationId: string, from: string) {
    const r = await this.db.execute<RawOverride>(
      sql`select ${OV_COLS} from ${shiftOverrides}
        where location_id = ${locationId} and date >= ${from}::date
        order by date, coalesce(start_time, base_start), coalesce(end_time, base_end)`,
    );
    return r.rows.map(toOverride);
  }

  async writeOverride(
    w: OverrideWrite,
    actorId: string,
  ): Promise<OverrideResult> {
    const op =
      w.op.type === "insert"
        ? sql`insert into ${shiftOverrides} (id, location_id, date, kind, base_start, base_end, start_time, end_time, people, created_by)
            values (${uuidv7()}, ${w.op.row.locationId}, ${w.op.row.date}::date, ${w.op.row.kind}, ${w.op.row.baseStart}::text, ${w.op.row.baseEnd}::text,
              ${w.op.row.start}::text, ${w.op.row.end}::text, ${w.op.row.people}::int, ${actorId})
            returning ${OV_COLS}`
        : w.op.type === "update"
          ? sql`update ${shiftOverrides} set kind = ${w.op.set.kind}, start_time = ${w.op.set.start}::text, end_time = ${w.op.set.end}::text,
              people = ${w.op.set.people}::int, version = version + 1, updated_at = now()
              where id = ${w.op.id} and version = ${w.op.version} returning ${OV_COLS}`
          : sql`delete from ${shiftOverrides} where id = ${w.op.id} and version = ${w.op.version} returning ${OV_COLS}`;
    // Audit IDs from the application (ADR-004).
    const pairs = JSON.stringify(
      w.remove.map((a) => ({ a: a.id, audit: uuidv7() })),
    );
    const anchor = w.anchor ?? { start: null, end: null };
    try {
      const r = await this.db.execute<RawOverride>(sql`
        with o as (${op}),
        k as (
          update ${shiftAssignments} set shift_start = ${anchor.start}::text, shift_end = ${anchor.end}::text,
            version = version + 1, updated_at = now()
          where id::text in (select jsonb_array_elements_text(${JSON.stringify(w.keep)}::jsonb))
            and ${anchor.start}::text is not null and exists (select 1 from o)
        ),
        p as (
          select (x->>'a')::uuid as assignment_id, (x->>'audit')::uuid as audit_id from jsonb_array_elements(${pairs}::jsonb) x
        ),
        d as (
          delete from ${shiftAssignments} s using p where s.id = p.assignment_id and exists (select 1 from o)
          returning p.audit_id, s.location_id, s.employee_id, s.date::text as date, s.start_time, s.end_time, s.shift_start, s.shift_end
        ),
        a1 as (
          insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
          select ${uuidv7()}::uuid, ${ENTITY_TYPE}::text, o."locationId", ${w.action}::text, ${actorId}::uuid,
            jsonb_build_object('entry', jsonb_build_object('from', null, 'to', ${JSON.stringify(w.snapshot)}::jsonb))
          from o
        ),
        a2 as (
          insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
          select d.audit_id, ${ENTITY_TYPE}::text, d.location_id, 'unassigned', ${actorId}::uuid,
            jsonb_build_object('entry', jsonb_build_object('from', jsonb_build_object(
              'date', d.date, 'employeeId', d.employee_id, 'start', d.start_time, 'end', d.end_time,
              'shiftStart', d.shift_start, 'shiftEnd', d.shift_end), 'to', null),
              'reason', jsonb_build_object('from', null, 'to', 'shift_changed'))
          from d
        )
        select * from o`);
      const row = r.rows[0];
      if (row)
        return {
          kind: "ok",
          override: w.op.type === "delete" ? null : toOverride(row),
        };
      if (w.op.type === "insert") throw new Error("insert returned no row");
      const current = await this.getOverride(w.op.id);
      return current ? { kind: "conflict", current } : { kind: "not_found" };
    } catch (error) {
      if (isUnique(error)) return { kind: "already_overridden" };
      throw error;
    }
  }

  async createCopy(
    meta: CopyInput,
    inputs: AssignInput[],
    actorId: string,
    today: string,
  ): Promise<CreateCopyResult> {
    const copyId = uuidv7();
    // IDs for assignments and audit rows come from the application (ADR-004).
    const rows = JSON.stringify(
      inputs.map((i) => ({
        id: uuidv7(),
        audit: uuidv7(),
        location_id: i.locationId,
        employee_id: i.employeeId,
        date: i.date,
        start_time: i.start,
        end_time: i.end,
        shift_start: i.shiftStart,
        shift_end: i.shiftEnd,
      })),
    );
    try {
      await this.db.execute(sql`
        with c as (
          insert into ${scheduleCopies} (id, source_start, target_starts, location_ids, copied, created_by)
          values (${copyId}, ${meta.sourceStart}::date, ${JSON.stringify(meta.targetStarts)}::jsonb,
            ${JSON.stringify(meta.locationIds)}::jsonb, ${inputs.length}, ${actorId})
          returning id
        ), r as (
          select * from jsonb_to_recordset(${rows}::jsonb) as x(id uuid, audit uuid, location_id uuid, employee_id uuid,
            date date, start_time text, end_time text, shift_start text, shift_end text)
        ), t as (
          insert into ${shiftAssignments} (id, location_id, employee_id, date, start_time, end_time, shift_start, shift_end, created_by, copy_id)
          select r.id, r.location_id, r.employee_id, r.date, r.start_time, r.end_time, r.shift_start, r.shift_end, ${actorId}::uuid, c.id
          from r cross join c
          returning id
        ), a as (
          insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
          select r.audit, ${ENTITY_TYPE}::text, r.location_id, 'assigned', ${actorId}::uuid,
            jsonb_build_object('entry', jsonb_build_object('from', null, 'to', jsonb_build_object(
              'date', r.date::text, 'employeeId', r.employee_id, 'start', r.start_time, 'end', r.end_time,
              'shiftStart', r.shift_start, 'shiftEnd', r.shift_end)),
              'reason', jsonb_build_object('from', null, 'to', 'week_copied'))
          from r cross join c
        )
        select (select count(*)::int from t) as n`);
    } catch (error) {
      if (isExclusionViolation(error)) return { kind: "overlap" };
      throw error;
    }
    const copy = await this.getCopy(copyId, today);
    if (!copy) throw new Error("copy vanished after insert");
    return { kind: "ok", copy };
  }

  async listCopies(today: string): Promise<ScheduleCopy[]> {
    const r = await this.db.execute<RawCopy>(sql`
      select ${copyCols(today)} from ${scheduleCopies} c left join ${users} u on u.id = c.created_by
      order by c.created_at desc, c.id desc limit 20`);
    return r.rows.map(toCopy);
  }

  async getCopy(id: string, today: string): Promise<ScheduleCopy | null> {
    const r = await this.db.execute<RawCopy>(sql`
      select ${copyCols(today)} from ${scheduleCopies} c left join ${users} u on u.id = c.created_by
      where c.id = ${id}`);
    return r.rows[0] ? toCopy(r.rows[0]) : null;
  }

  async undoCopy(
    id: string,
    version: number,
    today: string,
    actorId: string,
  ): Promise<UndoCopyResult> {
    // pair each affected assignment with an app-generated audit id (ADR-004)
    const affected = await this.db.execute<{ id: string }>(
      sql`select id from ${shiftAssignments} where copy_id = ${id} and date >= ${today}::date`,
    );
    const pairs = JSON.stringify(
      affected.rows.map((r) => ({ a: r.id, audit: uuidv7() })),
    );
    const r = await this.db.execute<{ removed: number; updated: number }>(sql`
      with t as (
        update ${scheduleCopies} set undone_at = now(), undone_by = ${actorId}, version = version + 1, updated_at = now()
        where id = ${id} and version = ${version} and undone_at is null
        returning id
      ), p as (
        select (x->>'a')::uuid as assignment_id, (x->>'audit')::uuid as audit_id from jsonb_array_elements(${pairs}::jsonb) x
      ), d as (
        delete from ${shiftAssignments} s using p
        where s.id = p.assignment_id and s.copy_id = ${id}::uuid and exists (select 1 from t)
        returning p.audit_id, s.location_id, s.employee_id, s.date::text as date, s.start_time, s.end_time, s.shift_start, s.shift_end
      ), a as (
        insert into ${auditEvents} (id, entity_type, entity_id, action, actor_user_id, changes)
        select d.audit_id, ${ENTITY_TYPE}::text, d.location_id, 'unassigned', ${actorId}::uuid,
          jsonb_build_object('entry', jsonb_build_object('from', jsonb_build_object(
            'date', d.date, 'employeeId', d.employee_id, 'start', d.start_time, 'end', d.end_time,
            'shiftStart', d.shift_start, 'shiftEnd', d.shift_end), 'to', null),
            'reason', jsonb_build_object('from', null, 'to', 'copy_undone'))
        from d
      )
      select (select count(*)::int from d) as removed, (select count(*)::int from t) as updated`);
    const row = r.rows[0];
    const current = await this.getCopy(id, today);
    if (!current) return { kind: "not_found" };
    if (row && row.updated > 0)
      return { kind: "ok", removed: row.removed, copy: current };
    return { kind: "conflict", current };
  }
}
