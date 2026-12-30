import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { currentUser, requireAdmin } from "./lib/auth";
import { role } from "./schema";

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx);
    return user && { _id: user._id, name: user.name, role: user.role };
  },
});

/** Copies the verified Clerk identity into Convex. Takes no arguments, so nothing can be spoofed. */
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Please sign in.");
    if (!identity.email) {
      throw new ConvexError("The Clerk token has no email claim. Check the Convex integration in Clerk.");
    }
    const profile = {
      name: identity.name?.trim() || identity.givenName?.trim() || "Neighbor",
      email: identity.email,
    };
    const existing = await currentUser(ctx);
    if (existing) {
      if (existing.name !== profile.name || existing.email !== profile.email) {
        await ctx.db.patch("users", existing._id, profile);
      }
      return;
    }
    await ctx.db.insert("users", {
      ...profile,
      tokenIdentifier: identity.tokenIdentifier,
      role: "user",
      trustedLender: false,
    });
  },
});

/** Internal only. Run with: npx convex run users:setRole '{"email":"…","role":"admin"}' */
export const setRole = internalMutation({
  args: { email: v.string(), role },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .order("desc") // the newest account, if someone signed up again (e.g. after new Clerk keys)
      .first();
    if (!user) throw new ConvexError("No user with that email. They need to sign in once first.");
    await ctx.db.patch("users", user._id, { role: args.role });
  },
});

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(200);
    return users.map(({ _id, name, role, trustedLender }) => ({ _id, name, role, trustedLender }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get("users", args.userId))) throw new ConvexError("User not found.");
    await ctx.db.patch("users", args.userId, { trustedLender: args.trusted });
  },
});
