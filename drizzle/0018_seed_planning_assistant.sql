-- 0018_seed_planning_assistant: permission schedule.read and role
-- "planning_assistant" (Planungsassistenz, story 49452a82, ADR-010).
-- schedule.read: view the shift plan, staffing demand and day exceptions.
-- planner gets schedule.read too; the assistant gets schedule.read and
-- availability.manage. Assigned at login/refresh from PLANNING_ASSISTANT_EMAILS.
-- Fixed UUID v7 literals — IDs come from the application, never from the DB.
INSERT INTO "permissions" ("id", "key", "description") VALUES
  ('01a23a57-3172-79ef-bc54-cb3d910ede00', 'schedule.read', 'View the shift plan, staffing demand and day exceptions');
--> statement-breakpoint
INSERT INTO "roles" ("id", "key", "name", "is_default") VALUES
  ('01a23a57-3173-76c0-bc0c-3ef5534f3014', 'planning_assistant', 'Planungsassistenz', false);
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id") VALUES
  ('01a1ba61-3987-7335-b191-45b842820e6d', '01a23a57-3172-79ef-bc54-cb3d910ede00'),
  ('01a23a57-3173-76c0-bc0c-3ef5534f3014', '01a23a57-3172-79ef-bc54-cb3d910ede00'),
  ('01a23a57-3173-76c0-bc0c-3ef5534f3014', '01a1bb74-a284-76d4-af35-ff7ae1531288');
