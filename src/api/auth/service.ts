import type { Logger } from "pino";
import { v7 as uuidv7 } from "uuid";
import { MANDANT_1_ID } from "#shared/tenants.js";
import { runWithTenant } from "../db/tenant-context.js";
import type { Mailer } from "../mail/mailer.js";
import { verificationMail } from "../mail/templates.js";
import { getDummyHash, hashPassword, verifyPassword } from "./password.js";
import type { RateLimiter } from "./rate-limit.js";
import type { AuthRepository } from "./repository.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  hashToken,
  newOpaqueToken,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  VERIFICATION_TOKEN_TTL_SECONDS,
} from "./tokens.js";

export const LIMITS = {
  signup: { limit: 5, windowSec: 60 * 60 },
  login: { limit: 10, windowSec: 15 * 60 },
  resendPerIp: { limit: 5, windowSec: 60 * 60 },
  resendPerEmail: { limit: 3, windowSec: 60 * 60 },
} as const;

export type AuthConfig = {
  jwtSecret: string;
  webAppUrl: string;
};

export type Session = {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
};

export type LoginResult =
  | { kind: "ok"; session: Session }
  | { kind: "invalid_credentials" }
  | { kind: "email_not_verified" }
  | { kind: "tenant_suspended" };

export type RefreshResult =
  | { kind: "ok"; session: Session }
  | { kind: "unauthorized" }
  | { kind: "tenant_suspended" };

/**
 * Where self-signups land until signup is replaced by invitations (story
 * db4f100b) — decision of 2026-12-04 in story 8fea1e0b.
 */
export const SIGNUP_TENANT_ID = MANDANT_1_ID;

export class RateLimitedError extends Error {
  constructor(readonly retryAfterSec: number) {
    super("rate limited");
  }
}

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly limiter: RateLimiter,
    private readonly mailer: Mailer,
    private readonly config: AuthConfig,
    private readonly log: Logger,
  ) {}

  private async limit(key: string, rule: { limit: number; windowSec: number }) {
    const result = await this.limiter.hit(key, rule.limit, rule.windowSec);
    if (!result.allowed) throw new RateLimitedError(result.retryAfterSec);
  }

  async signup(email: string, password: string, ip: string): Promise<void> {
    await this.limit(`signup:${ip}`, LIMITS.signup);

    const existing = await this.repo.findUserByEmail(email);
    if (existing) {
      // Same response as a new sign-up — no account enumeration (ADR-005).
      this.log.info(
        { userId: existing.id },
        "signup for existing account ignored",
      );
      return;
    }

    const userId = uuidv7();
    const token = newOpaqueToken();
    await this.repo.createUserWithVerification({
      tenantId: SIGNUP_TENANT_ID,
      userId,
      email,
      passwordHash: await hashPassword(password),
      verification: {
        id: uuidv7(),
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_SECONDS * 1000),
      },
    });

    await this.sendVerification(email, token);
    this.log.info({ userId }, "user signed up");
  }

  /**
   * New verification link (story 84826ba9). Unknown or already verified
   * addresses are a silent no-op — the caller always sees the same answer.
   */
  async resendVerification(email: string, ip: string): Promise<void> {
    await this.limit(`resend:ip:${ip}`, LIMITS.resendPerIp);
    await this.limit(`resend:email:${email}`, LIMITS.resendPerEmail);

    const user = await this.repo.findUserByEmail(email);
    if (!user || user.emailVerifiedAt) return;

    const token = newOpaqueToken();
    const replaced = await runWithTenant(user.tenantId, () =>
      this.repo.replaceVerificationToken(user.id, {
        id: uuidv7(),
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_SECONDS * 1000),
      }),
    );
    if (!replaced) return; // verified in the meantime
    await this.sendVerification(email, token);
    this.log.info({ userId: user.id }, "verification link resent");
  }

  private async sendVerification(email: string, token: string) {
    const link = `${this.config.webAppUrl}/verify-email?token=${encodeURIComponent(token)}`;
    const mail = verificationMail(link, VERIFICATION_TOKEN_TTL_SECONDS / 3600);
    await this.mailer.send({ to: email, ...mail, link });
  }

  async verifyEmail(token: string): Promise<boolean> {
    const result = await this.repo.consumeVerificationToken(hashToken(token));
    if (result) this.log.info({ userId: result.userId }, "email verified");
    return result !== null;
  }

  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<LoginResult> {
    await this.limit(`login:${ip}:${email}`, LIMITS.login);

    const user = await this.repo.findUserByEmail(email);
    const passwordOk = await verifyPassword(
      user?.passwordHash ?? (await getDummyHash()),
      password,
    );
    if (!user || !passwordOk) return { kind: "invalid_credentials" };
    if (!user.emailVerifiedAt) return { kind: "email_not_verified" };
    if (user.tenantStatus !== "active") return { kind: "tenant_suspended" };

    const refreshToken = newOpaqueToken();
    await this.repo.insertRefreshToken({
      id: uuidv7(),
      userId: user.id,
      familyId: uuidv7(),
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    });
    this.log.info({ userId: user.id }, "user logged in");
    return {
      kind: "ok",
      session: await this.session(user.id, user.tenantId, refreshToken),
    };
  }

  async refresh(refreshToken: string | undefined): Promise<RefreshResult> {
    if (!refreshToken) return { kind: "unauthorized" };
    const current = await this.repo.findRefreshToken(hashToken(refreshToken));
    if (!current) return { kind: "unauthorized" };

    if (current.revokedAt) {
      if (current.replacedBy) await this.reuseDetected(current.userId);
      return { kind: "unauthorized" };
    }
    if (current.expiresAt.getTime() <= Date.now())
      return { kind: "unauthorized" };
    // Re-checked on every refresh: a suspended tenant gets no new access
    // token, so its users are out within ACCESS_TOKEN_TTL_SECONDS (ADR-006).
    const user = await this.repo.findUserById(current.userId);
    if (!user) return { kind: "unauthorized" };
    if (user.tenantStatus !== "active") return { kind: "tenant_suspended" };

    const next = newOpaqueToken();
    const rotated = await this.repo.rotateRefreshToken(current.id, {
      id: uuidv7(),
      tokenHash: hashToken(next),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    });
    if (!rotated) {
      // Lost a race against a parallel refresh with the same token → treat as reuse.
      await this.reuseDetected(current.userId);
      return { kind: "unauthorized" };
    }
    return {
      kind: "ok",
      session: await this.session(current.userId, user.tenantId, next),
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken)
      await this.repo.revokeRefreshToken(hashToken(refreshToken));
  }

  async me(userId: string) {
    return this.repo.findUserById(userId);
  }

  private async reuseDetected(userId: string) {
    await this.repo.revokeAllForUser(userId);
    this.log.warn(
      { userId },
      "refresh token reuse detected — all sessions revoked",
    );
  }

  private async session(
    userId: string,
    tenantId: string,
    refreshToken: string,
  ): Promise<Session> {
    // Roles are assigned on the roles screen (4656b5b9); permissions are
    // re-read on every login and refresh, so a change applies within 15 min.
    const permissions = await runWithTenant(tenantId, () =>
      this.repo.getPermissions(userId),
    );
    return {
      accessToken: await signAccessToken(
        { sub: userId, tid: tenantId, permissions },
        this.config.jwtSecret,
      ),
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
    };
  }
}
