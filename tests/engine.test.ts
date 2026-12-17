import { describe, expect, it } from "vitest";
import { detect } from "../src/engine/detector";
import { maskText } from "../src/engine/masker";
import { maskForSession } from "../src/engine/maskForSession";
import { rehydrateText } from "../src/engine/rehydrator";
import { SessionVault } from "../src/engine/sessionVault";
import { resolveAction } from "../src/engine/policyFloor";
import { parsePolicyPayload } from "../src/engine/policyPackage";
import { verifyPolicyPackage } from "../src/engine/policyPackage";

describe("local detection and masking", () => {
  it("detects L1-L4 examples, including health context", () => {
    const text = "Contact sam@example.com, +1 (415) 555-2671. Visa 4111 1111 1111 1111. API key sk-1234567890123456789012. patient diagnosed with diabetes.";
    const findings = detect(text);
    expect(new Set(findings.map(f => f.level))).toEqual(new Set(["L1", "L2", "L3", "L4"]));
    expect(findings.map(f => f.type)).toContain("EMAIL");
    expect(findings.map(f => f.type)).toContain("CARD");
    expect(findings.map(f => f.type)).toContain("API_KEY");
    expect(findings.map(f => f.type)).toContain("HEALTH_DATA");
  });

  it("assigns high-risk examples to the declared L3 and L4 levels", () => {
    const findings = detect("Card 4111 1111 1111 1111; key sk-1234567890123456789012; password=long-secret-value");
    expect(findings.find(f => f.type === "CARD")?.level).toBe("L3");
    expect(findings.find(f => f.type === "API_KEY")?.level).toBe("L4");
    expect(findings.find(f => f.type === "SECRET")?.level).toBe("L4");
  });

  it("detects short test and sandbox API keys before they can be sent", () => {
    const findings = detect("Grok test credential: sk-test-1234");
    expect(findings.some((finding) => finding.type === "API_KEY" && finding.level === "L4")).toBe(true);
  });

  it("keeps an explicit international phone intact when adjacent digits form a Luhn candidate", () => {
    const phone = "+212698765432 04";
    const findings = detect(phone);
    expect(findings.map((finding) => finding.type)).toEqual(["PHONE"]);
    expect(phone.slice(findings[0].start, findings[0].end)).toBe(phone);

    const scope = { tabId: 12, conversationId: "poe:phone-card-overlap" };
    const vault = new SessionVault();
    const result = maskForSession(phone, scope, vault);
    expect(result.maskedText).toBe("[PHONE_1]");
    expect(vault.snapshot(scope).get("[PHONE_1]")).toBe(phone);
  });

  it("separates a directly adjacent timestamp from an international phone before card matching", () => {
    const flattened = "+21269876543212:17";
    const findings = detect(flattened);
    expect(findings.map((finding) => finding.type)).toEqual(["PHONE"]);
    expect(flattened.slice(findings[0].start, findings[0].end)).toBe("+212698765432");

    const scope = { tabId: 17, conversationId: "phone-adjacent-timestamp" };
    const vault = new SessionVault();
    const result = maskForSession(flattened, scope, vault);
    expect(result.maskedText).toBe("[PHONE_1]12:17");
    expect(vault.snapshot(scope).get("[PHONE_1]")).toBe("+212698765432");
    expect(rehydrateText(result.maskedText, vault.snapshot(scope))).toBe(flattened);

    expect(detect("Card 4111 1111 1111 1111").map((finding) => finding.type)).toContain("CARD");
    expect(detect("[PHONE_1]12:17").map((finding) => finding.type)).not.toContain("CARD");
  });

  it("normalizes Arabic-Indic digits and recognizes Arabic identifier labels", () => {
    const findings = detect("رقم البطاقة الوطنية: AB١٢٣٤٥٦٧");
    expect(findings.some(f => f.type === "GOV_ID" && f.level === "L2")).toBe(true);
  });

  it("masks uncertain matches rather than dropping them", () => {
    const result = maskText("Call +44 20 7946 0958");
    expect(result.findings[0]?.confidence).toBe("low");
    expect(result.maskedText).toContain("[PHONE_1]");
  });

  it("uses typed tokens consistently within a conversation and restores locally", () => {
    const scope = { tabId: 3, conversationId: "c1" };
    const vault = new SessionVault();
    const result = maskForSession("Email sam@example.com then sam@example.com", scope, vault);
    expect(result.maskedText).toBe("Email [EMAIL_1] then [EMAIL_1]");
    expect(rehydrateText(result.maskedText, vault.snapshot(scope))).toBe("Email sam@example.com then sam@example.com");
  });

  it("does not expose raw values or mappings through MaskResult", () => {
    const raw = "sam@example.com";
    const result = maskText(`Contact ${raw}`);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(raw);
    expect(serialized).not.toContain("EMAIL_1\":\"sam");
    expect(Object.keys(result)).toEqual(["maskedText", "findings", "counts"]);
    const vault = new SessionVault();
    vault.put({ tabId: 4, conversationId: "private" }, "[EMAIL_1]", raw);
    expect(JSON.stringify(vault)).not.toContain(raw);
    expect(JSON.stringify(vault)).not.toContain("EMAIL_1");
  });

  it("keeps vaults isolated and clears them by conversation or tab", () => {
    const vault = new SessionVault();
    const a = { tabId: 1, conversationId: "a" }, b = { tabId: 1, conversationId: "b" };
    vault.put(a, "[EMAIL_1]", "a@example.com");
    vault.put(b, "[EMAIL_1]", "b@example.com");
    expect(vault.get(a, "[EMAIL_1]")).toBe("a@example.com");
    expect(vault.get(b, "[EMAIL_1]")).toBe("b@example.com");
    vault.clearConversation(a);
    expect(vault.get(a, "[EMAIL_1]")).toBeUndefined();
    expect(vault.get(b, "[EMAIL_1]")).toBe("b@example.com");
    vault.clearTab(1);
    expect(vault.scopeCount).toBe(0);
  });

  it("prevents policy inputs from weakening the local floor", () => {
    expect(resolveAction("L4", "allow", "allow")).toBe("mask");
    expect(resolveAction("L3", "review")).toBe("review");
    expect(resolveAction("L4", "block")).toBe("block");
    expect(resolveAction("L2", "review", "block")).toBe("block");
  });

  it("validates device policy schema and action vocabulary", () => {
    const ok = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, organizationId: "org", revision: 1, issuedAt: "2026-01-01T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z", actions: { L4: "block" } }));
    expect(parsePolicyPayload(ok).actions.L4).toBe("block");
    const bad = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, organizationId: "org", revision: 1, issuedAt: "2026-01-01", expiresAt: "2027-01-01", actions: { L4: "allow" } }));
    expect(() => parsePolicyPayload(bad)).toThrow(/tighten/);
  });

  it("verifies signed device policy bytes before parsing", async () => {
    const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    const payloadBytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, organizationId: "org", revision: 1, issuedAt: "2026-01-01T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z", actions: { L4: "block" } }));
    const signature = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, payloadBytes));
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
    const pkg = { keyId: "mdm-key", payload: b64(payloadBytes), signature: b64(signature) };
    expect((await verifyPolicyPackage(pkg, publicKey, Date.parse("2026-06-01T00:00:00Z"))).organizationId).toBe("org");
    await expect(verifyPolicyPackage({ ...pkg, payload: b64(new TextEncoder().encode("{}")) }, publicKey)).rejects.toThrow(/signature/);
  });
});
