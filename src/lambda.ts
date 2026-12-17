import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { createApi } from "./api.ts";
import { dynamoStore } from "./dynamo.ts";
import { workflow } from "./workflow.ts";
import { awsVoice } from "./voice.ts";

const store = dynamoStore(process.env.STATE_TABLE ?? "");
const voice = process.env.MEDIA_BUCKET && process.env.BEDROCK_MODEL
  ? awsVoice(process.env.MEDIA_BUCKET, process.env.BEDROCK_MODEL) : undefined;

export async function api(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext.http.method;
  const request = new Request(`https://local.invalid${event.rawPath}?${event.rawQueryString}`, {
    method,
    headers: Object.fromEntries(Object.entries(event.headers).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    )),
    body: event.body ? (event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body) : undefined,
  });
  const response = await createApi(store, process.env.DEMO_ACCESS_TOKEN ?? "", voice)(request);
  return { statusCode: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}

export async function nightly(event: { scheduledTime: string; runId: string }) {
  const at = new Date(event.scheduledTime);
  if (!Number.isFinite(at.getTime()) || !event.runId) throw new Error("A scheduled time and run ID are required.");
  const started = Date.now();
  const plan = await workflow(store).run("live", at, "scheduled", event.runId);
  console.log(JSON.stringify({
    event: "nightly-plan", runId: event.runId, night: plan?.night, planId: plan?.id,
    ruleVersion: plan?.ruleVersion, weather: plan?.weather.kind, durationMs: Date.now() - started,
  }));
}
