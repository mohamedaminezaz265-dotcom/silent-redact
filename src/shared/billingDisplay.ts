export type BillingStatus = "none" | "trialing" | "active" | "canceled" | "past_due";

export interface BillingDisplay {
  status: BillingStatus;
  customerId?: string;
  subscriptionId?: string;
  currentPeriodEnd?: string;
}

const ENV =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) || {};

const SUPABASE_URL = "https://dnaurtsbfhgddzqxyuue.supabase.co";
const SUPABASE_ANON_KEY = ENV.VITE_SUPABASE_ANON_KEY || "";

const VALID_STATUSES: ReadonlySet<BillingStatus> = new Set([
  "none",
  "trialing",
  "active",
  "canceled",
  "past_due",
]);

export function parseBillingDisplay(raw: unknown): BillingDisplay {
  if (!raw || typeof raw !== "object") return { status: "none" };
  const obj = raw as Record<string, unknown>;
  const statusCandidate = obj.status as BillingStatus | undefined;
  const status: BillingStatus =
    statusCandidate && VALID_STATUSES.has(statusCandidate) ? statusCandidate : "none";

  return {
    status,
    customerId: typeof obj.customerId === "string" ? obj.customerId : undefined,
    subscriptionId:
      typeof obj.subscriptionId === "string" ? obj.subscriptionId : undefined,
    currentPeriodEnd:
      typeof obj.currentPeriodEnd === "string" ? obj.currentPeriodEnd : undefined,
  };
}

export function billingBadge(status: BillingStatus): string {
  switch (status) {
    case "active":
      return "PRO";
    case "trialing":
      return "TRIAL";
    default:
      return "FREE";
  }
}

export function billingFooterLabel(status: BillingStatus): string {
  switch (status) {
    case "active":
      return "Pro subscription active";
    case "trialing":
      return "7-day free trial active";
    case "past_due":
      return "Payment past due";
    case "canceled":
      return "Subscription canceled";
    default:
      return "Free plan";
  }
}

export function checkoutUrl(): string | undefined {
  const url = ENV.VITE_BILLING_CHECKOUT_URL;
  return typeof url === "string" && url.trim().length > 0 ? url.trim() : undefined;
}

export function portalUrl(billing: BillingDisplay): string | undefined {
  const base = ENV.VITE_BILLING_PORTAL_URL;
  if (typeof base !== "string" || base.trim().length === 0) return undefined;
  const url = new URL(base.trim());
  if (billing.customerId) url.searchParams.set("customer_id", billing.customerId);
  return url.toString();
}

async function querySubscription(
  filter: string,
  headers: Record<string, string>,
): Promise<BillingDisplay | null> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/subscriptions?${filter}&select=status,paddle_customer_id,paddle_subscription_id,current_period_end&limit=1`,
    { headers },
  );
  if (!res.ok) return null;

  const rows = (await res.json()) as Array<{
    status?: string;
    paddle_customer_id?: string | null;
    paddle_subscription_id?: string | null;
    current_period_end?: string | null;
  }>;
  const row = rows[0];
  if (!row?.status) return null;

  return parseBillingDisplay({
    status: row.status,
    customerId: row.paddle_customer_id ?? undefined,
    subscriptionId: row.paddle_subscription_id ?? undefined,
    currentPeriodEnd: row.current_period_end ?? undefined,
  });
}

async function fetchSubscriptionFromSupabase(): Promise<BillingDisplay | null> {
  const all = await chrome.storage.local.get(["auth", "userEmail"]);
  const auth = all.auth as
    | { email?: string; userId?: string; accessToken?: string }
    | undefined;
  const email = (auth?.email || (all.userEmail as string) || "").trim().toLowerCase();
  const userId = auth?.userId || "";
  const token = auth?.accessToken || SUPABASE_ANON_KEY;

  if (!email && !userId) return null;

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (SUPABASE_ANON_KEY) headers.apikey = SUPABASE_ANON_KEY;
  if (token) headers.Authorization = `Bearer ${token}`;

  if (userId) {
    const byUser = await querySubscription(
      `user_id=eq.${encodeURIComponent(userId)}`,
      headers,
    );
    if (byUser) return byUser;
  }

  if (email) {
    return querySubscription(`email=eq.${encodeURIComponent(email)}`, headers);
  }

  return null;
}

export async function readCachedBillingDisplay(): Promise<BillingDisplay> {
  const stored = await chrome.storage.local.get("billing");
  return parseBillingDisplay(stored.billing);
}

export async function readBillingDisplay(): Promise<BillingDisplay> {
  try {
    const remote = await fetchSubscriptionFromSupabase();
    if (remote) {
      const cached = await readCachedBillingDisplay();
      if (JSON.stringify(cached) !== JSON.stringify(remote)) {
        await chrome.storage.local.set({ billing: remote });
      }
      return remote;
    }
  } catch {
    // Fall back to cached local billing state
  }
  return readCachedBillingDisplay();
}