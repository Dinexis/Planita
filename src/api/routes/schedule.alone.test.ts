import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { bearer, client, PLANNER_ID } from "../test-support/http.js";

// story 040cdd74 — "nur in Doppelbesetzung"
const TODAY = "2026-11-10"; // Tuesday
const MON = "2026-11-16";
const TUE = "2026-11-17";

let ctx: ReturnType<typeof makeTestApp>;
let call: ReturnType<typeof client>;
let g21: string;
let anna: string;
let ben: string;

beforeEach(async () => {
  ctx = makeTestApp({ today: () => TODAY });
  call = client(ctx.app);
  const hours = ["mon", "tue", "wed", "thu", "fri"].map((weekday) => ({
    weekday,
    start: "07:30",
    end: "19:00",
  }));
  g21 = (
    await call("POST", "/locations", {
      name: "Gebäude 21",
      kindId: SEEDED_KIND_IDS.customerArea,
      openingHours: hours,
    })
  ).body.id;
  await call("PUT", `/locations/${g21}/staffing`, {
    version: 0,
    windows: ["mon", "tue"].map((weekday) => ({
      weekday,
      start: "07:30",
      end: "19:00",
      people: 2,
    })),
  });
  const ct = (
    await call("POST", "/contract-types", { name: "30", weeklyMinutes: 1800 })
  ).body.id;
  const mk = async (firstName: string, lastName: string, extra: object = {}) =>
    (
      await call("POST", "/employees", {
        firstName,
        lastName,
        contractTypeId: ct,
        ...extra,
      })
    ).body.id;
  anna = await mk("Anna", "Müller", { requiresPartner: true });
  ben = await mk("Ben", "Alt");
});

const assign = (o: object = {}) =>
  call("POST", "/schedule/assignments", {
    locationId: g21,
    employeeId: anna,
    date: MON,
    start: "08:00",
    end: "12:00",
    shiftStart: "07:30",
    shiftEnd: "19:00",
    ...o,
  });

describe("assigning someone who would be alone", () => {
  it("asks first, then assigns with the confirmation in the history", async () => {
    const ask = await assign();
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({
      error: "alone_unconfirmed",
      reasons: [{ code: "alone" }],
    });
    expect(ctx.schedule.rows.size).toBe(0);
    const done = await assign({ aloneConfirmed: true });
    expect(done.status).toBe(201);
    expect(done.body).not.toHaveProperty("aloneConfirmed");
    const h = await call(
      "GET",
      `/schedule/history?locationId=${g21}&start=${MON}`,
    );
    expect(h.body.entries[0]).toMatchObject({
      action: "assigned",
      changes: { entry: { to: { aloneConfirmed: true } } },
    });
  });

  it("needs no confirmation with a colleague, and does not record one", async () => {
    expect(
      (await assign({ employeeId: ben, start: "11:00", end: "15:00" })).status,
    ).toBe(201);
    expect((await assign({ aloneConfirmed: true })).status).toBe(201);
    const h = await call(
      "GET",
      `/schedule/history?locationId=${g21}&start=${MON}`,
    );
    expect(h.body.entries[0].changes.entry.to).not.toHaveProperty(
      "aloneConfirmed",
    );
  });

  it("the week payload carries the rule", async () => {
    const w = await call("GET", `/schedule/week?start=${MON}`);
    const flags = Object.fromEntries(
      w.body.employees.map((e: { id: string; requiresPartner: boolean }) => [
        e.id,
        e.requiresPartner,
      ]),
    );
    expect(flags).toEqual({ [anna]: true, [ben]: false });
  });
});

describe("the rule in the profile", () => {
  it("only with schedule.manage; changes are in the history", async () => {
    const cur = (await call("GET", `/employees/${anna}`)).body;
    const { id, active, updatedAt, ...body } = cur;
    const noPlan = await bearer(PLANNER_ID, ["employees.manage"]);
    expect(
      (
        await call(
          "PUT",
          `/employees/${anna}`,
          { ...body, requiresPartner: false },
          noPlan,
        )
      ).status,
    ).toBe(403);
    // unchanged rule: other edits still work without schedule.manage
    const other = await call(
      "PUT",
      `/employees/${anna}`,
      { ...body, note: "x" },
      noPlan,
    );
    expect(other.status).toBe(200);
    expect(
      (
        await call(
          "POST",
          "/employees",
          {
            firstName: "Cara",
            lastName: "Celik",
            contractTypeId: body.contractTypeId,
            requiresPartner: true,
          },
          noPlan,
        )
      ).status,
    ).toBe(403);
    const off = await call("PUT", `/employees/${anna}`, {
      ...body,
      note: "x",
      version: other.body.version,
      requiresPartner: false,
    });
    expect(off.status).toBe(200);
    expect(off.body.requiresPartner).toBe(false);
    const h = await call("GET", `/employees/${anna}/history`);
    expect(h.body.entries[0].changes.requiresPartner).toEqual({
      from: true,
      to: false,
    });
  });
});

describe("warnings before someone is left alone", () => {
  it("alone-impact lists her for an absence of the only colleague", async () => {
    await assign({ employeeId: ben });
    await assign({ start: "09:00", end: "11:00" });
    const r = await call(
      "GET",
      `/schedule/alone-impact?employeeId=${ben}&from=${MON}&to=${MON}`,
    );
    expect(r.status).toBe(200);
    expect(r.body.entries).toEqual([
      expect.objectContaining({
        employeeId: anna,
        employeeName: "Anna Müller",
        locationName: "Gebäude 21",
        date: MON,
        start: "09:00",
        end: "11:00",
      }),
    ]);
    // a timed absence outside her time leaves her covered
    const later = await call(
      "GET",
      `/schedule/alone-impact?employeeId=${ben}&from=${MON}&to=${MON}&startTime=14:00&endTime=16:00`,
    );
    expect(later.body.entries).toEqual([]);
    // to=last: up to his last assignment
    const last = await call(
      "GET",
      `/schedule/alone-impact?employeeId=${ben}&from=${TODAY}&to=last`,
    );
    expect(last.body.entries).toHaveLength(1);
  });

  it("rejects bad input and ranges over a year", async () => {
    expect(
      (
        await call(
          "GET",
          `/schedule/alone-impact?employeeId=${ben}&from=${MON}&to=2027-12-31`,
        )
      ).status,
    ).toBe(400);
    expect(
      (await call("GET", `/schedule/alone-impact?employeeId=${ben}&to=x`))
        .status,
    ).toBe(400);
    const noPlan = await bearer(PLANNER_ID, ["availability.manage"]);
    expect(
      (
        await call(
          "GET",
          `/schedule/alone-impact?employeeId=${ben}&to=${MON}`,
          undefined,
          noPlan,
        )
      ).status,
    ).toBe(403);
  });

  it("a shift change that removes the colleague names her", async () => {
    await assign({ employeeId: ben, start: "13:00", end: "19:00", date: TUE });
    await assign({ start: "14:00", end: "16:00", date: TUE });
    const ask = await call("POST", "/schedule/overrides", {
      kind: "changed",
      locationId: g21,
      date: TUE,
      baseStart: "07:30",
      baseEnd: "19:00",
      start: "07:30",
      end: "18:00",
      people: 2,
    });
    expect(ask.status).toBe(409);
    expect(ask.body.names).toEqual(["Ben Alt"]);
    expect(ask.body.aloneNames).toEqual([
      "Anna Müller wäre dann allein: Gebäude 21 Di 17.11. 14:00–16:00",
    ]);
  });
});
