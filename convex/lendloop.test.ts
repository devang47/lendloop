/// <reference types="vite/client" />
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sign, SIGNATURE_HEADER } from "./lib/signing";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"]);
const OUT_SECRET = "o".repeat(64);
const IN_SECRET = "i".repeat(64);
const NOW = Date.parse("2026-06-15T12:00:00Z");
const today = "2026-06-15";

type T = TestConvex<typeof schema>;
let t: T;
const n8n = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("CONVEX_TO_N8N_SECRET", OUT_SECRET);
  vi.stubEnv("N8N_TO_CONVEX_SECRET", IN_SECRET);
  vi.stubEnv("N8N_WEBHOOK_URL", "http://n8n.test/webhook");
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.test");
  n8n.mockReset().mockImplementation(async () => new Response("{}"));
  vi.stubGlobal("fetch", n8n);
  t = convexTest(schema, modules);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function signIn(name: string, role: "user" | "admin" = "user") {
  const email = `${name.toLowerCase()}@example.com`;
  const as = t.withIdentity({ subject: name, name, email });
  await as.mutation(api.users.ensure, {});
  if (role === "admin") await t.mutation(internal.users.setRole, { email, role });
  return as;
}
type User = Awaited<ReturnType<typeof signIn>>;

const drill = {
  name: "Cordless drill",
  category: "power tools" as const,
  condition: "good" as const,
  description: "18V with two batteries",
};

const listDrill = (owner: User) => owner.mutation(api.tools.create, drill);
const ask = (who: User, toolId: Id<"tools">, startDate = "2026-06-20", endDate = "2026-06-22") =>
  who.mutation(api.loans.request, { toolId, startDate, endDate });
/** Runs every queued send and its retries. Each send finishes before the clock moves on, as in real use. */
async function settle() {
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(61 * 60 * 1000);
    await t.finishInProgressScheduledFunctions();
  }
}
const allNotifications = () => t.run((ctx) => ctx.db.query("notifications").collect());

async function post(path: string, op: string, body: object, options: { secret?: string; iat?: number } = {}) {
  const raw = JSON.stringify({ op, iat: options.iat ?? Date.now(), ...body });
  return await t.fetch(path, {
    method: "POST",
    headers: { [SIGNATURE_HEADER]: await sign(raw, options.secret ?? IN_SECRET) },
    body: raw,
  });
}

