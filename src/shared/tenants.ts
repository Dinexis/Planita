import { z } from "zod";

// Mandanten (ADR-006, story 8fea1e0b). Every existing record belonged to the
// single organisation before tenants existed — that organisation is
// Mandant 1. Fixed UUID v7 literal (ADR-004), referenced by migration 0021.
export const MANDANT_1_ID = "01a2414c-b7ca-763e-b610-d59f4be65120";

export const TENANT_STATUSES = ["active", "suspended"] as const;
export const TenantStatus = z.enum(TENANT_STATUSES);
export type TenantStatus = z.infer<typeof TenantStatus>;

/**
 * Per-tenant settings (AC5). Empty for now — later stories (e.g. 5ea604da:
 * approval mode, entry deadline) add their fields here. Unknown keys are kept
 * so an older app version never drops settings a newer one wrote (ADR-009).
 */
export const TenantSettings = z.looseObject({});
export type TenantSettings = z.infer<typeof TenantSettings>;
