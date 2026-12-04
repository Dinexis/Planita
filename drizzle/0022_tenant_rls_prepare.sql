-- 0022_tenant_rls_prepare (story 8fea1e0b, ADR-006), deploy 1 of 2.
-- Role, grants, pre-auth functions and policies. RLS itself stays DISABLED
-- until 0023, so the previous app version (connected as owner, no tenant
-- context) keeps working (ADR-009).
--
-- The app drops privileges per request: every batch starts with
-- set_config('role', 'schichtplaner_app', true) + set_config('app.tenant_id', …)
-- (src/api/db/client.ts). The owner login stays for migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schichtplaner_app') THEN
    CREATE ROLE schichtplaner_app NOLOGIN;
  END IF;
END
$$;--> statement-breakpoint
-- PG16+: membership with SET lets the owner switch to the role.
DO $$
BEGIN
  EXECUTE format('GRANT schichtplaner_app TO %I WITH SET TRUE', current_user);
END
$$;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO schichtplaner_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO schichtplaner_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO schichtplaner_app;--> statement-breakpoint
-- ADR-015: the audit log is append-only — enforced by the database.
REVOKE UPDATE, DELETE ON "audit_events" FROM schichtplaner_app;--> statement-breakpoint
-- Operator data and the permission catalog are read-only for the app.
REVOKE INSERT, UPDATE, DELETE ON "tenants", "permissions" FROM schichtplaner_app;--> statement-breakpoint
-- One policy per tenant table, for the app role only. Under FORCE ROW LEVEL
-- SECURITY (0023) any other non-bypass role sees nothing (fail-closed).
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
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO schichtplaner_app '
      'USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) '
      'WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t);
  END LOOP;
END
$$;--> statement-breakpoint
-- Pre-auth lookups (login, refresh, e-mail verification) must find a user
-- before the tenant is known. They run as SECURITY DEFINER = the owner, and
-- the owner may read users (only users) for exactly these functions.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY auth_lookup ON "users" FOR SELECT TO %I USING (true)', current_user);
END
$$;--> statement-breakpoint
CREATE FUNCTION auth_user_by_email(p_email text)
RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, email_verified_at timestamptz, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT u.id, u.tenant_id, u.password_hash, u.email_verified_at, t.status
  FROM users u JOIN tenants t ON t.id = u.tenant_id
  WHERE u.email = p_email
$$;--> statement-breakpoint
CREATE FUNCTION auth_user_by_id(p_id uuid)
RETURNS TABLE (id uuid, tenant_id uuid, email text, email_verified_at timestamptz, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT u.id, u.tenant_id, u.email, u.email_verified_at, t.status
  FROM users u JOIN tenants t ON t.id = u.tenant_id
  WHERE u.id = p_id
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION auth_user_by_email(text), auth_user_by_id(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_user_by_email(text), auth_user_by_id(uuid) TO schichtplaner_app;
