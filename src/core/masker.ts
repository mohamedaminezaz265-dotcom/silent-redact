import type { DetectionOptions, EntityType, Finding, MaskResult } from "./contracts";
import { detect } from "./detector";

export function maskText(text: string, options: DetectionOptions = {}, tokenFor?: (finding: Finding, ordinal: number) => string): MaskResult {
  return maskFindings(text, detect(text, options), tokenFor);
}

export function maskFindings(text: string, findings: readonly Finding[], tokenFor?: (finding: Finding, ordinal: number) => string): MaskResult {
  const counts: Partial<Record<EntityType, number>> = {};
  let cursor = 0;
  const pieces: string[] = [];
  findings.forEach((finding, index) => {
    pieces.push(text.slice(cursor, finding.start));
    const ordinal = (counts[finding.type] ?? 0) + 1;
    counts[finding.type] = ordinal;
    pieces.push(tokenFor?.(finding, ordinal) ?? `[${finding.type}_${ordinal}]`);
    cursor = finding.end;
  });
  pieces.push(text.slice(cursor));
  return Object.freeze({ maskedText: pieces.join(""), findings: Object.freeze([...findings]), counts: Object.freeze(counts) });
}
