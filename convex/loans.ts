import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireUser } from "./lib/auth";
import { addDays, daysBetween, isDay, toDay } from "./lib/dates";
import { notify } from "./notifications";

const LIST_LIMIT = 200;
const MAX_LOAN_DAYS = 60;
const MAX_PENDING_PER_BORROWER = 20;

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    if (!isDay(startDate) || !isDay(endDate)) throw new ConvexError("Enter valid dates.");
    if (endDate < startDate) throw new ConvexError("The end date must be on or after the start date.");
    if (daysBetween(startDate, endDate) >= MAX_LOAN_DAYS) {
      throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
    }
    // One day of slack: "today" for the borrower can be yesterday in UTC.
    if (startDate < addDays(toDay(Date.now()), -1)) throw new ConvexError("The start date is in the past.");

    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removed) throw new ConvexError("This tool is no longer listed.");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool.");

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", me._id).eq("status", "pending"))
      .take(MAX_PENDING_PER_BORROWER);
    if (pending.some((loan) => loan.toolId === toolId)) {
      throw new ConvexError("You already have an open request for this tool.");
    }
    // Every request emails someone, so cap how many one person can have open.
    if (pending.length === MAX_PENDING_PER_BORROWER) throw new ConvexError("You have too many open requests.");
    await assertNoOverlap(ctx, toolId, startDate, endDate);

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
    });
    await notify(ctx, { _id: loanId, ownerId: tool.ownerId, borrowerId: me._id }, "request_created");
    return loanId;
  },
});

/** Runs inside the caller's transaction, so two racing approvals cannot both succeed. */
async function assertNoOverlap(ctx: QueryCtx, toolId: Id<"tools">, startDate: string, endDate: string) {
  const today = toDay(Date.now());
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(LIST_LIMIT);
  const clash = approved.find((loan) => {
    // A tool that is overdue is still out today.
    const occupiedUntil = loan.endDate < today ? today : loan.endDate;
    return loan.startDate <= endDate && startDate <= occupiedUntil;
  });
  if (clash) throw new ConvexError("The tool is already booked for some of those dates.");
}

/** Loads a loan only if the caller plays the given part in it. Others can't tell that it exists. */
async function requireLoan(ctx: MutationCtx, loanId: Id<"loans">, part: "ownerId" | "borrowerId") {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  if (!loan || loan[part] !== me._id) throw new ConvexError("Request not found.");
  return loan;
}

function requireStatus(loan: Doc<"loans">, status: Doc<"loans">["status"]) {
  if (loan.status !== status) throw new ConvexError(`This request is already ${loan.status}.`);
}

export const respond = mutation({
  args: { loanId: v.id("loans"), approve: v.boolean() },
  handler: async (ctx, { loanId, approve }) => {
    const loan = await requireLoan(ctx, loanId, "ownerId");
    requireStatus(loan, "pending");
    if (approve) await assertNoOverlap(ctx, loan.toolId, loan.startDate, loan.endDate);
    await ctx.db.patch("loans", loanId, { status: approve ? "approved" : "declined" });
    await notify(ctx, loan, approve ? "request_approved" : "request_declined");
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireLoan(ctx, loanId, "borrowerId");
    requireStatus(loan, "pending");
    await ctx.db.patch("loans", loanId, { status: "cancelled" });
    await notify(ctx, loan, "request_cancelled");
  },
});

/** Only the owner can confirm that the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireLoan(ctx, loanId, "ownerId");
    requireStatus(loan, "approved");
    await ctx.db.patch("loans", loanId, { status: "returned" });
    await notify(ctx, loan, "loan_returned");
  },
});

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(LIST_LIMIT);
    const views = await Promise.all(loans.map((loan) => loanView(ctx, loan, loan.ownerId)));
    return views.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(loans.map((loan) => loanView(ctx, loan, loan.borrowerId)));
  },
});

async function loanView(ctx: QueryCtx, loan: Doc<"loans">, otherId: Id<"users">) {
  const [tool, other, activity] = await Promise.all([
    ctx.db.get("tools", loan.toolId),
    ctx.db.get("users", otherId),
    recentActivity(ctx, loan._id),
  ]);
  return {
    _id: loan._id,
    createdAt: loan._creationTime,
    toolName: tool?.name ?? "Removed tool",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    otherName: other?.name ?? "Neighbor",
    // The two people need to arrange a handover, so email is shared only while a loan is active.
    otherEmail: loan.status === "approved" ? (other?.email ?? null) : null,
    activity,
  };
}

async function recentActivity(ctx: QueryCtx, loanId: Id<"loans">) {
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(3);
  return rows.map((n) => ({
    _id: n._id,
    kind: n.kind,
    status: n.status,
    at: n.sentAt ?? n._creationTime,
  }));
}

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(LIST_LIMIT);
    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, owner, borrower, activity] = await Promise.all([
          ctx.db.get("tools", loan.toolId),
          ctx.db.get("users", loan.ownerId),
          ctx.db.get("users", loan.borrowerId),
          recentActivity(ctx, loan._id),
        ]);
        return {
          _id: loan._id,
          toolName: tool?.name ?? "Removed tool",
          ownerName: owner?.name ?? "Neighbor",
          borrowerName: borrower?.name ?? "Neighbor",
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          activity,
        };
      }),
    );
  },
});