describe("access rules", () => {
  test("signed-out visitors see only name and category", async () => {
    await listDrill(await signIn("Olive"));
    expect(await t.query(api.tools.listPublic, { today })).toEqual([
      { name: "Cordless drill", category: "power tools" },
    ]);
  });

  test("signed-out visitors can't use any other function", async () => {
    const toolId = await listDrill(await signIn("Olive"));
    await expect(t.query(api.tools.list, { today })).rejects.toThrow("sign in");
    await expect(t.query(api.tools.mine, { today })).rejects.toThrow("sign in");
    await expect(t.query(api.loans.myRequests, {})).rejects.toThrow("sign in");
    await expect(t.query(api.loans.incoming, {})).rejects.toThrow("sign in");
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow("sign in");
    await expect(
      t.mutation(api.loans.request, { toolId, startDate: "2026-06-20", endDate: "2026-06-21" }),
    ).rejects.toThrow("sign in");
  });

  test("only the owner can edit a listing, not even an admin", async () => {
    const toolId = await listDrill(await signIn("Olive"));
    const edit = { toolId, ...drill, name: "Hijacked" };
    await expect((await signIn("Mallory")).mutation(api.tools.update, edit)).rejects.toThrow("not found");
    await expect((await signIn("Ada", "admin")).mutation(api.tools.update, edit)).rejects.toThrow("not found");
  });

  test("a stranger can't remove a listing, an admin can", async () => {
    const toolId = await listDrill(await signIn("Olive"));
    await expect((await signIn("Mallory")).mutation(api.tools.remove, { toolId })).rejects.toThrow("not found");
    await (await signIn("Ada", "admin")).mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.listPublic, { today })).toEqual([]);
  });

  test("each side of a loan can only do its own part", async () => {
    const olive = await signIn("Olive");
    const ben = await signIn("Ben");
    const mallory = await signIn("Mallory");
    const loanId = await ask(ben, await listDrill(olive));

    for (const other of [ben, mallory]) {
      await expect(other.mutation(api.loans.respond, { loanId, approve: true })).rejects.toThrow("not found");
    }
    for (const other of [olive, mallory]) {
      await expect(other.mutation(api.loans.cancel, { loanId })).rejects.toThrow("not found");
    }
    await olive.mutation(api.loans.respond, { loanId, approve: true });
    for (const other of [ben, mallory]) {
      await expect(other.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("not found");
    }
    await olive.mutation(api.loans.markReturned, { loanId });
    expect(await mallory.query(api.loans.incoming, {})).toEqual([]);
    expect(await mallory.query(api.loans.myRequests, {})).toEqual([]);
  });

  test("admin functions reject ordinary users", async () => {
    const olive = await signIn("Olive");
    const [user] = await t.run((ctx) => ctx.db.query("users").collect());
    await expect(olive.query(api.loans.listForAdmin, {})).rejects.toThrow("Admins only");
    await expect(olive.query(api.users.listForAdmin, {})).rejects.toThrow("Admins only");
    await expect(olive.query(api.notifications.problems, {})).rejects.toThrow("Admins only");
    await expect(
      olive.mutation(api.users.setTrustedLender, { userId: user._id, trusted: true }),
    ).rejects.toThrow("Admins only");
  });

  test("signing in again keeps the role", async () => {
    const ada = await signIn("Ada", "admin");
    await ada.mutation(api.users.ensure, {});
    expect(await ada.query(api.users.me, {})).toMatchObject({ role: "admin" });
  });

  test("setRole picks the newest account when an email signed up twice", async () => {
    const email = "ada@example.com";
    const [before, after] = ["old", "new"].map((subject) => t.withIdentity({ subject, name: "Ada", email }));
    await before.mutation(api.users.ensure, {});
    await after.mutation(api.users.ensure, {});
    await t.mutation(internal.users.setRole, { email, role: "admin" });
    expect(await after.query(api.users.me, {})).toMatchObject({ role: "admin" });
    expect(await before.query(api.users.me, {})).toMatchObject({ role: "user" });
  });

  test("email is shared only while a loan is approved", async () => {
    const olive = await signIn("Olive");
    const ben = await signIn("Ben");
    const loanId = await ask(ben, await listDrill(olive));
    const seen = async () => (await ben.query(api.loans.myRequests, {}))[0].otherEmail;
    expect(await seen()).toBeNull();
    await olive.mutation(api.loans.respond, { loanId, approve: true });
    expect(await seen()).toBe("olive@example.com");
    await olive.mutation(api.loans.markReturned, { loanId });
    expect(await seen()).toBeNull();
  });
});

describe("loan rules", () => {
  test("rejects bad dates, own tools and repeat requests", async () => {
    const olive = await signIn("Olive");
    const ben = await signIn("Ben");
    const toolId = await listDrill(olive);
    await expect(ask(ben, toolId, "2026-06-22", "2026-06-20")).rejects.toThrow("on or after");
    await expect(ask(ben, toolId, "2026-02-30", "2026-07-01")).rejects.toThrow("valid dates");
    await expect(ask(ben, toolId, "2026-06-01", "2026-06-20")).rejects.toThrow("in the past");
    await expect(ask(ben, toolId, "2026-06-20", "2026-12-20")).rejects.toThrow("at most");
    await expect(ask(olive, toolId)).rejects.toThrow("your own tool");
    await ask(ben, toolId);
    await expect(ask(ben, toolId)).rejects.toThrow("already have an open request");
  });

  test("can't approve two loans that share a day", async () => {
    const olive = await signIn("Olive");
    const toolId = await listDrill(olive);
    const first = await ask(await signIn("Ben"), toolId, "2026-06-20", "2026-06-22");
    const second = await ask(await signIn("Cat"), toolId, "2026-06-22", "2026-06-24");
    const third = await ask(await signIn("Dan"), toolId, "2026-06-23", "2026-06-24");
    await olive.mutation(api.loans.respond, { loanId: first, approve: true });
    await expect(olive.mutation(api.loans.respond, { loanId: second, approve: true })).rejects.toThrow("booked");
    await olive.mutation(api.loans.respond, { loanId: third, approve: true });
  });

  test("a tool is unavailable while on loan, including when overdue", async () => {
    const olive = await signIn("Olive");
    const loanId = await ask(await signIn("Ben"), await listDrill(olive), "2026-06-15", "2026-06-16");
    await olive.mutation(api.loans.respond, { loanId, approve: true });
    const available = async (day: string) => (await t.query(api.tools.listPublic, { today: day })).length;
    expect(await available("2026-06-14")).toBe(1);
    expect(await available("2026-06-15")).toBe(0);
    expect(await available("2026-06-30")).toBe(0);
    await olive.mutation(api.loans.markReturned, { loanId });
    expect(await available("2026-06-30")).toBe(1);
  });

  test("removing a listing declines open requests but keeps an approved loan returnable", async () => {
    const olive = await signIn("Olive");
    const ben = await signIn("Ben");
    const cat = await signIn("Cat");
    const toolId = await listDrill(olive);
    const approved = await ask(ben, toolId, "2026-06-20", "2026-06-21");
    await ask(cat, toolId, "2026-07-01", "2026-07-02");
    await olive.mutation(api.loans.respond, { loanId: approved, approve: true });
    await olive.mutation(api.tools.remove, { toolId });
    expect((await cat.query(api.loans.myRequests, {}))[0].status).toBe("declined");
    await olive.mutation(api.loans.markReturned, { loanId: approved });
  });
});

