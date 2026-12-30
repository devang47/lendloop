import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { notify } from "./notifications";
import { category, condition } from "./schema";

// ponytail: lists are capped at 200 rows, switch to usePaginatedQuery when a neighborhood outgrows it
const LIST_LIMIT = 200;

/** The approved loan that has the tool out today, if any. An overdue loan still counts as out. */
async function activeLoan(ctx: QueryCtx, toolId: Id<"tools">, today: string) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(100);
  return approved.find((loan) => loan.startDate <= today) ?? null;
}

/** Public landing page. Returns only name and category: no ids, owners or descriptions. */
export const listPublic = query({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .order("desc")
      .take(LIST_LIMIT);
    const loans = await Promise.all(tools.map((tool) => activeLoan(ctx, tool._id, today)));
    return tools
      .filter((_, i) => !loans[i])
      .map(({ name, category }) => ({ name, category }));
  },
});

export const list = query({
  args: { today: v.string(), category: v.optional(category) },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const { category } = args;
    const tools = await (
      category
        ? ctx.db
            .query("tools")
            .withIndex("by_removed_category", (q) => q.eq("removed", false).eq("category", category))
        : ctx.db.query("tools").withIndex("by_removed", (q) => q.eq("removed", false))
    )
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get("users", tool.ownerId);
        const loan = await activeLoan(ctx, tool._id, args.today);
        return {
          ...publicFields(tool),
          ownerName: owner?.name ?? "Neighbor",
          trustedLender: owner?.trustedLender ?? false,
          isMine: tool.ownerId === me._id,
          onLoan: loan !== null,
        };
      }),
    );
  },
});

export const mine = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner_removed", (q) => q.eq("ownerId", me._id).eq("removed", false))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      tools.map(async (tool) => ({
        ...publicFields(tool),
        onLoan: (await activeLoan(ctx, tool._id, args.today)) !== null,
      })),
    );
  },
});

const publicFields = ({ _id, name, category, condition, description }: Doc<"tools">) => ({
  _id,
  name,
  category,
  condition,
  description,
});

const toolInput = { name: v.string(), category, condition, description: v.string() };

function cleanText(input: { name: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 80) throw new ConvexError("Name must be 2 to 80 characters.");
  if (description.length > 500) throw new ConvexError("Description must be 500 characters or fewer.");
  return { name, description };
}

export const create = mutation({
  args: toolInput,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ...args,
      ...cleanText(args),
      ownerId: me._id,
      removed: false,
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolInput },
  handler: async (ctx, { toolId, ...input }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    // Admins can remove listings but not edit them, so only the owner passes here.
    if (!tool || tool.removed || tool.ownerId !== me._id) throw new ConvexError("Listing not found.");
    await ctx.db.patch("tools", toolId, { ...input, ...cleanText(input) });
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removed || (tool.ownerId !== me._id && me.role !== "admin")) {
      throw new ConvexError("Listing not found.");
    }
    await ctx.db.patch("tools", toolId, { removed: true });
    // Open requests can no longer be fulfilled. Approved loans stay, so the tool can be returned.
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .take(LIST_LIMIT);
    for (const loan of pending) {
      await ctx.db.patch("loans", loan._id, { status: "declined" });
      await notify(ctx, loan, "request_declined");
    }
  },
});
