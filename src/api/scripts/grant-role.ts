// Recovery (story 4656b5b9): grants one assignable role to an existing user,
// e.g. for a fresh environment or when nobody may assign roles any more.
// Allowed in production on purpose — it is the only way back in.
//
//   npm run roles:grant -- <email> <roleKey> [--tenant <uuid>]                (local, .env)
//   node dist/api/scripts/grant-role.js <email> <roleKey> [--tenant <uuid>]   (Railway image)
//
// --tenant defaults to Mandant 1. Runs as the app role inside that tenant
// (ADR-006), so it only finds users and roles of that tenant.
//
// Prints the user id only, never the email (ADR-013).
import { sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { createDb } from "../db/client.js";
import { runWithTenant } from "../db/tenant-context.js";
import { tenantArg } from "./tenant-arg.js";

const Url = z
  .string({ error: "DATABASE_URL is required" })
  .refine((v) => /^postgres(ql)?:\/\//.test(v), {
    error: "DATABASE_URL must be postgres:// or postgresql://",
  });
const url = Url.safeParse(process.env.DATABASE_URL);
const args = process.argv.slice(2);
const [email, roleKey] = args.filter(
  (a, i) => a !== "--tenant" && args[i - 1] !== "--tenant",
);
if (!url.success || !email || !roleKey) {
  process.stderr.write(
    `${url.success ? "" : `${url.error.issues[0]?.message}\n`}usage: grant-role <email> <roleKey> [--tenant <uuid>]\n`,
  );
  process.exit(1);
}

const { db } = createDb(url.data);
const result = await runWithTenant(tenantArg(args), () =>
  db.execute<{
    user_id: string | null;
    role_ok: boolean;
    granted: boolean;
  }>(sql`
  with
  u as (select id from users where email = ${email.trim().toLowerCase()}),
  r as (select id, name from roles where key = ${roleKey} and assignable),
  ins as (
    insert into user_roles (user_id, role_id)
    select u.id, r.id from u cross join r
    on conflict do nothing
    returning user_id, role_id
  ),
  bump as (
    update users set role_version = role_version + 1, updated_at = now()
    where id in (select user_id from ins)
    returning id
  ),
  audit as (
    insert into audit_events (id, entity_type, entity_id, action, actor_user_id, changes)
    select ${uuidv7()}::uuid, 'user_roles', ins.user_id, 'role_granted', null,
           jsonb_build_object('role', jsonb_build_object('from', null, 'to', r.name))
    from ins join r on r.id = ins.role_id
    returning id
  )
  select (select id from u) as user_id,
         exists (select 1 from r) as role_ok,
         exists (select 1 from audit) as granted
`),
);
const row = result.rows[0];
if (!row?.user_id) {
  process.stderr.write("no user with this email\n");
  process.exit(1);
}
if (!row.role_ok) {
  process.stderr.write(`unknown or not assignable role: ${roleKey}\n`);
  process.exit(1);
}
process.stdout.write(
  `user ${row.user_id}: ${row.granted ? `role ${roleKey} granted` : `already had role ${roleKey}`}\n`,
);
