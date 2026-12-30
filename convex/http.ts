import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { SIGNATURE_HEADER, verify } from "./lib/signing";

const http = httpRouter();
const json = (body: unknown, status = 200) => Response.json(body, { status });
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** Registers a POST route that runs only for requests signed by n8n for this `op`. */
function signedRoute(
  path: string,
  op: string,
  handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>,
) {
  http.route({
    path,
    method: "POST",
    handler: httpAction(async (ctx, request) => {
      const body = await verify(
        await request.text(),
        request.headers.get(SIGNATURE_HEADER),
        env.N8N_TO_CONVEX_SECRET,
        op,
        Date.now(),
      );
      // One answer for every failure, so a caller can't learn which check it failed.
      return body ? await handler(ctx, body) : json({ error: "Unauthorized" }, 401);
    }),
  });
}

signedRoute("/n8n/overdue", "overdue.claim", async (ctx, { runId }) => {
  if (!isText(runId)) return json({ error: "Invalid body" }, 400);
  const reminders = await ctx.runMutation(internal.notifications.claimOverdue, { runId });
  return json({ reminders });
});

signedRoute("/n8n/reminder-status", "reminder.status", async (ctx, { id, runId, status, error }) => {
  if (!isText(id) || !isText(runId) || (status !== "sent" && status !== "failed")) {
    return json({ error: "Invalid body" }, 400);
  }
  const result = await ctx.runMutation(internal.notifications.recordReminder, {
    id,
    runId,
    status,
    error: isText(error) ? error : undefined,
  });
  return json({ result }, result === "not_found" ? 404 : 200);
});

signedRoute("/n8n/workflow-error", "workflow.error", async (ctx, body) => {
  const { executionId, workflow, node, message } = body;
  if (!isText(executionId) || !isText(workflow)) return json({ error: "Invalid body" }, 400);
  await ctx.runMutation(internal.notifications.recordError, {
    executionId,
    workflow,
    node: isText(node) ? node : "unknown",
    message: isText(message) ? message : "Unknown error",
  });
  return json({ ok: true });
});

export default http;
