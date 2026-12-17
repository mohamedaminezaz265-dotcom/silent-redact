/** Replaces only exact tokens from the caller's current conversation vault. */
export function rehydrateText(text: string, tokenMap: ReadonlyMap<string, string>): string {
  let result = text;
  for (const [token, original] of tokenMap) {
    if (!/^\[(?:EMAIL|PHONE|GOV_ID|HEALTH_DATA|CARD|API_KEY|SECRET|PRIVATE_KEY)_\d+\]$/.test(token)) continue;
    result = result.split(token).join(original);
  }
  return result;
}
