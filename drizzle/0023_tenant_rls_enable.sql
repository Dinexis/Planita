-- 0023_tenant_rls_enable (story 8fea1e0b, ADR-006), deploy 2 of 2.
-- Only after deploy 1 (0021/0022 + tenant-aware app) runs on this
-- environment: the previous app version then already sets the context.
-- tenant_id now comes from the request's tenant; RLS is enabled and forced.
ALTER TABLE "absences" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "availability_rules" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "contract_types" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "employee_locations" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "employee_qualifications" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "employee_system_accesses" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "employees" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "location_kinds" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "location_staffing" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "locations" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "qualifications" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "role_permissions" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "roles" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "schedule_copies" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "schedule_publications" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "shift_assignments" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "shift_overrides" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "system_accesses" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "tenant_settings" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "user_roles" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "tenant_id" SET DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid;;--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'roles', 'role_permissions', 'user_roles', 'audit_events',
    'location_kinds', 'locations', 'location_staffing', 'contract_types',
    'qualifications', 'system_accesses', 'employees', 'employee_qualifications',
    'employee_system_accesses', 'employee_locations', 'absences',
    'availability_rules', 'shift_assignments', 'shift_overrides',
    'schedule_copies', 'schedule_publications', 'tenant_settings'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    -- FORCE: the table owner is bound too (except roles with BYPASSRLS).
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END
$$;