describe("Convex to n8n", () => {
  test("sends a signed payload with only the fields n8n needs", async () => {
    await ask(await signIn("Ben"), await listDrill(await signIn("Olive")));
    await settle();
    expect(n8n).toHaveBeenCalledTimes(1);
    const [url, init] = n8n.mock.calls[0];
    expect(url).toBe("http://n8n.test/webhook");
    const body = init!.body as string;
    expect((init!.headers as Record<string, string>)[SIGNATURE_HEADER]).toBe(await sign(body, OUT_SECRET));
    expect(JSON.parse(body)).toEqual({
      op: "notification",
      iat: expect.any(Number),
      id: expect.any(String),
      kind: "request_created",
      email: "olive@example.com",
      toolName: "Cordless drill",
      startDate: "2026-06-20",
      endDate: "2026-06-22",
    });
    expect(await allNotifications()).toMatchObject([{ status: "sent", attempts: 1 }]);
  });

  test("retries after an error, then stops", async () => {
    n8n.mockImplementationOnce(async () => new Response("", { status: 500 }));
    await ask(await signIn("Ben"), await listDrill(await signIn("Olive")));
    await settle();
    expect(n8n).toHaveBeenCalledTimes(2);
    expect(await allNotifications()).toMatchObject([{ status: "sent", attempts: 2 }]);
  });

  test("gives up after 5 attempts, shows the failure, and an admin can retry it", async () => {
    n8n.mockRejectedValue(new Error("connect failed for olive@example.com"));
    await ask(await signIn("Ben"), await listDrill(await signIn("Olive")));
    await settle();
    expect(n8n).toHaveBeenCalledTimes(5);
    const ada = await signIn("Ada", "admin");
    const { failed } = await ada.query(api.notifications.problems, {});
    expect(failed).toMatchObject([{ attempts: 5, lastError: "connect failed for [email]" }]);

    n8n.mockReset().mockImplementation(async () => new Response("{}"));
    await ada.mutation(api.notifications.retry, { id: failed[0]._id });
    await settle();
    expect(n8n).toHaveBeenCalledTimes(1);
    expect((await ada.query(api.notifications.problems, {})).failed).toEqual([]);
  });
});

