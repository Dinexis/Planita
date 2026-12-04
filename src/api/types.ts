import type { Logger } from "pino";

export type AuthContext = {
  userId: string;
  /** From the token's `tid`; DB access of the request runs in it (ADR-006). */
  tenantId: string;
  permissions: readonly string[];
};

/** Hono environment shared by all routes. */
export type AppEnv = {
  Variables: { requestId: string; log: Logger; auth: AuthContext };
};
