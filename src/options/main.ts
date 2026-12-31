import { COVERAGE_REGISTRY } from "../engine/coverageRegistry";
import { resolveAction, type Action } from "../engine/policyFloor";
import {
  clearActivityHistory,
  loadActivityHistory,
} from "../shared/activityHistory";
import type { ActivityEntry, RiskLevel, UserSettings } from "../shared/contracts";
import { sendRuntimeMessage } from "../shared/messaging";
import { loadManagedPolicyRaw, loadUserSettings } from "../shared/storage";
import { applyTranslations, LANGUAGE_OPTIONS } from "../shared/i18n";
import { startHostedCheckout, watchBillingRefresh } from "../shared/subscriptionFlow";
import {
  billingBadge,
  portalUrl,
  readCachedBillingDisplay,
  readBillingDisplay,
  type BillingDisplay,
} from "../shared/billingDisplay";

const RISK_LEVELS: readonly RiskLevel[] = ["L1", "L2", "L3", "L4"];
const ACTION_RANK: Record<Action, number> = { allow: 0, mask: 1, review: 2, block: 3 };
const statusPill = document.getElementById("options-status-pill") as HTMLElement;
const tierPill = document.getElementById("options-tier-pill") as HTMLElement;
const languageSelect = document.getElementById("language-select") as HTMLSelectElement;
const protectionActionSelect = document.getElementById("protection-action") as HTMLSelectElement;
const glossaryInput = document.getElementById("glossary-input") as HTMLTextAreaElement;
const saveBtn = document.getElementById("save-settings-btn") as HTMLButtonElement;
const saveFeedback = document.getElementById("save-feedback") as HTMLElement;
const historyCheckbox = document.getElementById("history-enabled-checkbox") as HTMLInputElement;
const clearHistoryBtn = document.getElementById("clear-history-btn") as HTMLButtonElement;
const historyBody = document.getElementById("history-body") as HTMLElement;
const coverageBody = document.getElementById("coverage-body") as HTMLElement;
const managedPolicyStatus = document.getElementById("managed-policy-status") as HTMLElement;
const accountPlanBadge = document.getElementById("account-plan-badge") as HTMLElement;
const accountFeedback = document.getElementById("account-feedback") as HTMLElement;

let savedLanguage: UserSettings["language"] = "en";
let savedHistoryEnabled = false;
let latestBilling: BillingDisplay = { status: "none" };
let billingRenderVersion = 0;

function formatBillingStatusText(billing: BillingDisplay): string {
  switch (billing.status) {
    case "trialing":
      return "Plan · FREE TRIAL · 7D (auto-renews unless canceled in customer portal)";
    case "active":
      return "Plan · PRO (active subscription — auto-renews monthly)";
    case "canceled":
      return "Plan · FREE (subscription canceled)";
    case "past_due":
      return "Plan · FREE (payment past due — please renew to restore Pro)";
    default:
      return "Plan · FREE (7-day trial available via hosted checkout)";
  }
}

function updateTierPill(): void {
  accountPlanBadge.textContent =
    latestBilling.status === "active"
      ? "Pro"
      : latestBilling.status === "trialing"
        ? "Trial"
        : "Free";
  tierPill.textContent = billingBadge(latestBilling.status);
}

async function syncAccountFromStorage(): Promise<void> {
  const emailEl = document.getElementById("account-email");
  const all = await chrome.storage.local.get(null);

  const auth = all.auth as { email?: string } | undefined;
  const session = all.session as { user?: { email?: string } } | undefined;
  const supabaseSession = all.supabaseSession as { user?: { email?: string } } | undefined;

  const email =
    (typeof all.userEmail === "string" && all.userEmail) ||
    (typeof all.email === "string" && all.email) ||
    auth?.email ||
    session?.user?.email ||
    supabaseSession?.user?.email ||
    null;

  if (emailEl && typeof email === "string" && email.length > 0) {
    emailEl.textContent = email;
  } else if (emailEl) {
    emailEl.textContent = "Not signed in";
  }
  const signIn = document.getElementById("google-sign-in");
  if (signIn) signIn.hidden = Boolean(email);
}

