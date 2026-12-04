import { z } from "zod";
import { MANDANT_1_ID } from "#shared/tenants.js";

/** `--tenant <uuid>` of a maintenance script; Mandant 1 if absent (ADR-006). */
export function tenantArg(args: readonly string[]): string {
  const i = args.indexOf("--tenant");
  if (i === -1) return MANDANT_1_ID;
  const parsed = z.uuid().safeParse(args[i + 1]);
  if (!parsed.success) {
    process.stderr.write("--tenant needs a tenant id (uuid)\n");
    process.exit(1);
  }
  return parsed.data;
}
