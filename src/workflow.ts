import { randomUUID } from "node:crypto";
import { z } from "zod";
import { planNight, profileSchema } from "./planner.ts";
import type { Profile, Weather } from "./planner.ts";
import { sampleHours } from "./scenario.ts";
import { fetchWeather, nightFor, nightStart } from "./weather.ts";

export type Mode = "live" | "simulated";
export const feedbackSchema = z.object({
  done: z.array(z.string().max(80)).max(20),
  condition: z.enum(["dry", "wet-bedding", "draft", "unknown"]),
  penTemperature: z.number().min(-40).max(65).nullable(),
}).strict();
type Feedback = z.infer<typeof feedbackSchema>;
export type NightPlan = ReturnType<typeof planNight> & {
  id: string; night: string; source: "scheduled" | "manual"; createdAt: string;
  requestId: string; profileRevision: number;
  scheduled: boolean;
  approvals: Record<string, { decision: "approved" | "declined"; at: string; actor: "caretaker" }>;
  feedback?: Feedback & { at: string };
};
export type State = {
  version: number; profileRevision: number; profile?: Profile; plans: Record<string, NightPlan>;
};
export interface Store {
  read(mode: Mode): Promise<State | undefined>;
  write(mode: Mode, state: State, previousVersion: number): Promise<boolean>;
}
export class WorkflowError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

export function memoryStore(): Store {
  const records = new Map<Mode, State>();
  return {
    async read(mode) { return structuredClone(records.get(mode)); },
    async write(mode, state, previousVersion) {
      if ((records.get(mode)?.version ?? 0) !== previousVersion) return false;
      records.set(mode, structuredClone(state));
      return true;
    },
  };
}

export function workflow(store: Store, weatherProvider = fetchWeather) {
  async function read(mode: Mode): Promise<State> {
    return await store.read(mode) ?? { version: 0, profileRevision: 0, plans: {} };
  }

  async function update<T>(mode: Mode, change: (state: State) => Promise<{ value: T; changed: boolean }>) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await read(mode);
      const version = state.version;
      const result = await change(state);
      if (!result.changed || await store.write(mode, { ...state, version: version + 1 }, version)) return result.value;
    }
    throw new WorkflowError("The shelter was updated. Retry this request.");
  }

  return {
    read,
    async saveProfile(mode: Mode, profile: unknown) {
      const confirmed = profileSchema.parse(profile);
      return update(mode, async state => {
        state.profile = confirmed;
        state.profileRevision++;
        return { value: state.profileRevision, changed: true };
      });
    },
    async run(mode: Mode, now: Date, source: NightPlan["source"], requestId = randomUUID().toString()) {
      const night = nightFor(now);
      return update<NightPlan | null>(mode, async state => {
        if (!state.profile) return { value: null, changed: false };
        const existing = state.plans[night];
        const sameProfile = existing?.profileRevision === state.profileRevision;
        if (sameProfile && ((source === "scheduled" && existing.scheduled) || existing.requestId === requestId)) {
          return { value: existing, changed: false };
        }
        const retrievedAt = new Date();
        const weather: Weather = mode === "simulated"
          ? { kind: "simulated", fetchedAt: now.toISOString(), hours: sampleHours(nightStart(night)) }
          : await weatherProvider(night, retrievedAt, existing?.weather);
        const plan = {
          ...planNight(state.profile, weather), id: randomUUID(), night, source,
          requestId, createdAt: retrievedAt.toISOString(), profileRevision: state.profileRevision, approvals: {},
          scheduled: source === "scheduled" || (sameProfile && existing.scheduled),
        };
        state.plans[night] = plan;
        for (const old of Object.keys(state.plans).sort().slice(0, -3)) delete state.plans[old];
        return { value: plan, changed: true };
      });
    },
    async decide(mode: Mode, planId: string, actionId: string, decision: "approved" | "declined") {
      return update(mode, async state => {
        const plan = Object.values(state.plans).sort((a, b) => b.night.localeCompare(a.night))[0];
        if (!plan || plan.id !== planId || plan.profileRevision !== state.profileRevision
          || !plan.actions.some(action => action.id === actionId && action.approvalRequired)) {
          throw new WorkflowError("This action is no longer awaiting a decision.");
        }
        const previous = plan.approvals[actionId];
        if (previous && previous.decision !== decision) throw new WorkflowError("This decision was already recorded.");
        if (previous) return { value: plan, changed: false };
        plan.approvals[actionId] = { decision, at: new Date().toISOString(), actor: "caretaker" };
        return { value: plan, changed: true };
      });
    },
    async feedback(mode: Mode, planId: string, data: unknown) {
      const feedback = feedbackSchema.parse(data);
      return update(mode, async state => {
        const plan = Object.values(state.plans).find(value => value.id === planId);
        if (!plan) throw new WorkflowError("That plan is no longer available.", 404);
        if (feedback.done.some(id => !plan.actions.some(action => action.id === id && !action.approvalRequired))) {
          throw new WorkflowError("An observation refers to an unknown action.", 400);
        }
        plan.feedback = { ...feedback, at: new Date().toISOString() };
        return { value: plan, changed: true };
      });
    },
  };
}
