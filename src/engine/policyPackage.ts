export interface PolicyPayload {
  readonly schemaVersion: 1;
  readonly organizationId: string;
  readonly revision: number;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly actions: Readonly<Record<string, "mask" | "review" | "block">>;
}

export interface SignedPolicyPackage {
  readonly keyId: string;
  /** Base64 of the exact UTF-8 JSON bytes that were signed. */
  readonly payload: string;
  readonly signature: string;
}

export function parsePolicyPayload(bytes: Uint8Array): PolicyPayload {
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!value || typeof value !== "object") throw new Error("Invalid policy payload");
  const p = value as Record<string, unknown>;
  if (p.schemaVersion !== 1 || typeof p.organizationId !== "string" || !p.organizationId ||
      !Number.isSafeInteger(p.revision) || (p.revision as number) < 1 ||
      typeof p.issuedAt !== "string" || Number.isNaN(Date.parse(p.issuedAt)) ||
      typeof p.expiresAt !== "string" || Number.isNaN(Date.parse(p.expiresAt)) ||
      !p.actions || typeof p.actions !== "object" || Array.isArray(p.actions) ||
      Date.parse(p.expiresAt as string) <= Date.parse(p.issuedAt as string)) throw new Error("Invalid policy payload");
  for (const action of Object.values(p.actions as Record<string, unknown>)) {
    if (action !== "mask" && action !== "review" && action !== "block") throw new Error("Policy may only tighten the local floor");
  }
  return value as PolicyPayload;
}

export async function verifyPolicyPackage(pkg: SignedPolicyPackage, publicKeyRaw: Uint8Array, now = Date.now()): Promise<PolicyPayload> {
  if (!pkg.keyId || !/^[A-Za-z0-9+/]+=*$/.test(pkg.payload) || !/^[A-Za-z0-9+/]+=*$/.test(pkg.signature)) throw new Error("Invalid signed policy envelope");
  const payloadBytes = Uint8Array.from(atob(pkg.payload), c => c.charCodeAt(0));
  const signature = Uint8Array.from(atob(pkg.signature), c => c.charCodeAt(0));
  const keyBytes = publicKeyRaw.slice().buffer as ArrayBuffer;
  const signatureBytes = signature.slice().buffer as ArrayBuffer;
  const signedBytes = payloadBytes.slice().buffer as ArrayBuffer;
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
  const valid = await crypto.subtle.verify({ name: "Ed25519" }, key, signatureBytes, signedBytes);
  if (!valid) throw new Error("Policy signature is invalid");
  const policy = parsePolicyPayload(payloadBytes);
  if (Date.parse(policy.expiresAt) <= now || Date.parse(policy.issuedAt) > now) throw new Error("Policy is not currently valid");
  return policy;
}
