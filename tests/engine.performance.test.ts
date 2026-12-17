import { describe, expect, it } from "vitest";
import { maskText } from "../src/engine/masker";
import { maskForSession } from "../src/engine/maskForSession";
import { SessionVault } from "../src/engine/sessionVault";

describe("short prompt masking performance", () => {
  it("keeps p95 below 100ms for a typical short prompt", () => {
    const prompt = "Please review this support note for sam@example.com, phone +1 415 555 2671, and API key sk-1234567890123456789012. Keep the answer concise.";
    for (let i = 0; i < 20; i++) maskText(prompt);
    const timings: number[] = [];
    const vault = new SessionVault();
    const scope = { tabId: 1, conversationId: "perf" };
    for (let i = 0; i < 200; i++) {
      const start = performance.now();
      maskForSession(prompt, scope, vault);
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
    console.info(`Safe Composer short-prompt p95: ${p95.toFixed(2)} ms`);
    expect(p95).toBeLessThan(100);
  });
});
