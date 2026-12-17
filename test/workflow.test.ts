import { strict as assert } from "node:assert";
import { test } from "node:test";
import { sampleProfile, sampleHours } from "../src/scenario.ts";
import { fetchWeather, nightFor, normalizeForecast } from "../src/weather.ts";
import { memoryStore, workflow } from "../src/workflow.ts";
import { createApi } from "../src/api.ts";

const evening = new Date("2026-12-17T10:30:00Z");

test("night starts in IST and a duplicate or partial overnight forecast is rejected", () => {
  const hours = sampleHours("2026-12-17T12:30:00Z");
  const hourly = {
    time: hours.map(hour => Date.parse(hour.time) / 1000), temperature_2m: hours.map(hour => hour.temperature),
    wind_speed_10m: hours.map(hour => hour.wind), precipitation: hours.map(hour => hour.precipitation),
  };
  const raw = { hourly, hourly_units: { temperature_2m: "°C", wind_speed_10m: "km/h", precipitation: "mm" } };
  assert.equal(nightFor(new Date("2026-12-18T00:00:00+05:30")), "2026-12-17");
  assert.deepEqual(normalizeForecast(raw, "2026-12-17"), hours);
  hourly.time[1] = hourly.time[0];
  assert.throws(() => normalizeForecast(raw, "2026-12-17"));
});

test("concurrent schedules persist a single plan and separate demo state", async () => {
  const service = workflow(memoryStore(), async () => ({ kind: "unavailable" }));
  await service.saveProfile("live", sampleProfile);
  const plans = await Promise.all([
    service.run("live", evening, "scheduled", "a"), service.run("live", evening, "scheduled", "a"),
  ]);
  assert.equal(plans[0]?.id, plans[1]?.id);
  assert.equal(plans[0]?.weather.kind, "unavailable");
  assert.deepEqual((await service.read("simulated")).plans, {});
});

test("a forecast outage reuses only a recent matching live snapshot", async context => {
  context.mock.method(globalThis, "fetch", async () => { throw new Error("Weather outage"); });
  const previous = {
    kind: "live" as const, fetchedAt: "2026-12-17T09:00:00Z", hours: sampleHours("2026-12-17T12:30:00Z"),
  };
  assert.equal((await fetchWeather("2026-12-17", evening, previous)).kind, "cached");
  assert.equal((await fetchWeather("2026-12-17", new Date("2026-12-17T13:00:00Z"), previous)).kind, "unavailable");
  assert.equal((await fetchWeather("2026-12-18", evening, previous)).kind, "unavailable");
  assert.equal((await fetchWeather("2026-12-17", evening, { ...previous, kind: "simulated" })).kind, "unavailable");
});

test("the nightly schedule runs after a same-day manual preview", async () => {
  const service = workflow(memoryStore(), async () => ({ kind: "unavailable" }));
  await service.saveProfile("live", sampleProfile);
  const manual = await service.run("live", evening, "manual");
  const scheduled = await service.run("live", evening, "scheduled", "scheduler-test");
  assert.notEqual(manual?.id, scheduled?.id);
  assert.equal(scheduled?.source, "scheduled");
  assert.equal((await service.run("live", evening, "scheduled", "retry"))?.id, scheduled?.id);
});

test("a confirmed profile revision invalidates old approvals and feedback leaves the assessment unchanged", async () => {
  const service = workflow(memoryStore());
  const profile = { ...sampleProfile, dryPenSlots: 0 };
  await service.saveProfile("simulated", profile);
  const plan = (await service.run("simulated", evening, "manual"))!;
  const id = plan.actions.find(action => action.approvalRequired)!.id;
  await service.decide("simulated", plan.id, id, "declined");
  await assert.rejects(service.decide("simulated", plan.id, id, "approved"), /recorded/);
  const observed = await service.feedback("simulated", plan.id, { done: [], condition: "draft", penTemperature: null });
  assert.deepEqual(observed.actions, plan.actions);
  assert.equal(observed.ruleVersion, plan.ruleVersion);
  await service.saveProfile("simulated", profile);
  await assert.rejects(service.decide("simulated", plan.id, id, "approved"), /awaiting/);
});

test("replay is authenticated and only available in simulation mode", async () => {
  const api = createApi(memoryStore(), "demo");
  const request = (query: string, auth: string) => new Request(`http://local/api/replay${query}`, {
    method: "POST", headers: { authorization: auth }, body: JSON.stringify({ shelterImproved: false }),
  });
  assert.equal((await api(request("?mode=simulated", "Bearer wrong"))).status, 401);
  assert.equal((await api(request("", "Bearer demo"))).status, 400);
  const response = await api(request("?mode=simulated", "Bearer demo"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).weather.kind, "simulated");
});
