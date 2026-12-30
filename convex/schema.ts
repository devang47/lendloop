import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(v.literal("user"), v.literal("admin"));

export const category = v.union(
  v.literal("power tools"),
  v.literal("hand tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);

export const condition = v.union(
  v.literal("like new"),
  v.literal("good"),
  v.literal("well used"),
);

export const loanStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const notificationKind = v.union(
  v.literal("request_created"),
  v.literal("request_approved"),
  v.literal("request_declined"),
  v.literal("request_cancelled"),
  v.literal("loan_returned"),
  v.literal("overdue_reminder"),
);

export default defineSchema({
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.string(),
    role,
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    // Removed listings are hidden, not erased, so a loan in progress can still be returned.
    removed: v.boolean(),
  })
    .index("by_removed", ["removed"])
    .index("by_removed_category", ["removed", "category"])
    .index("by_owner_removed", ["ownerId", "removed"]),

  // A borrow request and the loan it becomes are one record.
  // "Overdue" is derived (approved and past endDate), never stored.
  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD, inclusive
    endDate: v.string(), // YYYY-MM-DD, inclusive
    status: loanStatus,
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_status_end", ["status", "endDate"]),

  // Outbox, idempotency record and activity feed in one table.
  notifications: defineTable({
    dedupeKey: v.string(),
    loanId: v.id("loans"),
    recipientId: v.id("users"),
    kind: notificationKind,
    status: v.union(v.literal("pending"), v.literal("sent"), v.literal("failed")),
    attempts: v.number(),
    sentAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    // Overdue reminders only: which n8n run holds this reminder, and until when.
    runId: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
  })
    .index("by_dedupe_key", ["dedupeKey"])
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  automationErrors: defineTable({
    executionId: v.string(),
    workflow: v.string(),
    node: v.string(),
    message: v.string(),
  }).index("by_execution", ["executionId"]),
});
