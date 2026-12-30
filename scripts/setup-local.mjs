// One-time local setup. Safe to run again: it keeps existing secrets.
//  1. adds a "convex" JWT template to your Clerk dev instance
//  2. creates a Convex deployment if there is none
//  3. creates random secrets, and gives them to n8n (.env.n8n) and Convex
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const fail = (message) => {
  console.error(`\n✖ ${message}`);
  process.exit(1);
};

const readLocal = () => (existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")) : {});
const local = readLocal();
const publishableKey = local.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const secretKey = local.CLERK_SECRET_KEY;
if (!publishableKey || !secretKey) fail("Add both Clerk keys to .env.local first (see .env.example).");
if (!secretKey.startsWith("sk_test_")) fail("This script is for Clerk development keys (sk_test_…) only.");

// 1. Clerk JWT template: the only identity fields Convex receives are name and email
async function clerk(method, path, body) {
  const response = await fetch(`https://api.clerk.com/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) fail(`Clerk answered ${response.status} for ${method} ${path}: ${await response.text()}`);
  return response.json();
}
const listed = await clerk("GET", "/jwt_templates");
if ((listed.data ?? listed).some((template) => template.name === "convex")) {
  console.log("✔ Clerk already has a convex JWT template");
} else {
  await clerk("POST", "/jwt_templates", {
    name: "convex",
    claims: { aud: "convex", name: "{{user.full_name}}", email: "{{user.primary_email_address}}" },
  });
  console.log("✔ Added the convex JWT template to Clerk");
}

// 2. Convex deployment
const convex = (args, input) =>
  spawnSync("npx", ["convex", ...args], {
    input,
    encoding: "utf8",
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  }).status === 0;

if (!local.CONVEX_DEPLOYMENT) {
  // This first push is expected to stop at the missing variables, which are set right after.
  console.log("\nCreating a Convex deployment. It will report missing variables; that is expected.\n");
  convex(["dev", "--once"]);
  if (!readLocal().CONVEX_DEPLOYMENT) fail("Convex did not create a deployment. See the message above.");
}

// 3. Secrets. Existing ones are kept. The address is refreshed, because Convex picks
// another port when 3210 is busy. Docker reaches this machine as host.docker.internal.
const n8n = existsSync(".env.n8n") ? parseEnv(readFileSync(".env.n8n", "utf8")) : {};
for (const name of ["CONVEX_TO_N8N_SECRET", "N8N_TO_CONVEX_SECRET", "N8N_ENCRYPTION_KEY"]) {
  n8n[name] ??= randomBytes(32).toString("hex");
}
n8n.CONVEX_SITE_URL = readLocal().NEXT_PUBLIC_CONVEX_SITE_URL.replace(
  /127\.0\.0\.1|localhost/,
  "host.docker.internal",
);
const lines = Object.entries(n8n).map(([name, value]) => `${name}=${value}\n`);
writeFileSync(".env.n8n", lines.join(""), { mode: 0o600 });
console.log("✔ Wrote .env.n8n");

// A publishable key is the Clerk instance's domain in base64, plus a "$".
const domain = Buffer.from(publishableKey.split("_")[2], "base64").toString().replace(/\$$/, "");
const ok = convex(
  ["env", "set", "--force"],
  [
    `CLERK_JWT_ISSUER_DOMAIN=https://${domain}`,
    "N8N_WEBHOOK_URL=http://127.0.0.1:5678/webhook/lendloop-notify",
    `CONVEX_TO_N8N_SECRET=${n8n.CONVEX_TO_N8N_SECRET}`,
    `N8N_TO_CONVEX_SECRET=${n8n.N8N_TO_CONVEX_SECRET}`,
    "",
  ].join("\n"),
);
if (!ok) fail("Could not set the Convex environment variables. See the message above.");
console.log("\n✔ Done. Next: docker compose up -d, then pnpm dev");
