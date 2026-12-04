import { Hono } from "hono";
import { ROLES_MANAGE, SetRolesRequest } from "#shared/roles.js";
import { requirePermission } from "../auth/middleware.js";
import type { RoleRepository } from "../roles/repository.js";
import type { AppEnv } from "../types.js";
import { parseJson } from "../validation.js";
import { notFound, UUID } from "./catalogs.js";

const BASE = "/roles";

/**
 * Role management (story 4656b5b9). Mounted behind requireAuth; every endpoint
 * needs roles.manage (ADR-010). Logs carry user ids only, never emails.
 */
export function roleRoutes(repo: RoleRepository) {
  const app = new Hono<AppEnv>();
  const manage = requirePermission(ROLES_MANAGE);
  app.use(BASE, manage);
  app.use(`${BASE}/*`, manage);

  app.get(`${BASE}/users`, async (c) => c.json(await repo.list(), 200));
  app.get(`${BASE}/history`, async (c) =>
    c.json({ entries: await repo.history() }, 200),
  );
  app.put(`${BASE}/users/:userId`, async (c) => {
    const userId = c.req.param("userId");
    if (!UUID.test(userId)) return notFound(c);
    const parsed = await parseJson(c, SetRolesRequest);
    if ("response" in parsed) return parsed.response;
    const actorId = c.get("auth").userId;
    const result = await repo.setRoles(
      userId,
      parsed.data.roleIds,
      parsed.data.version,
      actorId,
    );
    const requestId = c.get("requestId");
    switch (result.kind) {
      case "ok":
        c.get("log").info({ userId, actorId }, "roles changed");
        return c.json(result.user, 200);
      case "not_found":
        return notFound(c);
      case "invalid_role":
        return c.json(
          {
            error: "validation_failed",
            requestId,
            issues: [
              { field: "roleIds", message: "Unbekannte oder feste Rolle." },
            ],
          },
          400,
        );
      case "version_conflict":
      case "last_role_manager":
        return c.json(
          { error: result.kind, current: result.current, requestId },
          409,
        );
    }
  });
  return app;
}
