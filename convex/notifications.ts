import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { daysBetween, toDay } from "./lib/dates";
import { sign, SIGNATURE_HEADER } from "./lib/signing";

const MINUTE = 60 * 1000;
// Wait before attempt 2, 3, 4 and 5. The last entry only catches a crash during attempt 5.
const BACKOFF_MS = [MINUTE / 2, 2 * MINUTE, 10 * MINUTE, 60 * MINUTE, 10 * MINUTE];
const SEND_TIMEOUT_MS = 15 * 1000; // must stay below the shortest backoff
const LEASE_MS = 15 * MINUTE;
// ponytail: one reminder batch a day, page through the index if overdue loans ever pass this
const OVERDUE_LIMIT = 500;

type EventKind = Exclude<Doc<"notifications">["kind"], "overdue_reminder">;

const goesToOwner = (kind: EventKind) => kind === "request_created" || kind === "request_cancelled";

// Error text from mail servers often quotes the recipient, so strip addresses before storing it.
const redact = (text: string) => text.replace(/[^\s@<>"']+@[^\s@<>"']+/g, "[email]").slice(0, 300);

// ---------------------------------------------------------------------------
// Convex -> n8n: request notifications
// ---------------------------------------------------------------------------

/** Queues a notification in the caller's transaction: if the loan change rolls back, so does this. */
export async function notify(
  ctx: MutationCtx,
  loan: Pick<Doc<"loans">, "_id" | "ownerId" | "borrowerId">,
  kind: EventKind,
) {
  const id = await ctx.db.insert("notifications", {
    // Each status is reached at most once per loan, so this key is unique.
    dedupeKey: `${loan._id}:${kind}`,
    loanId: loan._id,
    recipientId: goesToOwner(kind) ? loan.ownerId : loan.borrowerId,
    kind,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { id, attempt: 0 });
}

export const deliver = internalAction({
  args: { id: v.id("notifications"), attempt: v.number() },
  handler: async (ctx, args) => {
    const message = await ctx.runMutation(internal.notifications.beginAttempt, args);
    if (!message) return;
    let error: string | undefined;
    try {
      const body = JSON.stringify({ op: "notification", iat: Date.now(), ...message });
      const response = await fetch(env.N8N_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [SIGNATURE_HEADER]: await sign(body, env.CONVEX_TO_N8N_SECRET),
        },
        body,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!response.ok) error = `n8n answered ${response.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : "Request failed";
    }
    await ctx.runMutation(internal.notifications.finishAttempt, { id: args.id, error });
  },
});

/**
 * Counts the attempt and schedules the next one *before* sending. Convex runs actions at most
 * once, so if this one crashes the retry is already booked. After a success it does nothing.
 */
export const beginAttempt = internalMutation({
  args: { id: v.id("notifications"), attempt: v.number() },
  handler: async (ctx, { id, attempt }) => {
    const n = await ctx.db.get("notifications", id);
    if (!n || n.status !== "pending" || n.attempts !== attempt) return null;
    if (attempt >= BACKOFF_MS.length) {
      await ctx.db.patch("notifications", id, { status: "failed" });
      return null;
    }
    const loan = await ctx.db.get("loans", n.loanId);
    const tool = loan && (await ctx.db.get("tools", loan.toolId));
    const recipient = await ctx.db.get("users", n.recipientId);
    if (!loan || !tool || !recipient) {
      await ctx.db.patch("notifications", id, { status: "failed", lastError: "Loan data is missing" });
      return null;
    }
    await ctx.db.patch("notifications", id, { attempts: attempt + 1 });
    await ctx.scheduler.runAfter(BACKOFF_MS[attempt], internal.notifications.deliver, {
      id,
      attempt: attempt + 1,
    });
    // Everything n8n receives. The other person's name and email are deliberately left out.
    return {
      id,
      kind: n.kind,
      email: recipient.email,
      toolName: tool.name,
      startDate: loan.startDate,
      endDate: loan.endDate,
    };
  },
});

export const finishAttempt = internalMutation({
  args: { id: v.id("notifications"), error: v.optional(v.string()) },
  handler: async (ctx, { id, error }) => {
    const n = await ctx.db.get("notifications", id);
    if (!n || n.status !== "pending") return;
    if (error === undefined) {
      await ctx.db.patch("notifications", id, { status: "sent", sentAt: Date.now(), lastError: undefined });
    } else {
      await ctx.db.patch("notifications", id, {
        lastError: redact(error),
        status: n.attempts >= BACKOFF_MS.length ? "failed" : "pending",
      });
    }
  },
});

// ---------------------------------------------------------------------------
// n8n -> Convex: overdue reminders and workflow errors (called from http.ts)
// ---------------------------------------------------------------------------

/**
 * Reserves today's reminder for every overdue loan and returns what n8n needs to send them.
 * - The same run asking again (a retried request) gets the same reminders back.
 * - Another run gets only reminders that failed or whose lease ran out.
 */
export const claimOverdue = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, { runId }) => {
    const now = Date.now();
    const today = toDay(now);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(OVERDUE_LIMIT);
    if (loans.length === OVERDUE_LIMIT) {
      await storeError(ctx, {
        executionId: `overdue-limit:${today}`,
        workflow: "Overdue reminders",
        node: "Convex",
        message: `Reached the limit of ${OVERDUE_LIMIT} overdue loans. Some reminders may be missing.`,
      });
    }

    const reminders = [];
    for (const loan of loans) {
      const [tool, borrower] = await Promise.all([
        ctx.db.get("tools", loan.toolId),
        ctx.db.get("users", loan.borrowerId),
      ]);
      if (!tool || !borrower) continue;

      const dedupeKey = `${loan._id}:overdue:${today}`;
      const existing = await ctx.db
        .query("notifications")
        .withIndex("by_dedupe_key", (q) => q.eq("dedupeKey", dedupeKey))
        .unique();
      const lease = { runId, leaseUntil: now + LEASE_MS, status: "pending" as const };
      let id: Id<"notifications">;
      if (!existing) {
        id = await ctx.db.insert("notifications", {
          ...lease,
          dedupeKey,
          loanId: loan._id,
          recipientId: loan.borrowerId,
          kind: "overdue_reminder",
          attempts: 1,
        });
      } else {
        if (existing.status === "sent") continue;
        const sameRun = existing.runId === runId;
        const heldByOther = existing.status === "pending" && (existing.leaseUntil ?? 0) > now;
        if (heldByOther && !sameRun) continue;
        id = existing._id;
        await ctx.db.patch("notifications", id, {
          ...lease,
          attempts: existing.attempts + (sameRun ? 0 : 1),
        });
      }
      reminders.push({
        id,
        email: borrower.email,
        toolName: tool.name,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
      });
    }
    return reminders;
  },
});

/** Idempotent: "sent" is final, and a repeat changes nothing. */
export const recordReminder = internalMutation({
  args: {
    id: v.string(),
    runId: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("notifications", args.id);
    const n = id && (await ctx.db.get("notifications", id));
    if (!n || n.kind !== "overdue_reminder") return "not_found" as const;
    if (n.status === "sent") return "duplicate" as const;
    if (args.status === "sent") {
      await ctx.db.patch("notifications", n._id, {
        status: "sent",
        sentAt: Date.now(),
        lastError: undefined,
      });
      return "recorded" as const;
    }
    // A failure from an old run must not overwrite a newer run that is still working.
    if (n.runId !== args.runId) return "duplicate" as const;
    await ctx.db.patch("notifications", n._id, {
      status: "failed",
      lastError: redact(args.error ?? "Unknown error"),
    });
    return "recorded" as const;
  },
});

const errorFields = {
  executionId: v.string(),
  workflow: v.string(),
  node: v.string(),
  message: v.string(),
};

async function storeError(
  ctx: MutationCtx,
  error: Omit<Doc<"automationErrors">, "_id" | "_creationTime">,
) {
  const executionId = error.executionId.slice(0, 100);
  const existing = await ctx.db
    .query("automationErrors")
    .withIndex("by_execution", (q) => q.eq("executionId", executionId))
    .first();
  if (!existing) {
    await ctx.db.insert("automationErrors", {
      executionId,
      workflow: error.workflow.slice(0, 100),
      node: error.node.slice(0, 100),
      message: redact(error.message),
    });
  }
}

export const recordError = internalMutation({
  args: errorFields,
  handler: async (ctx, args) => await storeError(ctx, args),
});

// ---------------------------------------------------------------------------
// Admin page
// ---------------------------------------------------------------------------

export const problems = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failed = await ctx.db
      .query("notifications")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(50);
    const errors = await ctx.db.query("automationErrors").order("desc").take(50);
    return {
      failed: failed.map((n) => ({
        _id: n._id,
        kind: n.kind,
        attempts: n.attempts,
        lastError: n.lastError ?? "Unknown error",
        at: n._creationTime,
      })),
      errors: errors.map((e) => ({
        _id: e._id,
        workflow: e.workflow,
        node: e.node,
        message: e.message,
        at: e._creationTime,
      })),
    };
  },
});

export const retry = mutation({
  args: { id: v.id("notifications") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const n = await ctx.db.get("notifications", id);
    if (!n || n.status !== "failed") throw new ConvexError("Nothing to retry.");
    // Reminders belong to the n8n schedule, whose next run picks up failed ones.
    if (n.kind === "overdue_reminder") throw new ConvexError("The next reminder run retries this.");
    await ctx.db.patch("notifications", id, { status: "pending", attempts: 0 });
    await ctx.scheduler.runAfter(0, internal.notifications.deliver, { id, attempt: 0 });
  },
});
