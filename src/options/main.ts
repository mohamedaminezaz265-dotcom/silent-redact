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
import { billingBadge, checkoutUrl, portalUrl, readBillingDisplay, type BillingDisplay } from "../shared/billingDisplay";

const RISK_LEVELS: readonly RiskLevel[] = ["L1", "L2", "L3", "L4"];
const ACTION_RANK: Record<Action, number> = { allow: 0, mask: 1, review: 2, block: 3 };

const statusPill = document.getElementById("options-status-pill") as HTMLElement;
const pauseCheckbox = document.getElementById("pause-checkbox") as HTMLInputElement;
const proLicenseInput = document.getElementById("pro-license-input") as HTMLTextAreaElement;
const proAccessIndicator = document.getElementById("pro-access-indicator") as HTMLElement;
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

let savedLanguage: UserSettings["language"] = "en";
let savedHistoryEnabled = false;
let latestBilling: BillingDisplay = { status: "none" };
let latestProUnlocked = false;

function formatBillingStatusText(billing: BillingDisplay): string {
  switch (billing.status) {
    case "trialing":
      return "Plan · FREE TRIAL · 7D (auto-renews unless canceled in customer portal)";
    case "active":
      return "Plan · PRO (active subscription)";
    case "canceled":
      return "Plan · FREE (subscription canceled)";
    case "past_due":
      return "Plan · FREE (payment past due — manage in customer portal)";
    default:
      return "Plan · FREE (7-day trial available via hosted checkout)";
  }
}

function updateTierPill(): void {
  if (latestBilling.status === "active" || latestBilling.status === "trialing") {
    tierPill.textContent = billingBadge(latestBilling.status);
  } else if (latestProUnlocked) {
    tierPill.textContent = "PRO";
  } else {
    tierPill.textContent = billingBadge(latestBilling.status);
  }
}

function updateLicenseIndicator(settings: Pick<UserSettings, "proUnlocked" | "proLicense">): void {
  if (settings.proUnlocked) {
    proAccessIndicator.textContent = "Offline Pro license active";
  } else if (settings.proLicense.trim().length > 0) {
    proAccessIndicator.textContent = "Invalid or expired license";
  } else {
    proAccessIndicator.textContent = "No offline license active";
  }
}

async function renderBilling(): Promise<void> {
  const status = document.getElementById("billing-status") as HTMLElement;
  const help = document.getElementById("billing-help") as HTMLElement;
  const checkout = document.getElementById("billing-checkout") as HTMLAnchorElement;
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
  const hasCheckoutEnv =
    typeof import.meta.env.VITE_BILLING_CHECKOUT_URL === "string" &&
    import.meta.env.VITE_BILLING_CHECKOUT_URL.trim().length > 0;
  const hasPortalEnv =
    typeof import.meta.env.VITE_BILLING_PORTAL_URL === "string" &&
    import.meta.env.VITE_BILLING_PORTAL_URL.trim().length > 0;

  try {
    latestBilling = await readBillingDisplay();
  } catch {
    latestBilling = { status: "none" };
  }

  updateTierPill();
  status.textContent = formatBillingStatusText(latestBilling);

  const canStartTrial = latestBilling.status === "none" || latestBilling.status === "canceled";
  const checkoutLink = canStartTrial && hasCheckoutEnv ? checkoutUrl() : undefined;
  const isPortalEligible = latestBilling.status === "active";
  const portalLink = isPortalEligible && hasPortalEnv ? portalUrl(latestBilling) : undefined;

  setLink(checkout, checkoutLink);
  setLink(portal, portalLink);
  checkout.hidden = !canStartTrial;

  const notes: string[] = [];
  if (canStartTrial && !checkoutLink) {
    notes.push("Hosted checkout is not configured yet. Start 7-day trial is disabled.");
  }
  if (!isPortalEligible) {
    notes.push("Billing portal is available only with an active Pro subscription.");
  } else if (!portalLink) {
    notes.push("Customer portal is not configured yet.");
  }
  help.textContent = notes.join(" ");
}

for (const linkId of ["billing-checkout", "billing-portal"] as const) {
  const link = document.getElementById(linkId);
  link?.addEventListener("click", (event) => {
    if (link.getAttribute("aria-disabled") === "true" || !link.getAttribute("href")) {
      event.preventDefault();
    }
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.billing) void renderBilling();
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
  statusPill.textContent = paused ? "Standard masking paused · high-risk masking active" : "Protection active";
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
    renderBilling(),
  ]);
  pauseCheckbox.checked = settings.paused;
  savedLanguage = settings.language;
  savedHistoryEnabled = settings.historyEnabled;
  latestProUnlocked = settings.proUnlocked;
  languageSelect.value = settings.language;
  applyTranslations(document.documentElement, settings.language);
  proLicenseInput.value = settings.proLicense;
  updateLicenseIndicator(settings);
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
  }).then((res) => {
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
  }).finally(() => { languageSelect.disabled = false; });
});

for (const input of [pauseCheckbox, proLicenseInput, glossaryInput]) input.addEventListener("input", markUnsaved);
pauseCheckbox.addEventListener("change", markUnsaved);
protectionActionSelect.addEventListener("change", markUnsaved);

historyCheckbox.addEventListener("change", () => {
  historyCheckbox.disabled = true;
  void sendRuntimeMessage<UserSettings>({
    type: "UPDATE_SETTINGS",
    settings: { historyEnabled: historyCheckbox.checked },
  }).then((res) => {
    if (res.ok) {
      savedHistoryEnabled = res.data.historyEnabled;
      historyCheckbox.checked = savedHistoryEnabled;
      saveFeedback.dataset.state = "saved";
      saveFeedback.textContent = "History setting saved locally.";
    } else {
      historyCheckbox.checked = savedHistoryEnabled;
      showSaveError("Could not save history setting. Previous selection restored.");
    }
  }).finally(() => { historyCheckbox.disabled = false; });
});

clearHistoryBtn.addEventListener("click", () => {
  clearHistoryBtn.disabled = true;
  void clearActivityHistory().then(() => {
    renderHistoryTable([]);
    saveFeedback.dataset.state = "saved";
    saveFeedback.textContent = "History cleared locally.";
  }).catch(() => {
    showSaveError("Could not clear history. Please try again.");
  }).finally(() => { clearHistoryBtn.disabled = false; });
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
      paused: pauseCheckbox.checked,
      proLicense: proLicenseInput.value.trim(),
      actions,
      glossary,
      historyEnabled: historyCheckbox.checked,
    },
  }).then((res) => {
    if (res.ok) {
      latestProUnlocked = res.data.proUnlocked;
      renderStatusPill(res.data.paused);
      updateLicenseIndicator(res.data);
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
