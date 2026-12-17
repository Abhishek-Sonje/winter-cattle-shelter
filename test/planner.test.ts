import { strict as assert } from "node:assert";
import { test } from "node:test";
import { planNight, profileSchema } from "../src/planner.ts";
import { sampleProfile, sampleHours } from "../src/scenario.ts";

test("the same simulated weather yields different actions after a shelter change", () => {
  const weather = { kind: "simulated" as const, fetchedAt: "2026-12-17T10:30:00Z",
    hours: sampleHours("2026-12-17T12:30:00Z") };
  const before = planNight(sampleProfile, weather);
  const profile = structuredClone(sampleProfile);
  Object.assign(profile.groups[0], { wetBedding: "no", draft: "no" });
  const after = planNight(profile, weather);
  assert.equal(before.actions[0].code, "dry-pen");
  assert.equal(before.actions[0].groupId, "calves");
  assert.equal(before.summary.reservedDrySlots, 2);
  assert.equal(after.actions[0].code, "routine-check");
  assert.deepEqual(before.summary.coldest, after.summary.coldest);
  assert.deepEqual(before, planNight(sampleProfile, weather));
});

test("unknown capacity never creates a move, and observed exposure survives a forecast outage", () => {
  const result = planNight({ ...sampleProfile, dryPenSlots: null }, { kind: "unavailable" });
  assert.equal(result.actions[0].code, "check-exposure");
  assert.ok(result.actions.some(action => action.code === "supply-draft" && action.approvalRequired));
  assert.equal(result.summary.coldest, null);
});

test("the available dry pen can only be assigned once", () => {
  const profile = structuredClone(sampleProfile);
  profile.groups.push({ ...profile.groups[0], id: "other-calves" });
  assert.equal(planNight(profile, { kind: "unavailable" }).actions.filter(a => a.code === "dry-pen").length, 1);
  assert.equal(profileSchema.safeParse({ ...profile, groups: [profile.groups[0], profile.groups[0]] }).success, false);
});
