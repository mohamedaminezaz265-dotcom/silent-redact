import { getGoogleOAuthUrl } from "../shared/supabase-auth";
import { startHostedCheckout } from "../shared/subscriptionFlow";

const feedback = document.getElementById("welcome-feedback") as HTMLElement;
const intro = document.getElementById("welcome-intro") as HTMLElement;
const trial = document.getElementById("welcome-trial") as HTMLElement;
const trialTitle = document.getElementById("trial-title") as HTMLElement;
const googleBtn = document.getElementById("google-sign-in") as HTMLButtonElement | null;
const startTrialBtn = document.getElementById("start-trial") as HTMLButtonElement | null;


function decodeJwtPayload(token: string): { email?: string; sub?: string; exp?: number } {
  try {
    const part = token.split(".")[1] || "";
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as { email?: string; sub?: string; exp?: number };
  } catch {
    return {};
  }
}

async function getStoredEmail(): Promise<string> {
  const { userEmail } = await chrome.storage.local.get("userEmail");
  return typeof userEmail === "string" ? userEmail : "";
}

function showTrialView(email?: string): void {
  intro.hidden = true;
  trial.hidden = false;
  feedback.textContent = email ? `Signed in as ${email}` : "";
  trialTitle.focus();
}

function showIntroView(): void {
  intro.hidden = false;
  trial.hidden = true;
}

void getStoredEmail().then((email) => {
  if (email) showTrialView(email);
  else showIntroView();
}).catch(showIntroView);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.userEmail) return;
  const email = changes.userEmail.newValue;
  if (typeof email === "string" && email) showTrialView(email);
  else showIntroView();
});

googleBtn?.addEventListener("click", () => {
  feedback.textContent = "Opening Google sign-in...";
  const redirectUrl = chrome.identity.getRedirectURL("supabase-callback");
  const oauthUrl = getGoogleOAuthUrl(redirectUrl);

  chrome.identity.launchWebAuthFlow(
    { url: oauthUrl, interactive: true },
    (callbackUrl) => {
      if (chrome.runtime.lastError || !callbackUrl) {
        feedback.textContent =
          chrome.runtime.lastError?.message || "Google sign-in canceled.";
        return;
      }

      const parsed = new URL(callbackUrl);
      const hash = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
      const hashParams = new URLSearchParams(hash);
      const queryParams = parsed.searchParams;

      const token =
        hashParams.get("access_token") || queryParams.get("access_token") || "";
      const refreshToken =
        hashParams.get("refresh_token") || queryParams.get("refresh_token") || "";

      if (!token) {
        feedback.textContent = "No access token returned from Google.";
        return;
      }

      const payload = decodeJwtPayload(token);
      const email = (payload.email || "").trim().toLowerCase();
      const userId = payload.sub || "";
      const expiresAt = payload.exp ? payload.exp * 1000 : undefined;

      localStorage.setItem("sr_access_token", token);

      const authRecord = {
        email,
        userId,
        accessToken: token,
        refreshToken: refreshToken || undefined,
        expiresAt,
      };

      void chrome.storage.local.set(
        {
          userEmail: email,
          auth: authRecord,
        },
        () => {
          showTrialView(email || undefined);
        },
      );
    },
  );
});

startTrialBtn?.addEventListener("click", async () => {
  feedback.textContent = "Opening checkout...";
  if (startTrialBtn) startTrialBtn.disabled = true;
  try {
    await startHostedCheckout();
    feedback.textContent = "Checkout opened. Your plan will sync automatically.";
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : "Could not open checkout.";
  } finally { if (startTrialBtn) startTrialBtn.disabled = false; }
});
