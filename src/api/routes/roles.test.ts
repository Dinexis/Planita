import { beforeEach, describe, expect, it } from "vitest";
import { MANDANT_1_ID } from "#shared/tenants.js";
import { hashPassword } from "../auth/password.js";
import { verifyAccessToken } from "../auth/tokens.js";
import { ROLE_IDS } from "../test-support/fake-roles.js";
import { makeTestApp, TEST_SECRET } from "../test-support/fakes.js";
import {
  ASSISTANT_ID,
  assistantAuth,
  bearer,
  client,
  MEMBER_ID,
  memberAuth,
  PLANNER_ID,
  plannerAuth,
} from "../test-support/http.js";

// story 4656b5b9 — Planerin vergibt Rollen selbst in der App
const PW = "a-long-enough-password";
const OTHER_PLANNER = "01a1b4ea-7b22-7679-af8a-a22acdbb9004";
const UNKNOWN = "01a1b4ea-7b22-7679-af8a-a22acdbb9999";

let ctx: ReturnType<typeof makeTestApp>;
let call: ReturnType<typeof client>;

async function addUser(id: string, email: string, roleKeys: string[]) {
  ctx.repository.users.set(id, {
    id,
    email,
    passwordHash: await hashPassword(PW),
    emailVerifiedAt: new Date(),
    tenantId: MANDANT_1_ID,
    tenantStatus: "active",
  });
  ctx.repository.userRoleKeys.set(id, new Set(roleKeys));
}

beforeEach(async () => {
  ctx = makeTestApp();
  call = client(ctx.app);
  await addUser(PLANNER_ID, "anke@example.org", ["planner"]);
  await addUser(MEMBER_ID, "ben@example.org", []);
  await addUser(ASSISTANT_ID, "ina@example.org", ["planning_assistant"]);
});

const put = (userId: string, roleIds: string[], version = 1, as?: object) =>
  call(
    "PUT",
    `/roles/users/${userId}`,
    { roleIds, version },
    as as Record<string, string> | undefined,
  );

describe("access (ADR-010: permission, not role)", () => {
  it.each([
    ["GET", "/roles/users"],
    ["GET", "/roles/history"],
    ["PUT", `/roles/users/${MEMBER_ID}`],
  ])("%s %s needs roles.manage", async (method, path) => {
    const body = method === "PUT" ? { roleIds: [], version: 1 } : undefined;
    expect((await call(method, path, body, await memberAuth())).status).toBe(
      403,
    );
    expect((await call(method, path, body, await assistantAuth())).status).toBe(
      403,
    );
    // a planner token without roles.manage is not enough either
    const plannerWithout = await bearer(PLANNER_ID, ["locations.manage"]);
    expect((await call(method, path, body, plannerWithout)).status).toBe(403);
  });

  it("without a token: 401", async () => {
    const res = await ctx.app.request("/roles/users");
    expect(res.status).toBe(401);
  });
});

describe("GET /roles/users", () => {
  it("lists assignable roles and users with email, roles and version only", async () => {
    const res = await call("GET", "/roles/users");
    expect(res.status).toBe(200);
    expect(res.body.roles).toEqual([
      {
        id: ROLE_IDS.planner,
        key: "planner",
        name: "Planerin",
        managesRoles: true,
      },
      {
        id: ROLE_IDS.planning_assistant,
        key: "planning_assistant",
        name: "Planungsassistenz",
        managesRoles: false,
      },
    ]);
    expect(res.body.users).toEqual([
      {
        id: PLANNER_ID,
        email: "anke@example.org",
        roleIds: [ROLE_IDS.planner],
        version: 1,
      },
      { id: MEMBER_ID, email: "ben@example.org", roleIds: [], version: 1 },
      {
        id: ASSISTANT_ID,
        email: "ina@example.org",
        roleIds: [ROLE_IDS.planning_assistant],
        version: 1,
      },
    ]);
  });
});