async function renderBilling(cachedOnly = false): Promise<void> {
  const version = ++billingRenderVersion;
  const status = document.getElementById("billing-status") as HTMLElement;
  const help = document.getElementById("billing-help") as HTMLElement;
  const checkout = document.getElementById("billing-checkout") as HTMLButtonElement;
  const portal = document.getElementById("billing-portal") as HTMLAnchorElement;

  const setLink = (link: HTMLAnchorElement, url: string | undefined): void => {
    if (url) {
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.removeAttribute("aria-disabled");
      link.removeAttribute("tabindex");
    } else {
      link.removeAttribute("href");
      link.removeAttribute("target");
      link.removeAttribute("rel");
      link.setAttribute("aria-disabled", "true");
      link.setAttribute("tabindex", "-1");
    }
  };

  const billing = await (cachedOnly ? readCachedBillingDisplay() : readBillingDisplay())
    .catch((): BillingDisplay => ({ status: "none" }));
  if (version !== billingRenderVersion) return;
  latestBilling = billing;

  if (latestBilling.status === "none") {
    const all = await chrome.storage.local.get(null);
    const billingObj = all.billing as { status?: string } | undefined;
    const subObj = all.subscription as { status?: string } | undefined;
    const localSubStatus =
      billingObj?.status || subObj?.status || all.subscriptionStatus;
    if (localSubStatus === "active" || localSubStatus === "trialing") {
      latestBilling = { status: localSubStatus };
    }
  }

  status.textContent = formatBillingStatusText(latestBilling);

  const isActive = latestBilling.status === "active";
  const isTrial = latestBilling.status === "trialing";
  const canStartTrial = !isActive && !isTrial;
  const isPortalEligible = isActive || isTrial || latestBilling.status === "past_due";
  const portalLink = isPortalEligible ? portalUrl(latestBilling) : undefined;
  setLink(portal, portalLink);
  portal.hidden = !isPortalEligible;
  checkout.hidden = !canStartTrial;
  checkout.textContent = latestBilling.status === "past_due" ? "Renew subscription" : "Start 7-day trial";
  (document.getElementById("billing-intro") as HTMLElement).hidden = isActive || isTrial;
  (document.getElementById("billing-renewal") as HTMLElement).hidden = !isActive && !isTrial;
  const period = document.getElementById("billing-period") as HTMLElement;
  const end = latestBilling.currentPeriodEnd ? new Date(latestBilling.currentPeriodEnd) : null;
  const hasEnd = Boolean((isActive || isTrial) && end && !Number.isNaN(end.getTime()));
  period.hidden = !hasEnd;
  period.textContent = hasEnd && end ? `Next renewal · ${end.toLocaleDateString()}` : "";
  updateTierPill();

  const notes: string[] = [];
  if (isPortalEligible && !portalLink) {
    notes.push("Customer portal is not configured yet.");
  }
  help.textContent = notes.join(" ");
}

function handleGoogleSignIn(): void {
  const welcomeUrl = chrome.runtime.getURL("dist/welcome.html");
  void chrome.tabs.create({ url: welcomeUrl });
  accountFeedback.textContent = "Opened Google sign-in page.";
}

function handleBillingPlaceholder(event: MouseEvent, message: string): void {
  const link = event.currentTarget as HTMLAnchorElement;
  if (link.getAttribute("aria-disabled") === "true" || !link.getAttribute("href")) {
    event.preventDefault();
    accountFeedback.textContent = message;
  }
}

async function handleBillingCheckout(): Promise<void> {
  const button = document.getElementById("billing-checkout") as HTMLButtonElement;
  const help = document.getElementById("billing-help") as HTMLElement;
  button.disabled = true;
  help.textContent = "Opening checkout…";
  try {
    await startHostedCheckout();
    help.textContent = "Checkout opened. Your plan will sync automatically.";
  } catch (error) {
    help.textContent = error instanceof Error ? error.message : "Could not open checkout. Please try again.";
  } finally { button.disabled = false; }
}

