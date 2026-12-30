# LendLoop

A neighborhood tool-lending board. Neighbors list tools, ask to borrow them, and get emails and overdue reminders from n8n.

**Stack:** Next.js 16 (App Router), Clerk, Convex, n8n, TypeScript.

## Run it locally

You need Node 22+, pnpm, Docker, and a free [Clerk](https://dashboard.clerk.com) development app. Turn on email sign-in and first and last names in Clerk. A Convex account is not required.

```sh
pnpm install
cp .env.example .env.local   # paste your two Clerk keys
pnpm setup:local             # creates secrets, the Clerk token template and the Convex deployment
docker compose up -d         # n8n and a local mail inbox
pnpm dev                     # Convex and Next.js
```

If Convex asks how to start, choose to run locally without an account.

| Open | For |
| --- | --- |
| http://localhost:3000 | LendLoop |
| http://localhost:8025 | Mailpit, which catches every email |
| http://localhost:5678 | n8n. It asks you to create a local owner account; the workflows are already there. |

Make yourself an admin after signing in once:

```sh
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

**See an overdue reminder without waiting:** borrow a tool with a second account, approve it, then change that loan's `endDate` to a past date in the Convex dashboard (`npx convex dashboard`). Open *LendLoop: Overdue reminders* in n8n and choose *Execute workflow*. The email appears in Mailpit and "Reminder sent just now" appears on the loan. Run it again and nothing more is sent.

**Checks:** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`.

**Convex cloud instead of local:** `pnpm setup:local` also works with a cloud dev deployment. Convex then needs a public n8n address in `N8N_WEBHOOK_URL`, for example through a tunnel.

## Environment variables

`pnpm setup:local` fills in everything except the two Clerk keys. None of these files are committed.

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | Clerk |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` | Written by Convex |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex | Whose tokens Convex accepts |
| `N8N_WEBHOOK_URL` | Convex | Where notifications go |
| `CONVEX_TO_N8N_SECRET` | Convex and `.env.n8n` | Signs Convex to n8n |
| `N8N_TO_CONVEX_SECRET` | Convex and `.env.n8n` | Signs n8n to Convex |
| `N8N_ENCRYPTION_KEY` | `.env.n8n` | Encrypts credentials stored in n8n |
| `CONVEX_SITE_URL` | `.env.n8n` | Convex address as seen from Docker |

`n8n/setup.sh` turns the secrets into n8n credentials. The exported workflow JSON holds only credential ids and names.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|Clerk token| C[(Convex)]
  B --> N[Next.js] -->|public list only| C
  C -->|signed webhook| W1[n8n: Request notification] --> M[Email]
  W2[n8n: Overdue reminders, daily] -->|signed claim| C
  W2 --> M
  W2 -->|signed status| C
  W1 -. fails .-> E[n8n: Error handler]
  W2 -. fails .-> E
  E -->|signed report| C
  E --> M
```

| Path | Contents |
| --- | --- |
| `convex/tools.ts`, `loans.ts`, `users.ts` | App rules. Every function checks access itself. |
| `convex/notifications.ts` | Outbox, retries, reminder claims, admin problem list |
| `convex/http.ts`, `lib/signing.ts` | Signed endpoints for n8n |
| `n8n/workflows/` | The three exported workflows |
| `src/app` | Public page and the signed-in app |

A borrow request and its loan are one record: `pending`, then `approved`, `declined` or `cancelled`, then `returned`. "Overdue" is worked out from the dates, so it can't go stale.

### Request notifications

1. The mutation changes the loan, adds a `notifications` row and schedules the send in one transaction. If the change rolls back, no email goes out.
2. An action signs the payload and calls n8n. n8n checks it, sends the email, then answers 200.
3. Convex runs actions at most once, so the next attempt is booked *before* each send. A crash can't lose a notification. After 5 attempts over a little more than an hour it is marked failed, and an admin can send it again.

Only Convex retries here. If n8n retried too, the two could send the same email.

### Overdue reminders

1. Every day at 09:00, n8n asks Convex for overdue loans and passes its execution id.
2. Convex reserves one reminder per loan per day for that execution. A retried request gets the same reminders back. A second run gets only those that failed or were abandoned for 15 minutes.
3. n8n sends each email and writes the result back. "Sent" is final, so a repeated write-back changes nothing.

### When something fails

| Failure | What happens |
| --- | --- |
| n8n is down or email fails on a request | Convex retries, then lists it on the admin page |
| A reminder email fails | 3 tries, then recorded as failed; the next run that day picks it up, or the next day's reminder replaces it |
| Any workflow fails | The error handler emails the operator **and** reports to the admin page |
| n8n can't reach Convex | 5 tries, then the operator email still goes out |

## Security decisions

- **Rules live in Convex.** The UI hides buttons, but each function checks identity, then ownership or role. Tests call the functions directly as the wrong user.
- **Roles are stored in Convex** and change only through an internal function. They take effect at once instead of waiting for a token to expire.
- **"Not found" for everything you can't touch**, so an id can't be used to discover other people's loans.
- **Approval and the overlap check are one transaction**, so two quick approvals can't double-book a tool.
- **Signatures cover the exact body** with HMAC-SHA256. The body includes a time (5-minute limit) and an operation name, so a captured request can't be replayed later or sent to another endpoint. Within those 5 minutes, a replay of a reminder call changes nothing new, but a replayed notification would send its email again.
- **One secret per direction.** A leak on one side can't be used to forge the other.
- Convex compares signatures in constant time. n8n's IF node does not. Timing that over a network is impractical, but see the production notes.

## Data minimization

- The public list returns name and category only. No ids, owners or descriptions.
- Clerk's token gives Convex a name and email, and nothing else about the profile.
- n8n receives the recipient's email, the tool name and the dates. It never gets the other person's name or email.
- The two people see each other's email only while a loan is approved, because they need to arrange a handover.
- n8n does not store successful runs. Failed runs, which can contain an email address, are deleted after 3 days.
- Email addresses are removed from error messages before they are stored or shown.

## Known limits

- Request emails are at-least-once: if n8n sends the email but its answer is lost, the retry sends a second one. Reminders have the same small gap if the email goes out but the write-back fails all 5 tries and the workflow runs again that day.
- "Overdue" uses UTC dates.
- Lists show the newest 200 items.
- Deleting a listing hides it but keeps its loan history.

## What I would change for production

- **Email:** a provider with idempotency keys, using the notification id. That closes the duplicate-email gap.
- **n8n:** Postgres instead of SQLite, a private network, and SSO for the editor. Verify webhooks in a small gateway with constant-time comparison.
- **Secrets:** a secrets manager, and support for two active keys so they can be rotated without downtime.
- **Monitoring:** Sentry for errors, and an alert if the daily run does *not* happen. Today a stopped n8n only shows up as missing reminders.
- **Privacy:** delete a person's data when their Clerk account is deleted, and set a retention period for old loans and notifications.
- **Audit:** an append-only log of admin actions and role changes.
- **Scale:** paginate lists, add per-user rate limits, and store a time zone per neighborhood.
- **Delivery:** CI for the checks above, plus separate Clerk, Convex and n8n environments.
