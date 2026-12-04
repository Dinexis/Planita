import type { Logger } from "pino";
import type { Env } from "../env.js";
import { ConsoleMailer, type Mailer } from "./mailer.js";
import { ProviderMailer } from "./provider-mailer.js";

type MailEnv = Pick<
  Env,
  "MAIL_PROVIDER" | "MAIL_API_KEY" | "MAIL_FROM" | "MAIL_FROM_NAME"
>;

/** Names of the mail variables still missing — names only, never values. */
export function missingMailVariables(env: MailEnv): string[] {
  const missing: string[] = [];
  if (!env.MAIL_PROVIDER) missing.push("MAIL_PROVIDER");
  if (!env.MAIL_API_KEY) missing.push("MAIL_API_KEY");
  if (!env.MAIL_FROM) missing.push("MAIL_FROM");
  return missing;
}

/** ProviderMailer only with a complete configuration, otherwise ConsoleMailer (ADR-005). */
export function createMailer(
  env: MailEnv,
  logger: Logger,
): { mailer: Mailer; missing: string[] } {
  const missing = missingMailVariables(env);
  if (
    missing.length > 0 ||
    !env.MAIL_PROVIDER ||
    !env.MAIL_API_KEY ||
    !env.MAIL_FROM
  ) {
    return { mailer: new ConsoleMailer(logger), missing };
  }
  return {
    mailer: new ProviderMailer(
      {
        provider: env.MAIL_PROVIDER,
        apiKey: env.MAIL_API_KEY,
        from: env.MAIL_FROM,
        fromName: env.MAIL_FROM_NAME,
      },
      logger,
    ),
    missing: [],
  };
}
