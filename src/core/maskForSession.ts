import type { DetectionOptions, EntityType, RiskLevel, SessionScope } from "./contracts";
import { detect } from "./detector";
import { SessionVault } from "./sessionVault";
import { maskFindings } from "./masker";

const TYPES: readonly EntityType[] = ["EMAIL", "PHONE", "GOV_ID", "HEALTH_DATA", "CARD", "API_KEY", "SECRET", "PRIVATE_KEY"];

/** Masks locally and records originals only in the supplied volatile vault. */
export function maskForSession(text: string, scope: SessionScope, vault: SessionVault, options: DetectionOptions & { readonly includeLevels?: readonly RiskLevel[] } = {}) {
  const findings = detect(text, options).filter((finding) => !options.includeLevels || options.includeLevels.includes(finding.level));
  const existing = new Map(vault.snapshot(scope));
  const next = new Map<string, number>();
  for (const token of existing.keys()) {
    const match = /^\[([A-Z_]+)_(\d+)\]$/.exec(token);
    if (match) next.set(match[1], Math.max(next.get(match[1]) ?? 0, Number(match[2])));
  }
  for (const type of TYPES) next.set(type, next.get(type) ?? 0);
  return maskFindings(text, findings, (finding, _ordinal) => {
    const original = text.slice(finding.start, finding.end);
    const prior = [...existing].find(([token, value]) => token.startsWith(`[${finding.type}_`) && value === original)?.[0];
    if (prior) return prior;
    const ordinal = (next.get(finding.type) ?? 0) + 1;
    next.set(finding.type, ordinal);
    const token = `[${finding.type}_${ordinal}]`;
    vault.put(scope, token, original);
    existing.set(token, original);
    return token;
  });
}
