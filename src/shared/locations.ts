import { z } from "zod";

export const WEEKDAYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;
export const Weekday = z.enum(WEEKDAYS);
export type Weekday = z.infer<typeof Weekday>;

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: "Montag",
  tue: "Dienstag",
  wed: "Mittwoch",
  thu: "Donnerstag",
  fri: "Freitag",
  sat: "Samstag",
  sun: "Sonntag",
};

/** Time of day, local time Europe/Berlin (ADR-004 amendment). */
export const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, {
  error: "Bitte eine Uhrzeit im Format HH:MM angeben.",
});

export const MAX_RANGES_PER_DAY = 6;

export const TimeRange = z
  .object({ weekday: Weekday, start: TimeOfDay, end: TimeOfDay })
  .refine((r) => r.start < r.end, {
    error:
      "Das Ende muss nach dem Beginn liegen (Zeiträume über Mitternacht sind nicht möglich).",
    path: ["end"],
  });
export type TimeRange = z.infer<typeof TimeRange>;

export const OpeningHours = z.array(TimeRange).superRefine((ranges, ctx) => {
  for (const day of WEEKDAYS) {
    const indexed = ranges
      .map((r, index) => ({ r, index }))
      .filter(({ r }) => r.weekday === day)
      .sort((a, b) => a.r.start.localeCompare(b.r.start));
    if (indexed.length > MAX_RANGES_PER_DAY) {
      ctx.addIssue({
        code: "custom",
        message: `Höchstens ${MAX_RANGES_PER_DAY} Zeiträume pro Tag.`,
        path: [indexed[MAX_RANGES_PER_DAY]?.index ?? 0, "start"],
      });
    }
    for (let i = 1; i < indexed.length; i++) {
      const prev = indexed[i - 1];
      const cur = indexed[i];
      // Touching ranges (12:00–12:00) are fine; overlapping ones are not.
      if (prev && cur && cur.r.start < prev.r.end) {
        ctx.addIssue({
          code: "custom",
          message: `Überschneidet sich mit ${prev.r.start}–${prev.r.end}.`,
          path: [cur.index, "start"],
        });
      }
    }
  }
});
export type OpeningHours = z.infer<typeof OpeningHours>;

/** Seeded location kinds (migration 0019, story 05fb7b20) — ordinary entries afterwards. */
export const SEEDED_KIND_IDS = {
  customerArea: "01a23a8f-3a53-7e1a-be89-39e1de45ccde",
  reception: "01a23a8f-3a56-7db2-bbfe-c4b3c05edcb0",
  trainingCenter: "01a23a8f-3a56-7395-ad95-1b645d5925ce",
  other: "01a23a8f-3a56-79e1-9a12-b232f9391527",
} as const;

/**
 * Keys of the former fixed kinds, as stored in location history entries
 * written before 05fb7b20. Newer entries store the kind's name directly.
 */
export const LEGACY_KIND_LABELS: Record<string, string> = {
  customer_area: "Kundenbereich",
  reception: "Empfang",
  training_center: "Schulungszentrum",
  other: "Sonstiges",
};

export const LocationInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "Bitte einen Namen angeben." })
    .max(80, { error: "Höchstens 80 Zeichen." }),
  kindId: z.uuid({ error: "Bitte eine Art auswählen." }),
  openingHours: OpeningHours,
});
export type LocationInput = z.infer<typeof LocationInput>;

const Version = z.number().int().positive();

export const LocationUpdate = LocationInput.extend({ version: Version });
export type LocationUpdate = z.infer<typeof LocationUpdate>;

export const VersionOnly = z.object({ version: Version });

export const Location = z.object({
  id: z.uuid(),
  name: z.string(),
  kindId: z.uuid(),
  kindName: z.string(),
  kindActive: z.boolean(),
  openingHours: OpeningHours,
  active: z.boolean(),
  version: Version,
  updatedAt: z.iso.datetime({ offset: true }),
});
export type Location = z.infer<typeof Location>;

export const LocationList = z.object({ locations: z.array(Location) });

export const AuditAction = z.enum([
  "created",
  "updated",
  "deactivated",
  "reactivated",
  // availability entries, recorded on the employee (ADR-015)
  "absence_added",
  "absence_changed",
  "absence_deleted",
  "rule_added",
  "rule_changed",
  "rule_deleted",
  // shift plan (entity shift_assignment, recorded on the location)
  "assigned",
  "unassigned",
  // day overrides (Teil 2), same entity as assignments
  "shift_added",
  "shift_changed",
  "shift_cancelled",
  "shift_reset",
  "shift_deleted",
  // publication of a week (f06c5243), recorded on every active location
  "published",
  "unpublished",
  // closed days (9ebfc3d5), recorded on the location
  "day_closed",
  "day_reopened",
  // role management (4656b5b9), recorded on the user (entity user_roles)
  "role_granted",
  "role_revoked",
]);
export type AuditAction = z.infer<typeof AuditAction>;

export const AuditEntry = z.object({
  id: z.uuid(),
  /** set where one list covers several entities (location kinds, 05fb7b20) */
  entityId: z.uuid().optional(),
  action: AuditAction,
  actorEmail: z.string().nullable(),
  occurredAt: z.iso.datetime({ offset: true }),
  changes: z.record(
    z.string(),
    z.object({ from: z.unknown(), to: z.unknown() }),
  ),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export const LocationHistory = z.object({ entries: z.array(AuditEntry) });

export const VersionConflict = z.object({
  error: z.literal("version_conflict"),
  current: Location,
});

// --- Location kinds (05fb7b20): same shape as the employee catalogs ---------
export {
  CatalogEntry as LocationKind,
  CatalogList as LocationKindList,
} from "./catalogs.js";
export const LocationKindHistory = z.object({ entries: z.array(AuditEntry) });
