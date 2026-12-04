-- 0020_role_management (story 4656b5b9): the planner assigns roles in the app.
-- users.role_version: optimistic lock for one user's role set (ADR-015).
-- roles.assignable: the roles the screen shows and accepts.
-- Permission roles.manage, granted to the role "planner" (ADR-010).
-- Existing user_roles rows are not touched. Fixed UUID v7 literal (ADR-004).
ALTER TABLE "roles" ADD COLUMN "assignable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
UPDATE "roles" SET "assignable" = true WHERE "key" IN ('planner', 'planning_assistant');--> statement-breakpoint
INSERT INTO "permissions" ("id", "key", "description") VALUES
  ('01a2402c-4f77-7212-b6ea-4a73898fea80', 'roles.manage', 'Assign and revoke roles of users');
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id") VALUES
  ('01a1ba61-3987-7335-b191-45b842820e6d', '01a2402c-4f77-7212-b6ea-4a73898fea80');
