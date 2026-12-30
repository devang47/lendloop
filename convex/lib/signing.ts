// Both directions use the same scheme: HMAC-SHA256 (hex) over the exact body bytes.
// The body carries `iat` (replay window) and `op` (a signature for one endpoint
// cannot be reused on another).
export const SIGNATURE_HEADER = "x-lendloop-signature";
export const MAX_AGE_MS = 5 * 60 * 1000;

const encoder = new TextEncoder();

async function importKey(secret: string) {
  if (secret.length < 32) throw new Error("Signing secrets must be at least 32 characters.");
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function sign(body: string, secret: string) {
  const mac = await crypto.subtle.sign("HMAC", await importKey(secret), encoder.encode(body));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Returns the parsed body, or null if the signature, age or op is wrong. */
export async function verify(
  body: string,
  signature: string | null,
  secret: string,
  op: string,
  now: number,
): Promise<Record<string, unknown> | null> {
  if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return null;
  const mac = Uint8Array.from(signature.match(/../g)!, (h) => parseInt(h, 16));
  // subtle.verify compares in constant time.
  const valid = await crypto.subtle.verify("HMAC", await importKey(secret), mac, encoder.encode(body));
  if (!valid) return null;

  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const payload = data as Record<string, unknown>;
  if (payload.op !== op || typeof payload.iat !== "number") return null;
  if (Math.abs(now - payload.iat) > MAX_AGE_MS) return null;
  return payload;
}