describe("n8n to Convex", () => {
  const claim = async (runId: string) => {
    const response = await post("/n8n/overdue", "overdue.claim", { runId });
    expect(response.status).toBe(200);
    return (await response.json()).reminders as { id: string }[];
  };
  const report = (id: string, runId: string, status: string, error?: string) =>
    post("/n8n/reminder-status", "reminder.status", { id, runId, status, error });

  async function makeOverdue() {
    const olive = await signIn("Olive");
    const loanId = await ask(await signIn("Ben"), await listDrill(olive), "2026-06-15", "2026-06-16");
    await olive.mutation(api.loans.respond, { loanId, approve: true });
    await settle();
    vi.setSystemTime(Date.parse("2026-06-18T09:00:00Z"));
    return { olive, loanId };
  }
  const reminders = async () => (await allNotifications()).filter((n) => n.kind === "overdue_reminder");

  test("rejects unsigned, tampered, wrongly keyed, stale and cross-endpoint requests", async () => {
    const unauthorized = async (response: Promise<Response>) => expect((await response).status).toBe(401);
    const runId = "1";
    await unauthorized(t.fetch("/n8n/overdue", { method: "POST", body: "{}" }));
    await unauthorized(post("/n8n/overdue", "overdue.claim", { runId }, { secret: OUT_SECRET }));
    await unauthorized(post("/n8n/overdue", "overdue.claim", { runId }, { iat: NOW - 6 * 60 * 1000 }));
    await unauthorized(post("/n8n/overdue", "overdue.claim", { runId }, { iat: NOW + 6 * 60 * 1000 }));
    await unauthorized(post("/n8n/overdue", "reminder.status", { runId }));
    const signed = JSON.stringify({ op: "overdue.claim", iat: NOW, runId });
    await unauthorized(
      t.fetch("/n8n/overdue", {
        method: "POST",
        headers: { [SIGNATURE_HEADER]: await sign(signed, IN_SECRET) },
        body: signed.replace('"1"', '"2"'),
      }),
    );
  });

  test("returns overdue loans with only the fields a reminder needs", async () => {
    await makeOverdue();
    expect(await claim("run-1")).toEqual([
      {
        id: expect.any(String),
        email: "ben@example.com",
        toolName: "Cordless drill",
        endDate: "2026-06-16",
        daysOverdue: 2,
      },
    ]);
  });

  test("a loan due today or already returned gets no reminder", async () => {
    const { olive, loanId } = await makeOverdue();
    vi.setSystemTime(Date.parse("2026-06-16T09:00:00Z"));
    expect(await claim("run-1")).toEqual([]);
    vi.setSystemTime(Date.parse("2026-06-18T09:00:00Z"));
    await olive.mutation(api.loans.markReturned, { loanId });
    expect(await claim("run-1")).toEqual([]);
  });

  test("a retried claim gets the same reminder, a second run gets none", async () => {
    await makeOverdue();
    const [first] = await claim("run-1");
    expect((await claim("run-1"))[0].id).toBe(first.id);
    expect(await claim("run-2")).toEqual([]);
    expect(await reminders()).toHaveLength(1);
  });

  test("repeat write-backs change nothing", async () => {
    await makeOverdue();
    const [{ id }] = await claim("run-1");
    expect(await (await report(id, "run-1", "sent")).json()).toEqual({ result: "recorded" });
    const before = await reminders();
    vi.advanceTimersByTime(60_000);
    expect(await (await report(id, "run-1", "sent")).json()).toEqual({ result: "duplicate" });
    expect(await (await report(id, "run-1", "failed", "late")).json()).toEqual({ result: "duplicate" });
    expect(await reminders()).toEqual(before);
    expect(await claim("run-2")).toEqual([]);
  });

  test("a failed or abandoned reminder is picked up by a later run", async () => {
    await makeOverdue();
    const [{ id }] = await claim("run-1");
    await report(id, "run-1", "failed", "550 ben@example.com rejected");
    expect((await reminders())[0]).toMatchObject({ status: "failed", lastError: "550 [email] rejected" });
    expect(await claim("run-2")).toHaveLength(1); // run-2 then dies without reporting
    expect(await claim("run-3")).toEqual([]);
    vi.advanceTimersByTime(16 * 60 * 1000);
    expect(await claim("run-3")).toHaveLength(1);
    // run-2 waking up late must not mark run-3's work as failed
    await report(id, "run-2", "failed", "late");
    expect((await reminders())[0].status).toBe("pending");
  });

  test("the next day gets its own reminder", async () => {
    await makeOverdue();
    const [{ id }] = await claim("run-1");
    await report(id, "run-1", "sent");
    vi.setSystemTime(Date.parse("2026-06-19T09:00:00Z"));
    expect(await claim("run-2")).toHaveLength(1);
  });

  test("write-back can't touch other notifications or unknown ids", async () => {
    await makeOverdue();
    const other = (await allNotifications())[0];
    expect((await report(other._id, "run-1", "sent")).status).toBe(404);
    expect((await report("nope", "run-1", "sent")).status).toBe(404);
    expect((await report(other._id, "run-1", "maybe")).status).toBe(400);
  });

  test("workflow errors are stored once per execution, without email addresses", async () => {
    const error = { executionId: "42", workflow: "Overdue", node: "Email", message: "rejected ben@example.com" };
    await post("/n8n/workflow-error", "workflow.error", error);
    await post("/n8n/workflow-error", "workflow.error", error);
    const { errors } = await (await signIn("Ada", "admin")).query(api.notifications.problems, {});
    expect(errors).toMatchObject([{ workflow: "Overdue", message: "rejected [email]" }]);
    expect(errors).toHaveLength(1);
  });
});
