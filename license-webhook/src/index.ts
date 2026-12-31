export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
  PADDLE_WEBHOOK_SECRET: string;
  PADDLE_API_KEY: string;
}

interface PaddleEvent {
  event_type: string;
  data: {
    id?: string;
    status?: string;
    customer_id?: string;
    customer?: { email?: string };
    custom_data?: { email?: string };
    current_billing_period?: { ends_at?: string | null };
    billing_period?: { ends_at?: string | null };
    next_billed_at?: string | null;
  };
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function mapPaddleStatus(eventType: string, rawStatus?: string): string {
  if (eventType === "subscription.canceled") return "canceled";
  if (
    rawStatus === "trialing" ||
    rawStatus === "active" ||
    rawStatus === "past_due" ||
    rawStatus === "canceled"
  ) {
    return rawStatus;
  }
  if (
    eventType === "transaction.completed" ||
    eventType === "subscription.activated"
  ) {
    return "active";
  }
  return "inactive";
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: CORS_HEADERS,
      });
    }

    if (url.pathname === "/create-checkout") {
      try {
        const body = (await request.json()) as { email?: string; priceId?: string };
        const email = (body.email || "").trim().toLowerCase();
        const priceId = body.priceId || "pri_01may8ah4486jr0jetpr2qx9pt";

        const paddleRes = await fetch(
          "https://sandbox-api.paddle.com/transactions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.PADDLE_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              items: [{ price_id: priceId, quantity: 1 }],
              ...(email ? { custom_data: { email } } : {}),
            }),
          },
        );

        const text = await paddleRes.text();
        return new Response(text, {
          status: paddleRes.status,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        });
      } catch (e) {
        return new Response(
          JSON.stringify({
            error: "create-checkout crash",
            detail: e instanceof Error ? e.message : String(e),
          }),
          {
            status: 500,
            headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
          },
        );
      }
    }

    const rawBody = await request.text();
    let event: PaddleEvent;
    try {
      event = JSON.parse(rawBody) as PaddleEvent;
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    const handled = new Set([
      "transaction.completed",
      "subscription.activated",
      "subscription.updated",
      "subscription.canceled",
    ]);

    if (!handled.has(event.event_type)) {
      return new Response(JSON.stringify({ ok: true, ignored: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const email = (
      event.data.customer?.email ||
      event.data.custom_data?.email ||
      ""
    )
      .trim()
      .toLowerCase();

    if (!email) {
      return new Response(JSON.stringify({ ok: true, skipped: "no_email" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const status = mapPaddleStatus(event.event_type, event.data.status);
    const currentPeriodEnd =
      event.data.current_billing_period?.ends_at ??
      event.data.billing_period?.ends_at ??
      event.data.next_billed_at ??
      null;

    const payload = {
      email,
      paddle_customer_id: event.data.customer_id ?? null,
      paddle_subscription_id: event.data.id ?? null,
      status,
      current_period_end: currentPeriodEnd,
      updated_at: new Date().toISOString(),
    };

    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/subscriptions?on_conflict=email`,
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify(payload),
      },
    );

    if (!res.ok) {
      const errText = await res.text();
      return new Response(`Supabase upsert failed: ${errText}`, { status: 500 });
    }

    return new Response(JSON.stringify({ ok: true, status }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  },
};