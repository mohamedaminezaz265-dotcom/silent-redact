export const SUPABASE_URL = "https://dnaurtsbfhgddzqxyuue.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_-bDpme40WlK4YhGH9-I1Og_9OE9sSCU";

export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "inactive";

export interface SubscriptionRow {
  status: SubscriptionStatus;
  current_period_end: string | null;
  paddle_customer_id: string | null;
  paddle_subscription_id: string | null;
}

export function getGoogleOAuthUrl(redirectUrl: string): string {
  const url = new URL(`${SUPABASE_URL}/auth/v1/authorize`);
  url.searchParams.set("provider", "google");
  url.searchParams.set("redirect_to", redirectUrl);
  return url.toString();
}

export function isProStatus(status: string | null | undefined): boolean {
  return status === "active" || status === "trialing";
}

export async function getSubscriptionByEmail(
  email: string,
  accessToken: string,
): Promise<SubscriptionRow | null> {
  const encodedEmail = encodeURIComponent(email.trim().toLowerCase());
  const url = `${SUPABASE_URL}/rest/v1/subscriptions?email=eq.${encodedEmail}&select=status,current_period_end,paddle_customer_id,paddle_subscription_id&limit=1`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`Supabase subscription lookup failed (${response.status})`);
  }

  const rows = (await response.json()) as SubscriptionRow[];
  return rows[0] ?? null;
}