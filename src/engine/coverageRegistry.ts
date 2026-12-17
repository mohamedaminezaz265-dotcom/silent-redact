export interface CoverageEntry {
  readonly category: string;
  readonly level: "L1" | "L2" | "L3" | "L4";
  readonly coverage: "pattern-based" | "context-assisted";
  readonly limitations: readonly string[];
}

/** Declared coverage only; this registry does not imply exhaustive worldwide detection. */
export const COVERAGE_REGISTRY: readonly CoverageEntry[] = [
  { category: "Email addresses", level: "L1", coverage: "pattern-based", limitations: ["Unusual internationalized forms may be missed."] },
  { category: "International phone numbers", level: "L1", coverage: "context-assisted", limitations: ["National formats are ambiguous and not exhaustive."] },
  { category: "Government identifiers", level: "L2", coverage: "context-assisted", limitations: ["Only common labeled identifier patterns are covered; country coverage is incomplete."] },
  { category: "Health data terms", level: "L2", coverage: "context-assisted", limitations: ["Keyword/context matching is not medical understanding."] },
  { category: "Payment card numbers", level: "L3", coverage: "pattern-based", limitations: ["Luhn validity does not prove a card is active or identify every financial number."] },
  { category: "Credentials and private keys", level: "L4", coverage: "pattern-based", limitations: ["Unknown token formats and obfuscated secrets may be missed."] },
];