describe("PUT /roles/users/:userId", () => {
  it("grants and revokes, bumping the version and writing history", async () => {
    const granted = await put(MEMBER_ID, [ROLE_IDS.planning_assistant]);
    expect(granted.status).toBe(200);
    expect(granted.body).toEqual({
      id: MEMBER_ID,
      email: "ben@example.org",
      roleIds: [ROLE_IDS.planning_assistant],
      version: 2,
    });
    const revoked = await put(MEMBER_ID, [], 2);
    expect(revoked.body.roleIds).toEqual([]);
    expect(revoked.body.version).toBe(3);

    const history = (await call("GET", "/roles/history")).body.entries;
    expect(
      history.map((e: { action: string; entityId: string }) => [
        e.action,
        e.entityId,
      ]),
    ).toEqual([
      ["role_revoked", MEMBER_ID],
      ["role_granted", MEMBER_ID],
    ]);
    expect(history[1].changes).toEqual({
      role: { from: null, to: "Planungsassistenz" },
    });
    expect(history[0].changes).toEqual({
      role: { from: "Planungsassistenz", to: null },
    });
    expect(history[0].actorEmail).toBe("anke@example.org");
  });

  it("an unchanged set: 200, no version bump, no history entry", async () => {
    const res = await put(ASSISTANT_ID, [ROLE_IDS.planning_assistant]);
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(1);
    expect((await call("GET", "/roles/history")).body.entries).toEqual([]);
  });

  it("a stale version: 409 with the current state, nothing written", async () => {
    await put(MEMBER_ID, [ROLE_IDS.planner]);
    const res = await put(MEMBER_ID, [ROLE_IDS.planning_assistant], 1);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("version_conflict");
    expect(res.body.current).toMatchObject({
      roleIds: [ROLE_IDS.planner],
      version: 2,
    });
  });

  it("the only holder of roles.manage cannot lose it — not even by themself", async () => {
    const res = await put(PLANNER_ID, []);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("last_role_manager");
    expect(res.body.current.roleIds).toEqual([ROLE_IDS.planner]);
    expect(ctx.repository.userRoleKeys.get(PLANNER_ID)).toEqual(
      new Set(["planner"]),
    );
  });

  it("with a second holder it works, and then the second is protected", async () => {
    await addUser(OTHER_PLANNER, "olga@example.org", ["planner"]);
    expect((await put(PLANNER_ID, [])).status).toBe(200);
    const last = await put(
      OTHER_PLANNER,
      [],
      1,
      await bearer(OTHER_PLANNER, ["roles.manage"]),
    );
    expect(last.status).toBe(409);
    expect(last.body.error).toBe("last_role_manager");
  });

  it("other changes to the only holder still work", async () => {
    const res = await put(PLANNER_ID, [
      ROLE_IDS.planner,
      ROLE_IDS.planning_assistant,
    ]);
    expect(res.status).toBe(200);
  });

  it("an unknown or fixed role: 400", async () => {
    for (const roleIds of [[ROLE_IDS.member], [UNKNOWN]]) {
      const res = await put(MEMBER_ID, roleIds);
      expect(res.status).toBe(400);
      expect(res.body.issues[0].field).toBe("roleIds");
    }
    expect(
      (await put(MEMBER_ID, [ROLE_IDS.planner, ROLE_IDS.planner])).status,
    ).toBe(400);
    expect((await put(MEMBER_ID, ["nope"])).status).toBe(400);
  });

  it("an unknown user or a bad id: 404", async () => {
    expect((await put(UNKNOWN, [])).status).toBe(404);
    expect((await put("nope", [])).status).toBe(404);
  });
});

describe("login and refresh (AC5, AC6)", () => {
  async function login(email: string) {
    const res = await ctx.app.request("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PW }),
    });
    const { accessToken } = (await res.json()) as { accessToken: string };
    const rt = (res.headers.get("set-cookie") ?? "").match(/rt=([^;]*)/)?.[1];
    return {
      permissions: (await verifyAccessToken(accessToken, TEST_SECRET))
        ?.permissions,
      rt,
    };
  }
  async function refresh(rt: string | undefined) {
    const res = await ctx.app.request("/auth/refresh", {
      method: "POST",
      headers: { Cookie: `rt=${rt}` },
    });
    const { accessToken } = (await res.json()) as { accessToken: string };
    return (await verifyAccessToken(accessToken, TEST_SECRET))?.permissions;
  }

  it("login no longer changes roles", async () => {
    expect((await login("anke@example.org")).permissions).toContain(
      "roles.manage",
    );
    expect((await login("ben@example.org")).permissions).toEqual([]);
    expect(ctx.repository.userRoleKeys.get(PLANNER_ID)).toEqual(
      new Set(["planner"]),
    );
  });

  it("the next refresh carries a role change, without logging out", async () => {
    const ben = await login("ben@example.org");
    await put(MEMBER_ID, [ROLE_IDS.planning_assistant], 1, await plannerAuth());
    expect(await refresh(ben.rt)).toEqual([
      "availability.manage",
      "schedule.read",
    ]);
  });
});
