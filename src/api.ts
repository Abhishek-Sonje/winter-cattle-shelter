import { timingSafeEqual } from "node:crypto";
import { ZodError, z } from "zod";
import { sampleProfile } from "./scenario.ts";
import { WorkflowError, workflow } from "./workflow.ts";
import type { Mode, Store } from "./workflow.ts";

export interface Voice {
  start(input: unknown): Promise<unknown>;
  status(job: string): Promise<unknown>;
  speak(plan: Awaited<ReturnType<ReturnType<typeof workflow>["run"]>>, locale: unknown): Promise<unknown>;
}

export function createApi(store: Store, token: string, voice?: Voice) {
  if (!token) throw new Error("A demo access token is required.");
  const service = workflow(store);
  const respond = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "cache-control": "no-store" },
  });
  return async (request: Request) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/health") return respond({ ok: true });
    const supplied = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return respond({ error: "Demo access token required." }, 401);
    }
    const mode: Mode = url.searchParams.get("mode") === "simulated" ? "simulated" : "live";
    try {
      switch (`${request.method} ${url.pathname}`) {
        case "GET /api/state":
          return respond(await service.read(mode));
        case "POST /api/profile":
          return respond({ revision: await service.saveProfile(mode, await request.json()) });
        case "POST /api/run":
          return respond(await service.run(mode, new Date(), "manual", request.headers.get("idempotency-key") ?? undefined));
        case "POST /api/replay": {
          if (mode !== "simulated") throw new WorkflowError("Replays require simulation mode.", 400);
          const { shelterImproved } = z.object({ shelterImproved: z.boolean() }).parse(await request.json());
          const profile = structuredClone(sampleProfile);
          if (shelterImproved) Object.assign(profile.groups[0], { wetBedding: "no", draft: "no" });
          await service.saveProfile(mode, profile);
          return respond(await service.run(mode, new Date(), "manual"));
        }
        case "POST /api/decision": {
          const { planId, actionId, decision } = z.object({
            planId: z.uuid(), actionId: z.string().max(80), decision: z.enum(["approved", "declined"]),
          }).parse(await request.json());
          return respond(await service.decide(mode, planId, actionId, decision));
        }
        case "POST /api/feedback": {
          const { planId, feedback } = z.object({ planId: z.uuid(), feedback: z.unknown() }).parse(await request.json());
          return respond(await service.feedback(mode, planId, feedback));
        }
        case "POST /api/voice/jobs":
          if (voice) return respond(await voice.start(await request.json()), 202);
          break;
        case "GET /api/voice/jobs":
          if (voice) return respond(await voice.status(url.searchParams.get("job") ?? ""));
          break;
        case "POST /api/voice/summary": {
          if (!voice) break;
          const { planId, locale } = z.object({ planId: z.uuid(), locale: z.unknown() }).parse(await request.json());
          const plan = Object.values((await service.read(mode)).plans).find(item => item.id === planId);
          if (!plan) throw new WorkflowError("That plan is no longer available.", 404);
          return respond(await voice.speak(plan, locale));
        }
        default:
          return respond({ error: "Route not found." }, 404);
      }
      return respond({ error: "Cloud speech is unavailable. Use the form or the text plan." }, 503);
    } catch (error) {
      if (error instanceof WorkflowError) return respond({ error: error.message }, error.status);
      if (error instanceof ZodError) {
        return respond({ error: error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ") }, 400);
      }
      if (error instanceof SyntaxError) return respond({ error: "Invalid JSON request." }, 400);
      console.error(JSON.stringify({ event: "api-error", path: url.pathname, name: (error as Error).name }));
      return respond({ error: "Request failed. Please retry." }, 500);
    }
  };
}
