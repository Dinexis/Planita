-- 0021_tenants (story 8fea1e0b, ADR-006), deploy 1 of 2.
-- tenant_id on every business table; existing rows belong to Mandant 1 via a
-- constant default, so the previous app version keeps working (ADR-009).
-- (tenant_id, id) keys first, then composite FKs: a row can only reference
-- rows of its own tenant. RLS comes in 0022 (prepared) and 0023 (enabled).
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_status_check" CHECK ("tenants"."status" in ('active', 'suspended'))
);--> statement-breakpoint
CREATE TABLE "tenant_settings" (
	"tenant_id" uuid PRIMARY KEY DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
-- Mandant 1 owns everything that existed before tenants (8fea1e0b, ADR-006).
INSERT INTO "tenants" ("id", "name") VALUES ('01a2414c-b7ca-763e-b610-d59f4be65120', 'Mandant 1');--> statement-breakpoint
INSERT INTO "tenant_settings" ("tenant_id") VALUES ('01a2414c-b7ca-763e-b610-d59f4be65120');--> statement-breakpoint
ALTER TABLE "roles" DROP CONSTRAINT "roles_key_unique";--> statement-breakpoint
ALTER TABLE "absences" DROP CONSTRAINT "absences_employee_id_employees_id_fk";--> statement-breakpoint
ALTER TABLE "availability_rules" DROP CONSTRAINT "availability_rules_employee_id_employees_id_fk";--> statement-breakpoint
ALTER TABLE "employee_locations" DROP CONSTRAINT "employee_locations_employee_id_employees_id_fk";--> statement-breakpoint
ALTER TABLE "employee_locations" DROP CONSTRAINT "employee_locations_location_id_locations_id_fk";--> statement-breakpoint
ALTER TABLE "employee_qualifications" DROP CONSTRAINT "employee_qualifications_employee_id_employees_id_fk";--> statement-breakpoint
ALTER TABLE "employee_qualifications" DROP CONSTRAINT "employee_qualifications_qualification_id_qualifications_id_fk";--> statement-breakpoint
ALTER TABLE "employee_system_accesses" DROP CONSTRAINT "employee_system_accesses_employee_id_employees_id_fk";--> statement-breakpoint
ALTER TABLE "employee_system_accesses" DROP CONSTRAINT "employee_system_accesses_system_access_id_system_accesses_id_fk";--> statement-breakpoint
ALTER TABLE "employees" DROP CONSTRAINT "employees_contract_type_id_contract_types_id_fk";--> statement-breakpoint
ALTER TABLE "location_staffing" DROP CONSTRAINT "location_staffing_location_id_locations_id_fk";--> statement-breakpoint
ALTER TABLE "locations" DROP CONSTRAINT "locations_kind_id_location_kinds_id_fk";--> statement-breakpoint
ALTER TABLE "role_permissions" DROP CONSTRAINT "role_permissions_role_id_roles_id_fk";--> statement-breakpoint
ALTER TABLE "shift_assignments" DROP CONSTRAINT "shift_assignments_location_id_locations_id_fk";--> statement-breakpoint
ALTER TABLE "shift_assignments" DROP CONSTRAINT "shift_assignments_employee_id_employees_id_fk";--> statement-breakpoint
ALTER TABLE "shift_assignments" DROP CONSTRAINT "shift_assignments_copy_id_schedule_copies_id_fk";--> statement-breakpoint
ALTER TABLE "shift_overrides" DROP CONSTRAINT "shift_overrides_location_id_locations_id_fk";--> statement-breakpoint
ALTER TABLE "user_roles" DROP CONSTRAINT "user_roles_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "user_roles" DROP CONSTRAINT "user_roles_role_id_roles_id_fk";--> statement-breakpoint
DROP INDEX "contract_types_name_lower_idx";--> statement-breakpoint
DROP INDEX "location_kinds_name_lower_idx";--> statement-breakpoint
DROP INDEX "locations_name_lower_idx";--> statement-breakpoint
DROP INDEX "qualifications_name_lower_idx";--> statement-breakpoint
DROP INDEX "roles_single_default";--> statement-breakpoint
DROP INDEX "system_accesses_name_lower_idx";--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "availability_rules" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "contract_types" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_locations" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_qualifications" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_system_accesses" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "location_kinds" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "location_staffing" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "qualifications" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_copies" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_publications" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "shift_overrides" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "system_accesses" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "user_roles" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tenant_id" uuid DEFAULT '01a2414c-b7ca-763e-b610-d59f4be65120'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_publications" DROP CONSTRAINT "schedule_publications_pkey";--> statement-breakpoint
ALTER TABLE "schedule_publications" ADD CONSTRAINT "schedule_publications_tenant_id_week_start_pk" PRIMARY KEY("tenant_id","week_start");--> statement-breakpoint
ALTER TABLE "contract_types" ADD CONSTRAINT "contract_types_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "location_kinds" ADD CONSTRAINT "location_kinds_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_key_unique" UNIQUE("tenant_id","key");--> statement-breakpoint
ALTER TABLE "schedule_copies" ADD CONSTRAINT "schedule_copies_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "system_accesses" ADD CONSTRAINT "system_accesses_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_rules" ADD CONSTRAINT "availability_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_rules" ADD CONSTRAINT "availability_rules_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_types" ADD CONSTRAINT "contract_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_locations" ADD CONSTRAINT "employee_locations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_locations" ADD CONSTRAINT "employee_locations_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_locations" ADD CONSTRAINT "employee_locations_location_fk" FOREIGN KEY ("tenant_id","location_id") REFERENCES "public"."locations"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_qualifications" ADD CONSTRAINT "employee_qualifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_qualifications" ADD CONSTRAINT "employee_qualifications_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_qualifications" ADD CONSTRAINT "employee_qualifications_qualification_fk" FOREIGN KEY ("tenant_id","qualification_id") REFERENCES "public"."qualifications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_system_accesses" ADD CONSTRAINT "employee_system_accesses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_system_accesses" ADD CONSTRAINT "employee_system_accesses_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_system_accesses" ADD CONSTRAINT "employee_system_accesses_access_fk" FOREIGN KEY ("tenant_id","system_access_id") REFERENCES "public"."system_accesses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_contract_type_fk" FOREIGN KEY ("tenant_id","contract_type_id") REFERENCES "public"."contract_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_kinds" ADD CONSTRAINT "location_kinds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_staffing" ADD CONSTRAINT "location_staffing_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location_staffing" ADD CONSTRAINT "location_staffing_location_fk" FOREIGN KEY ("tenant_id","location_id") REFERENCES "public"."locations"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_kind_fk" FOREIGN KEY ("tenant_id","kind_id") REFERENCES "public"."location_kinds"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qualifications" ADD CONSTRAINT "qualifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "public"."roles"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_copies" ADD CONSTRAINT "schedule_copies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_publications" ADD CONSTRAINT "schedule_publications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_location_fk" FOREIGN KEY ("tenant_id","location_id") REFERENCES "public"."locations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_copy_fk" FOREIGN KEY ("tenant_id","copy_id") REFERENCES "public"."schedule_copies"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_overrides" ADD CONSTRAINT "shift_overrides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_overrides" ADD CONSTRAINT "shift_overrides_location_fk" FOREIGN KEY ("tenant_id","location_id") REFERENCES "public"."locations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_accesses" ADD CONSTRAINT "system_accesses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "public"."roles"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_tenant_idx" ON "audit_events" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_types_name_lower_idx" ON "contract_types" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "location_kinds_name_lower_idx" ON "location_kinds" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "locations_name_lower_idx" ON "locations" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "qualifications_name_lower_idx" ON "qualifications" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "roles_single_default" ON "roles" USING btree ("tenant_id") WHERE "roles"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "system_accesses_name_lower_idx" ON "system_accesses" USING btree ("tenant_id",lower("name"));
