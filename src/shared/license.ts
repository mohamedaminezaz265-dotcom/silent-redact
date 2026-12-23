import type { ProLicensePayload, SignedProLicense } from "./licenseTypes";

// Issuer's raw Ed25519 public key. Private keys must never be included here.
export const PRO_LICENSE_PUBLIC_KEY_B64 = "SQnukIw9AC9u1V/XJcTFFKuB4hIQmPd4O5bU4Et4L68=";
const MAX_LICENSE_LENGTH = 16_384;

function decodeBase64(value: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error("Invalid base64");
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export const PRO_LICENSE_PUBLIC_KEY = PRO_LICENSE_PUBLIC_KEY_B64
  ? decodeBase64(PRO_LICENSE_PUBLIC_KEY_B64)
  : new Uint8Array();

export function parseSignedProLicense(value: unknown): SignedProLicense | null {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== "object") return null;
    const license = parsed as Record<string, unknown>;
    if (typeof license.payload !== "string" || typeof license.signature !== "string") return null;
    if (license.payload.length > MAX_LICENSE_LENGTH || license.signature.length > 256) return null;
    decodeBase64(license.payload);
    decodeBase64(license.signature);
    return { payload: license.payload, signature: license.signature };
  } catch { return null; }
}

export async function verifyProLicense(
  value: unknown,
  publicKeyRaw: Uint8Array = PRO_LICENSE_PUBLIC_KEY,
  now = Date.now(),
): Promise<boolean> {
  try {
    const license = parseSignedProLicense(value);
    if (!license || publicKeyRaw.length !== 32) return false;
    const payloadBytes = decodeBase64(license.payload);
    const signature = decodeBase64(license.signature);
    if (signature.length !== 64) return false;
    const keyBuffer = Uint8Array.from(publicKeyRaw).buffer;
    const signatureBuffer = Uint8Array.from(signature).buffer;
    const payloadBuffer = Uint8Array.from(payloadBytes).buffer;
    const key = await crypto.subtle.importKey("raw", keyBuffer, { name: "Ed25519" }, false, ["verify"]);
    if (!await crypto.subtle.verify("Ed25519", key, signatureBuffer, payloadBuffer)) return false;
    const payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payloadBytes)) as Partial<ProLicensePayload>;
    if (payload.product !== "silent-redact" || typeof payload.licenseId !== "string" || !payload.licenseId.trim()) return false;
    if (typeof payload.issuedAt !== "string" || typeof payload.expiresAt !== "string" || !Array.isArray(payload.features)) return false;
    const issuedAt = Date.parse(payload.issuedAt), expiresAt = Date.parse(payload.expiresAt);
    return Number.isFinite(issuedAt) && Number.isFinite(expiresAt) && issuedAt <= now && expiresAt > now && expiresAt > issuedAt && (payload.features.includes("all") || (payload.features.includes("L3") && payload.features.includes("L4")));
  } catch { return false; }
}
