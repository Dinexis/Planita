import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { assistantAuth, client } from "../test-support/http.js";

// story 49452a82 — Planungsassistenz: availability.manage + schedule.read
const TODAY = "2026-11-10";
const MON = "2026-11-16";
const ID = "01a1b4ea-7b22-7679-af8a-a22acdbb9999";

let ctx: ReturnType<typeof makeTestApp>;
let call: ReturnType<typeof client>;
let as: Record<string, string>;
let loc: string;
let anna: string;

beforeEach(async () => {
  ctx = makeTestApp({ today: () => TODAY });
  call = client(ctx.app);
  as = await assistantAuth();
  const hours = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
    weekday,
    start: "07:30",
    end: "19:00",
  }));
  loc = (
    await call("POST", "/locations", {
      name: "Gebäude 21",
      kindId: SEEDED_KIND_IDS.customerArea,
      openingHours: hours,
    })
  ).body.id;
  const ct = (
    await call("POST", "/contract-types", { name: "30", weeklyMinutes: 1800 })
  ).body.id;
  anna = (
    await call("POST", "/employees", {
      firstName: "Anna",
      lastName: "Müller",
      mobile: "0151 23456789",
      contractTypeId: ct,
    })
  ).body.id;
});

describe("Planungsassistenz may read", () => {
  it.each([
    () => `/schedule/week?start=${MON}`,
    () => `/schedule/history?locationId=${loc}&start=${MON}`,
    () => `/schedule/overrides?locationId=${loc}`,
    () => `/locations/${loc}/staffing`,
    () => "/locations",
    () => `/locations/${loc}`,
    () => "/employees",
    () => `/employees/${anna}`,
    () => `/employees/${anna}/availability`,
    () => `/availability/week?start=${MON}`,
  ])("GET %#", async (path) => {
    expect((await call("GET", path(), undefined, as)).status).toBe(200);
  });
});

describe("Planungsassistenz maintains availability", () => {
  it("creates, changes and deletes absences and rules", async () => {
    const created = await call(
      "POST",
      `/employees/${anna}/absences`,
      { kind: "vacation", startDate: MON, endDate: MON },
      as,
    );
    expect(created.status).toBe(201);
    const changed = await call(
      "PUT",
      `/absences/${created.body.id}`,
      {
        kind: "absent",
        startDate: MON,
        endDate: MON,
        version: created.body.version,
      },
      as,
    );
    expect(changed.status).toBe(200);
    expect(
      (
        await call(
          "DELETE",
          `/absences/${created.body.id}?version=${changed.body.version}`,
          undefined,
          as,
        )
      ).status,
    ).toBe(204);

    const rule = await call(
      "POST",
      `/employees/${anna}/availability-rules`,
      { weekdays: ["mon"], startTime: "16:00", endTime: "19:00" },
      as,
    );
    expect(rule.status).toBe(201);
    expect(
      (
        await call(
          "DELETE",
          `/availability-rules/${rule.body.id}?version=${rule.body.version}`,
          undefined,
          as,
        )
      ).status,
    ).toBe(204);
  });
});

describe("Planungsassistenz may not", () => {
  // Every write outside availability, plus the edit-only schedule reads.
  const forbidden: [string, () => string][] = [
    ["GET", () => `/schedule/alone-impact?assignmentId=${ID}`],
    ["GET", () => "/schedule/publications"],
    ["GET", () => "/schedule/copies"],
    ["GET", () => `/schedule/print?from=${MON}&weeks=1`],
    ["POST", () => "/schedule/assignments"],
    ["DELETE", () => `/schedule/assignments/${ID}`],
    ["POST", () => "/schedule/closures"],
    ["POST", () => "/schedule/closures/reopen"],
    ["POST", () => "/schedule/publications"],
    ["DELETE", () => `/schedule/publications/${MON}`],
    ["POST", () => "/schedule/overrides"],
    ["PUT", () => `/schedule/overrides/${ID}`],
    ["DELETE", () => `/schedule/overrides/${ID}`],
    ["POST", () => "/schedule/copies"],
    ["POST", () => `/schedule/copies/${ID}/undo`],
    ["PUT", () => `/locations/${loc}/staffing`],
    ["POST", () => "/locations"],
    ["PUT", () => `/locations/${loc}`],
    ["POST", () => `/locations/${loc}/deactivate`],
    ["POST", () => `/locations/${loc}/reactivate`],
    ["GET", () => `/locations/${loc}/history`],
    ["POST", () => "/employees"],
    ["PUT", () => `/employees/${anna}`],
    ["POST", () => `/employees/${anna}/deactivate`],
    ["POST", () => `/employees/${anna}/reactivate`],
    ["POST", () => "/contract-types"],
    ["PUT", () => `/contract-types/${ID}`],
    ["POST", () => `/contract-types/${ID}/deactivate`],
    ["POST", () => "/qualifications"],
    ["PUT", () => `/qualifications/${ID}`],
    ["POST", () => `/qualifications/${ID}/deactivate`],
    ["POST", () => "/system-accesses"],
    ["PUT", () => `/system-accesses/${ID}`],
    ["POST", () => `/system-accesses/${ID}/reactivate`],
    ["POST", () => "/location-kinds"],
    ["PUT", () => `/location-kinds/${ID}`],
    ["POST", () => `/location-kinds/${ID}/deactivate`],
    ["GET", () => "/location-kinds/history"],
    ["GET", () => "/roles/users"],
    ["GET", () => "/roles/history"],
    ["PUT", () => `/roles/users/${ID}`],
  ];
  it.each(forbidden)("%s %#", async (method, path) => {
    expect(
      (await call(method, path(), method === "GET" ? undefined : {}, as))
        .status,
    ).toBe(403);
  });

  it("an unknown schedule route is denied, not opened by schedule.read", async () => {
    expect((await call("POST", "/schedule/week", {}, as)).status).toBe(403);
  });
});