function handleBillingPortal(event: MouseEvent): void {
  handleBillingPlaceholder(event, "Billing portal is not connected yet.");
}

document.getElementById("google-sign-in")?.addEventListener("click", handleGoogleSignIn);
document.getElementById("billing-checkout")?.addEventListener("click", () => void handleBillingCheckout());
document.getElementById("billing-portal")?.addEventListener("click", handleBillingPortal);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.auth || changes.userEmail || changes.session || changes.supabaseSession || changes.email) {
    void syncAccountFromStorage();
    void renderBilling();
  } else if (changes.billing || changes.subscription || changes.subscriptionStatus) {
    void renderBilling(true);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "SETTINGS_UPDATED") {
    void loadUserSettings().then((settings) => renderStatusPill(settings.paused));
  }
});

watchBillingRefresh(() => renderBilling(), true);
document.getElementById("auto-renew-toggle")?.addEventListener("change", (event) => {
  const toggle = event.currentTarget as HTMLInputElement;
  (document.getElementById("renewal-note") as HTMLElement).hidden = toggle.checked;
});

function showSaveError(message: string): void {
  saveBtn.dataset.state = "error";
  saveFeedback.dataset.state = "error";
  saveFeedback.textContent = message;
}

function markUnsaved(): void {
  saveBtn.dataset.state = "unsaved";
  saveFeedback.dataset.state = "unsaved";
  saveFeedback.textContent = "Unsaved changes";
}

function renderCoverageTable(): void {
  coverageBody.innerHTML = "";
  for (const entry of COVERAGE_REGISTRY) {
    const tr = document.createElement("tr");
    const tdCat = document.createElement("td");
    tdCat.textContent = entry.category;
    const tdMethod = document.createElement("td");
    tdMethod.textContent = entry.coverage;
    const tdLim = document.createElement("td");
    tdLim.textContent = entry.limitations.join(" ");
    tr.append(tdCat, tdMethod, tdLim);
    coverageBody.appendChild(tr);
  }
}

function resolveUnifiedAction(settings: UserSettings): Action {
  let strongest: Action = "mask";
  for (const level of RISK_LEVELS) {
    const resolved = resolveAction(level, settings.actions[level]);
    if (ACTION_RANK[resolved] > ACTION_RANK[strongest]) {
      strongest = resolved;
    }
  }
  return strongest;
}

function renderPolicyControl(settings: UserSettings): void {
  protectionActionSelect.value = resolveUnifiedAction(settings);
}

function renderHistoryTable(entries: readonly ActivityEntry[]): void {
  historyBody.innerHTML = "";
  if (entries.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.textContent = "No activity recorded in the last 7 days.";
    tr.appendChild(td);
    historyBody.appendChild(tr);
    return;
  }

  for (const entry of entries) {
    const tr = document.createElement("tr");
    const cells = [
      new Date(entry.timestamp).toLocaleString(),
      entry.source,
      entry.category,
      String(entry.count),
      entry.action.toUpperCase(),
      entry.coverageState,
    ];
    for (const value of cells) {
      const td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    }
    historyBody.appendChild(tr);
  }
}

function renderStatusPill(paused: boolean): void {
  statusPill.classList.toggle("paused", paused);
  statusPill.textContent = paused
    ? "Standard masking paused · high-risk masking active"
    : "Protection active";
}

