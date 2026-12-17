interface Env {
  LEMON_SQUEEZY_WEBHOOK_SECRET: string;
  ED25519_PRIVATE_KEY: string;
  RESEND_API_KEY: string;
  RESEND_FROM_EMAIL: string;
}

const encoder = new TextEncoder();
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

function fromHex(hex: string): Uint8Array | null {
  if (!/^[a-f\d]{64}$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/.{2}/g)!, (part) => Number.parseInt(part, 16));
}

async function validSignature(body: Uint8Array, supplied: string | null, secret: string): Promise<boolean> {
  const signature = supplied ? fromHex(supplied) : null;
  if (!signature || !secret) return false;
  try {
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("HMAC", key, signature, body);
  } catch { return false; }
}

function decodePem(pem: string): Uint8Array {
  const base64 = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) throw new Error("Invalid Ed25519 PKCS8 key");
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function signedLicense(orderId: string, env: Env): Promise<string> {
  const now = Date.now();
  const payload = encoder.encode(JSON.stringify({
    product: "silent-redact",
    licenseId: `lemon-order-${orderId}`,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + YEAR_MS).toISOString(),
    features: ["L3", "L4"],
  }));
  const privateKey = await crypto.subtle.importKey("pkcs8", decodePem(env.ED25519_PRIVATE_KEY), { name: "Ed25519" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, payload));
  const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  return JSON.stringify({ payload: toBase64(payload), signature: toBase64(signature) });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!env.LEMON_SQUEEZY_WEBHOOK_SECRET || !env.ED25519_PRIVATE_KEY || !env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
      return new Response("Webhook is not configured", { status: 500 });
    }
    const rawBody = new Uint8Array(await request.arrayBuffer());
    if (rawBody.byteLength > 256 * 1024) return new Response("Payload too large", { status: 413 });
    if (!await validSignature(rawBody, request.headers.get("X-Signature"), env.LEMON_SQUEEZY_WEBHOOK_SECRET)) {
      return new Response("Invalid signature", { status: 401 });
    }

    let event: any;
    try { event = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody)); }
    catch { return new Response("Invalid JSON", { status: 400 }); }
    const eventName = request.headers.get("X-Event-Name") ?? event?.meta?.event_name;
    if (eventName !== "order_created") return new Response("Ignored", { status: 200 });
    const attributes = event?.data?.attributes;
    const orderId = event?.data?.id;
    const email = attributes?.user_email;
    if (attributes?.status !== "paid") return new Response("Ignored unpaid order", { status: 200 });
    if (typeof orderId !== "string" || !orderId || typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response("Invalid paid order", { status: 400 });
    }

    try {
      const license = await signedLicense(orderId, env);
      const mail = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: env.RESEND_FROM_EMAIL,
          to: [email],
          subject: "Your Silent Redact Pro license",
          text: `Your one-year Silent Redact Pro license is below. Paste the complete JSON into Options → Pro Access.\n\n${license}\n`,
        }),
      });
      if (!mail.ok) return new Response("License email delivery failed", { status: 502 });
      return new Response("OK", { status: 200 });
    } catch {
      return new Response("License issuance failed", { status: 500 });
    }
  },
};
