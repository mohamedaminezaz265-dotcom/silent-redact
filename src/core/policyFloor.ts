import type { RiskLevel } from "./contracts";

export type Action = "allow" | "mask" | "review" | "block";
const rank: Record<Action, number> = { allow: 0, mask: 1, review: 2, block: 3 };
const floor: Record<RiskLevel, Action> = { L1: "mask", L2: "mask", L3: "mask", L4: "mask" };

/** Policy inputs may only tighten the immutable local safety floor. */
export function resolveAction(level: RiskLevel, userAction?: Action, organizationAction?: Action): Action {
  return [floor[level], userAction, organizationAction].filter((x): x is Action => !!x)
    .reduce((strongest, current) => rank[current] > rank[strongest] ? current : strongest, "allow");
}

export const POLICY_FLOOR: Readonly<Record<RiskLevel, Action>> = Object.freeze({ ...floor });
