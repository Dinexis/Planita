import { sql } from "drizzle-orm";
import { tenantSettings } from "#shared/db/schema.js";
import { TenantSettings } from "#shared/tenants.js";
import type { Db } from "../db/client.js";

export type StoredTenantSettings = {
  settings: TenantSettings;
  version: number;
};

/**
 * Settings of the current tenant (AC5, 8fea1e0b). RLS selects the row — call
 * inside a request or runWithTenant(). Writes come with the first story that
 * adds a setting (e.g. 5ea604da), together with ADR-015 version and audit.
 */
export interface TenantSettingsRepository {
  get(): Promise<StoredTenantSettings | null>;
}

export class DrizzleTenantSettingsRepository
  implements TenantSettingsRepository
{
  constructor(private readonly db: Db) {}

  async get() {
    const r = await this.db.execute<{ settings: unknown; version: number }>(
      sql`select settings, version from ${tenantSettings}`,
    );
    const row = r.rows[0];
    return row
      ? { settings: TenantSettings.parse(row.settings), version: row.version }
      : null;
  }
}
