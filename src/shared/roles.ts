import { z } from "zod";
import { AuditEntry } from "./locations.js";

// Role management (story 4656b5b9). Only roles marked assignable are shown and
// accepted; the default role "member" stays hidden. Checks are always on the
// permission, never on a role key (ADR-010).

export const ROLES_MANAGE = "roles.manage";

export const AssignableRole = z.object({
  id: z.uuid(),
  key: z.string(),
  name: z.string(),
  /** The role carries roles.manage — needed for the last-holder hint. */
  managesRoles: z.boolean(),
});
export type AssignableRole = z.infer<typeof AssignableRole>;

export const RoleUser = z.object({
  id: z.uuid(),
  email: z.string(),
  /** Assignable roles only. */
  roleIds: z.array(z.uuid()),
  version: z.number().int().positive(),
});
export type RoleUser = z.infer<typeof RoleUser>;

export const RolesListResponse = z.object({
  roles: z.array(AssignableRole),
  users: z.array(RoleUser),
});
export type RolesListResponse = z.infer<typeof RolesListResponse>;

export const SetRolesRequest = z.object({
  /** The full desired set of assignable roles. */
  roleIds: z
    .array(z.uuid())
    .max(10)
    .refine((ids) => new Set(ids).size === ids.length, {
      error: "Jede Rolle nur einmal.",
    }),
  version: z.number().int().positive(),
});
export type SetRolesRequest = z.infer<typeof SetRolesRequest>;

export const RolesHistory = z.object({ entries: z.array(AuditEntry) });

export const ROLE_ERRORS = {
  versionConflict: "version_conflict",
  lastRoleManager: "last_role_manager",
} as const;
