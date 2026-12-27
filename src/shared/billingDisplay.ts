/// <reference types="vite/client" />

export type BillingStatus = "none" | "trialing" | "active" | "canceled" | "past_due";

export interface BillingDisplay {
  status: BillingStatus;
  managePortalUrl?: string;
}

const statuses: readonly string[] = ["none", "trialing", "active", "canceled", "past_due"];

function hostedUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function parseBillingDisplay(value: unknown): BillingDisplay {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    status: typeof record.status === "string" && statuses.includes(record.status)
      ? record.status as BillingStatus : "none",
    managePortalUrl: hostedUrl(record.managePortalUrl),
  };
}

export function billingBadge(status: BillingStatus): string {
  if (status === "trialing") return "FREE TRIAL · 7D";
  if (status === "active") return "PRO";
  return "FREE";
}

export function billingFooterLabel(status: BillingStatus): string {
  return status === "active" ? "Manage billing" : "7-day trial & billing";
}

export function checkoutUrl(): string | undefined {
  return hostedUrl(import.meta.env.VITE_BILLING_CHECKOUT_URL);
}

export function portalUrl(billing: BillingDisplay): string | undefined {
  return billing.managePortalUrl ?? hostedUrl(import.meta.env.VITE_BILLING_PORTAL_URL);
}

export async function readBillingDisplay(): Promise<BillingDisplay> {
  const stored = await chrome.storage.local.get("billing");
  return parseBillingDisplay(stored.billing);
}