async function init(): Promise<void> {
  for (const option of LANGUAGE_OPTIONS) {
    const item = document.createElement("option");
    item.value = option.code;
    item.textContent = option.label;
    languageSelect.append(item);
  }
  renderCoverageTable();
  const [settings, history] = await Promise.all([
    loadUserSettings(),
    loadActivityHistory(),
    syncAccountFromStorage(),
  ]);
  savedLanguage = settings.language;
  savedHistoryEnabled = settings.historyEnabled;
  languageSelect.value = settings.language;
  applyTranslations(document.documentElement, settings.language);
  updateTierPill();
  historyCheckbox.checked = settings.historyEnabled;
  renderStatusPill(settings.paused);
  renderPolicyControl(settings);
  renderHistoryTable(history);
  glossaryInput.value = settings.glossary.join("\n");

  const managedRaw = await loadManagedPolicyRaw();
  managedPolicyStatus.textContent = managedRaw
    ? "Signed organization policy package detected in chrome.storage.managed."
    : "No organization policy installed (personal local-first mode).";
}

languageSelect.addEventListener("change", () => {
  languageSelect.disabled = true;
  void sendRuntimeMessage<UserSettings>({
    type: "UPDATE_SETTINGS",
    settings: { language: languageSelect.value as UserSettings["language"] },
  })
    .then((res) => {
      if (res.ok) {
        savedLanguage = res.data.language;
        languageSelect.value = savedLanguage;
        applyTranslations(document.documentElement, res.data.language);
        saveFeedback.textContent = "Language saved locally.";
        saveFeedback.dataset.state = "saved";
        saveBtn.dataset.state = "saved";
      } else {
        languageSelect.value = savedLanguage;
        showSaveError("Could not save language. Previous selection restored.");
      }
    })
    .finally(() => {
      languageSelect.disabled = false;
    });
});

glossaryInput.addEventListener("input", markUnsaved);
protectionActionSelect.addEventListener("change", markUnsaved);

historyCheckbox.addEventListener("change", () => {
  historyCheckbox.disabled = true;
  void sendRuntimeMessage<UserSettings>({
    type: "UPDATE_SETTINGS",
    settings: { historyEnabled: historyCheckbox.checked },
  })
    .then((res) => {
      if (res.ok) {
        savedHistoryEnabled = res.data.historyEnabled;
        historyCheckbox.checked = savedHistoryEnabled;
        saveFeedback.dataset.state = "saved";
        saveFeedback.textContent = "History setting saved locally.";
      } else {
        historyCheckbox.checked = savedHistoryEnabled;
        showSaveError("Could not save history setting. Previous selection restored.");
      }
    })
    .finally(() => {
      historyCheckbox.disabled = false;
    });
});

clearHistoryBtn.addEventListener("click", () => {
  clearHistoryBtn.disabled = true;
  void clearActivityHistory()
    .then(() => {
      renderHistoryTable([]);
      saveFeedback.dataset.state = "saved";
      saveFeedback.textContent = "History cleared locally.";
    })
    .catch(() => {
      showSaveError("Could not clear history. Please try again.");
    })
    .finally(() => {
      clearHistoryBtn.disabled = false;
    });
});

saveBtn.addEventListener("click", () => {
  saveBtn.dataset.state = "saving";
  saveFeedback.dataset.state = "saving";
  saveFeedback.textContent = "Saving locally…";
  const selectedAction = (protectionActionSelect.value as Action) || "mask";
  const actions = {} as Record<RiskLevel, Action>;
  for (const level of RISK_LEVELS) {
    actions[level] = resolveAction(level, selectedAction);
  }
  const glossary = glossaryInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 2);

  void sendRuntimeMessage<UserSettings>({
    type: "UPDATE_SETTINGS",
    settings: {
      actions,
      glossary,
      historyEnabled: historyCheckbox.checked,
    },
  }).then((res) => {
    if (res.ok) {
      renderStatusPill(res.data.paused);
      updateTierPill();
      renderPolicyControl(res.data);
      saveBtn.dataset.state = "saved";
      saveFeedback.dataset.state = "saved";
      saveFeedback.textContent = "Settings saved locally.";
    } else {
      saveBtn.dataset.state = "error";
      saveFeedback.dataset.state = "error";
      saveFeedback.textContent = res.error;
    }
  });
});

void init();
