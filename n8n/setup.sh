#!/bin/sh
# Loads credentials (from the environment) and workflows into n8n, then publishes them.
# Runs before n8n starts. Safe to repeat: fixed ids mean everything is updated in place.
set -eu
: "${CONVEX_TO_N8N_SECRET:?run pnpm setup:local first}" "${N8N_TO_CONVEX_SECRET:?}" "${CONVEX_SITE_URL:?}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077

node > "$work/credentials.json" <<'JS'
const e = process.env;
console.log(JSON.stringify([
  { id: "lendloopFromConvex", name: "LendLoop: verify Convex", type: "crypto", data: { hmacSecret: e.CONVEX_TO_N8N_SECRET } },
  { id: "lendloopToConvex", name: "LendLoop: sign to Convex", type: "crypto", data: { hmacSecret: e.N8N_TO_CONVEX_SECRET } },
  { id: "lendloopSmtp000", name: "LendLoop: SMTP", type: "smtp", data: {
    host: e.SMTP_HOST, port: Number(e.SMTP_PORT), user: e.SMTP_USER || "", password: e.SMTP_PASSWORD || "",
    secure: e.SMTP_SECURE === "true", disableStartTls: e.SMTP_SECURE !== "true",
  } },
]));
JS
n8n import:credentials --input="$work/credentials.json"

mkdir "$work/workflows"
for file in /lendloop/workflows/*.json; do
  sed "s|http://host.docker.internal:3211|$CONVEX_SITE_URL|g" "$file" > "$work/workflows/$(basename "$file")"
done
n8n import:workflow --separate --input="$work/workflows"

# The error handler goes first, because the other two refer to it.
for id in lendloopErrors00 lendloopNotify00 lendloopOverdue0; do
  n8n publish:workflow --id="$id"
done
