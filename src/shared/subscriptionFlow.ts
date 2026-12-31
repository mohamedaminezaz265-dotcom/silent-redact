const CHECKOUT_ENDPOINT = "https://silent-redact-license-webhook.mohamedaminezaz265.workers.dev/create-checkout";
const PRICE_ID = "pri_01may8ah4486jr0jetpr2qx9pt";
const CHECKOUT_STARTED = "billingCheckoutStartedAt";
const CHECKOUT_MAX_AGE = 60 * 60 * 1000;
const ENV = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) || {};

async function findOptionsTab(): Promise<chrome.tabs.Tab | undefined> {
  const url = chrome.runtime.getURL("dist/options.html");
  return (await chrome.tabs.query({})).find((tab) => tab.url?.split(/[?#]/, 1)[0] === url);
}

export async function openOptionsTab(): Promise<void> {
  const url = chrome.runtime.getURL("dist/options.html");
  const existing = await findOptionsTab();
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

export async function startHostedCheckout(): Promise<void> {
  const { userEmail } = await chrome.storage.local.get("userEmail");
  if (typeof userEmail !== "string" || !userEmail.trim()) throw new Error("Sign in with Google before starting checkout.");
  const response = await fetch(CHECKOUT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: userEmail, priceId: PRICE_ID }),
  });
  const result = (await response.json()) as { url?: string; data?: { checkout?: { url?: string } } };
  const url = result.url || result.data?.checkout?.url;
  if (!response.ok || !url) throw new Error("Could not open checkout. Please try again.");
  await chrome.storage.local.set({ [CHECKOUT_STARTED]: Date.now() });
  // Keep a settings page available to receive the hosted return navigation.
  if (ENV.VITE_CHECKOUT_SUCCESS_URL && !(await findOptionsTab())) {
    await chrome.tabs.create({ url: chrome.runtime.getURL("dist/options.html"), active: false });
  }
  try {
    await chrome.tabs.create({ url });
  } catch (error) {
    await chrome.storage.local.remove(CHECKOUT_STARTED);
    throw error;
  }
}

export function watchBillingRefresh(refresh: () => Promise<void>, returnToOptions = false): void {
  let timer: number | undefined;
  let deadline = 0;
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await refresh();
      const state = await chrome.storage.local.get([CHECKOUT_STARTED, "billing"]);
      if (state[CHECKOUT_STARTED] && ["active", "trialing"].includes(state.billing?.status)) {
        await finishCheckoutSync();
        if (timer !== undefined) window.clearInterval(timer);
        timer = undefined;
      }
    } catch {
      // A later focus or poll can retry a failed refresh.
    } finally { running = false; }
  };
  const resume = async (): Promise<void> => {
    if (document.visibilityState === "hidden") return;
    void run();
    const { [CHECKOUT_STARTED]: started } = await chrome.storage.local.get(CHECKOUT_STARTED).catch(() => ({} as Record<string, unknown>));
    if (typeof started !== "number" || Date.now() - started > CHECKOUT_MAX_AGE || timer !== undefined) return;
    deadline = Date.now() + 15000;
    timer = window.setInterval(() => {
      if (Date.now() >= deadline) {
        window.clearInterval(timer);
        timer = undefined;
      } else if (document.visibilityState !== "hidden") {
        void run();
      }
    }, 3000);
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void resume(); });
  window.addEventListener("focus", () => { void resume(); });
  if (returnToOptions && ENV.VITE_CHECKOUT_SUCCESS_URL) {
    chrome.tabs.onUpdated.addListener((_tabId, change) => {
      if (!change.url) return;
      void (async () => {
        try {
          const target = new URL(ENV.VITE_CHECKOUT_SUCCESS_URL!);
          const visited = new URL(change.url!);
          if (visited.origin !== target.origin || visited.pathname !== target.pathname || visited.searchParams.get("status") !== "success") return;
          const state = await chrome.storage.local.get(CHECKOUT_STARTED);
          if (typeof state[CHECKOUT_STARTED] !== "number" || Date.now() - state[CHECKOUT_STARTED] > CHECKOUT_MAX_AGE) return;
          await openOptionsTab();
          await resume();
        } catch { /* Ignore unrelated or unavailable tabs. */ }
      })();
    });
  }
  void resume();
}

export async function finishCheckoutSync(): Promise<void> {
  await chrome.storage.local.remove(CHECKOUT_STARTED);
}
