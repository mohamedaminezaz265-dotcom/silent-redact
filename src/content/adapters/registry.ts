import type { SiteCapabilities } from "../../shared/contracts";
import { DEDICATED_ADAPTERS } from "./dedicated";
import { GENERIC_ADAPTER } from "./generic";
import type { SiteAdapter } from "./types";

export function resolveAdapterForHost(hostname: string): SiteAdapter {
  const dedicated = DEDICATED_ADAPTERS.find((adapter) => adapter.matches(hostname));
  return dedicated ?? GENERIC_ADAPTER;
}

export function evaluatePageCapabilities(
  hostname: string,
  doc: Document,
): { readonly adapter: SiteAdapter; readonly capabilities: SiteCapabilities } {
  const adapter = resolveAdapterForHost(hostname);
  const capabilities = adapter.detectCapabilities(doc);
  return { adapter, capabilities };
}

export function unavailableCapabilities(
  label = "Disconnected Tab",
  reason = "Content bridge is not connected.",
): SiteCapabilities {
  return {
    adapterId: "generic",
    label,
    promptInsert: "Unavailable",
    responseCapture: "Unavailable",
    fileUploadGuard: "Unavailable",
    overall: "Unavailable",
    reason,
  };
}
