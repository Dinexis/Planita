import { beforeEach, describe, expect, it } from "vitest";
import { SEEDED_KIND_IDS } from "#shared/locations.js";
import { makeTestApp } from "../test-support/fakes.js";
import { client } from "../test-support/http.js";

// story 4a6e2b45 — Qualifikationsbedarf in the staffing demand
let ctx: ReturnType<typeof makeTestApp>;
let call: ReturnType<typeof client>;
let g21: string;
let kb: string;
let anna: string;

beforeEach(async () => {
  ctx = makeTestApp({ today: () => "2026-12-01" });
  call = client(ctx.app);
  g21 = (
    await call("POST", "/locations", {
      name: "Gebäude 21",
      kindId: SEEDED_KIND_IDS.customerArea,
      openingHours: [{ weekday: "mon", start: "07:30", end: "19:00" }],
    })
  ).body.id;
  kb = (await call("POST", "/qualifications", { name: "Kundenbereich" })).body
    .id;
  const ct = (
    await call("POST", "/contract-types", { name: "30", weeklyMinutes: 1800 })
  ).body.id;
  anna = (
    await call("POST", "/employees", {
      firstName: "Anna",
      lastName: "Müller",
      contractTypeId: ct,
      qualificationIds: [kb],
    })
  ).body.id;
});

const put = (windows: object[], version = 0) =>
  call("PUT", `/locations/${g21}/staffing`, { version, windows });
const win = (o: object = {}) => ({
  weekday: "mon",
  start: "08:00",
  end: "16:00",
  people: 2,
  ...o,
});

describe("PUT /locations/:id/staffing with qualifications", () => {
  it("saves the demand and records the change in the location history", async () => {
    const r = await put([
      win({ qualifications: [{ qualificationId: kb, min: 2 }] }),
    ]);
    expect(r.status).toBe(200);
    expect(r.body.windows[0].qualifications).toEqual([
      { qualificationId: kb, min: 2 },
    ]);
    const h = await call("GET", `/locations/${g21}/history`);
    expect(h.body.entries[0]).toMatchObject({
      action: "updated",
      changes: {
        staffing: { from: [], to: [expect.objectContaining({ people: 2 })] },
      },
    });
  });

  it("refuses unknown qualifications and min > people", async () => {
    const unknown = await put([
      win({
        qualifications: [
          { qualificationId: "01a1bb3f-0000-7000-8000-0000000000ff", min: 1 },
        ],
      }),
    ]);
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toBe("invalid_reference");
    const tooMany = await put([
      win({ qualifications: [{ qualificationId: kb, min: 3 }] }),
    ]);
    expect(tooMany.status).toBe(400);
  });

  it("the week payload carries employee qualifications and names", async () => {
    await put([win({ qualifications: [{ qualificationId: kb, min: 2 }] })]);
    const w = await call("GET", "/schedule/week?start=2026-12-21");
    expect(w.body.locations[0].staffingWindows[0].qualifications).toEqual([
      { qualificationId: kb, min: 2 },
    ]);
    expect(
      w.body.employees.find((e: { id: string }) => e.id === anna)
        .qualificationIds,
    ).toEqual([kb]);
    expect(w.body.qualifications).toEqual([
      { id: kb, name: "Kundenbereich", active: true },
    ]);
  });
});
