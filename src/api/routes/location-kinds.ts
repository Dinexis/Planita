import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { CatalogInput, CatalogUpdate } from "#shared/catalogs.js";
import { requirePermission } from "../auth/middleware.js";
import type { LocationKindRepository } from "../catalogs/repository.js";
import type { AppEnv } from "../types.js";
import { parseJson } from "../validation.js";
import { activation, notFound, respond, UUID } from "./catalogs.js";
import { MANAGE } from "./locations.js";

const BASE = "/location-kinds";

/**
 * Standort-Arten (05fb7b20). Mounted behind requireAuth. The list is readable
 * for every signed-in user (names of locations); writes and the history need
 * locations.manage (ADR-010).
 */
export function locationKindRoutes(repo: LocationKindRepository) {
  const app = new Hono<AppEnv>();
  const manage = requirePermission(MANAGE);
  const guard = createMiddleware<AppEnv>(async (c, next) => {
    if (c.req.method === "GET" && c.req.path === BASE) return next();
    return manage(c, next);
  });
  app.use(BASE, guard);
  app.use(`${BASE}/*`, guard);

  app.get(BASE, async (c) => c.json({ items: await repo.list() }, 200));
  app.get(`${BASE}/history`, async (c) =>
    c.json({ entries: await repo.history() }, 200),
  );
  app.post(BASE, async (c) => {
    const parsed = await parseJson(c, CatalogInput);
    if ("response" in parsed) return parsed.response;
    return respond(
      c,
      await repo.create(parsed.data.name, c.get("auth").userId),
      201,
    );
  });
  app.put(`${BASE}/:id`, async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound(c);
    const parsed = await parseJson(c, CatalogUpdate);
    if ("response" in parsed) return parsed.response;
    return respond(
      c,
      await repo.rename(
        id,
        parsed.data.name,
        parsed.data.version,
        c.get("auth").userId,
      ),
    );
  });
  activation(app, BASE, (...a) => repo.setActive(...a));
  return app;
}
