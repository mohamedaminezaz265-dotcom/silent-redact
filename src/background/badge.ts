import type { ProtectionStatus, SiteCapabilities } from "../shared/contracts";

export interface BadgeState {
  readonly text: string;
  readonly color: string;
}

export function computeBadgeState(
  status: ProtectionStatus,
  capabilities?: SiteCapabilities | null,
  supportedHost = false,
): BadgeState {
  if (status === "paused") {
    return { text: "OFF", color: "#b91c1c" };
  }

  return { text: "ON", color: "#16a34a" };
}
