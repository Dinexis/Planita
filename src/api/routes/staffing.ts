import { Hono } from "hono";
import {
  StaffingUpdate,
  windowsOutsideOpeningHours,
} from "#shared/staffing.js";
import { requireAnyPermission, requirePermission } from "../auth/middleware.js";
import type { CatalogRepository } from "../catalogs/repository.js";
import type { LocationRepository } from "../locations/repository.js";
import type { StaffingRepository } from "../staffing/repository.js";
import type { AppEnv } from "../types.js";
import { parseJson } from "../validation.js";
import { MANAGE } from "./locations.js";
import { SCHEDULE_MANAGE, SCHEDULE_READ } from "./schedule.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Staffing demand: write needs locations.manage, read also schedule.read (ADR-010, 49452a82). */
export function staffingRoutes(
  locations: LocationRepository,
  staffing: StaffingRepository,
  qualifications?: CatalogRepository,
) {
  const app = new Hono<AppEnv>();
  app.get(
    "/locations/:id/staffing",
    requireAnyPermission(MANAGE, SCHEDULE_READ, SCHEDULE_MANAGE),
    async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id) || !(await locations.get(id))) {
        return c.json(
          { error: "not_found", requestId: c.get("requestId") },
          404,
        );
      }
      return c.json(await staffing.get(id), 200);
    },
  );

  app.put("/locations/:id/staffing", requirePermission(MANAGE), async (c) => {
    const id = c.req.param("id");
    const location = UUID.test(id) ? await locations.get(id) : null;
    if (!location)
      return c.json({ error: "not_found", requestId: c.get("requestId") }, 404);

    const parsed = await parseJson(c, StaffingUpdate);
    if ("response" in parsed) return parsed.response;
    const { windows, version } = parsed.data;

    // Validated against the CURRENT opening hours — they may have changed since the form was opened.
    const outside = windowsOutsideOpeningHours(windows, location.openingHours);
    if (outside.length > 0) {
      return c.json(
        {
          error: "outside_opening_hours",
          requestId: c.get("requestId"),
          issues: outside.map((i) => ({
            field: `windows.${i}.start`,
            message: "Liegt außerhalb der Öffnungszeiten.",
          })),
        },
        400,
      );
    }

    // Qualifikationsbedarf (4a6e2b45): only known qualifications (inactive ok)
    if (qualifications) {
      const known = new Set((await qualifications.list()).map((q) => q.id));
      const issues = windows.flatMap((w, i) =>
        (w.qualifications ?? []).flatMap((q, j) =>
          known.has(q.qualificationId)
            ? []
            : [
                {
                  field: `windows.${i}.qualifications.${j}.qualificationId`,
                  message: "Unbekannte Qualifikation.",
                },
              ],
        ),
      );
      if (issues.length)
        return c.json(
          { error: "invalid_reference", issues, requestId: c.get("requestId") },
          400,
        );
    }

    const result = await staffing.save(
      id,
      windows,
      version,
      c.get("auth").userId,
    );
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
    return c.json(result.staffing, 200);
  });

  return app;
}
