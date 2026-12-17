import { describe, expect, it } from "vitest";
import { PRO_LICENSE_PUBLIC_KEY_B64, verifyProLicense } from "../src/shared/license";

async function signedFixture(overrides: Record<string, unknown> = {}) {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const payload = new TextEncoder().encode(JSON.stringify({
    product: "silent-redact", licenseId: "offline-test", issuedAt: "2026-01-01T00:00:00Z",
    expiresAt: "2027-01-01T00:00:00Z", features: ["L3", "L4"], ...overrides,
  }));
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, payload));
  const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  return { key: publicKey, license: { payload: encode(payload), signature: encode(signature) } };
}

describe("offline Ed25519 Pro license", () => {
  it("accepts a valid signed Pro license", async () => {
    const fixture = await signedFixture();
    expect(await verifyProLicense(fixture.license, fixture.key, Date.parse("2026-06-01T00:00:00Z"))).toBe(true);
  });
  it("rejects tampered payloads and wrong signatures", async () => {
    const fixture = await signedFixture();
    expect(await verifyProLicense({ ...fixture.license, payload: btoa("tampered") }, fixture.key)).toBe(false);
    expect(await verifyProLicense({ ...fixture.license, signature: btoa("wrong") }, fixture.key)).toBe(false);
  });
  it("rejects expired and malformed licenses", async () => {
    const expired = await signedFixture({ expiresAt: "2026-02-01T00:00:00Z" });
    expect(await verifyProLicense(expired.license, expired.key, Date.parse("2026-03-01T00:00:00Z"))).toBe(false);
    expect(await verifyProLicense("not-json", expired.key)).toBe(false);
    expect(await verifyProLicense({ payload: "?", signature: "?" }, expired.key)).toBe(false);
  });
  it("rejects a valid signature made by a different key", async () => {
    const fixture = await signedFixture();
    const other = await signedFixture();
    expect(await verifyProLicense(fixture.license, other.key)).toBe(false);
  });
  it("pins the production public key while keeping ephemeral fixtures isolated", async () => {
    const fixture = await signedFixture();
    expect(PRO_LICENSE_PUBLIC_KEY_B64).toBe("SQnukIw9AC9u1V/XJcTFFKuB4hIQmPd4O5bU4Et4L68=");
    expect(await verifyProLicense(fixture.license)).toBe(false);
  });
});
