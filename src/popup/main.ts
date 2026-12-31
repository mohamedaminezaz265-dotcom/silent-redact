import type { ActiveSessionContext, EntityType, VaultSummary } from "../shared/contracts";
import { sendRuntimeMessage } from "../shared/messaging";
import { applyTranslations } from "../shared/i18n";
import { billingBadge, billingFooterLabel, readBillingDisplay, readCachedBillingDisplay } from "../shared/billingDisplay";
import { DEFAULT_USER_SETTINGS, loadUserSettings } from "../shared/storage";
import { openOptionsTab, watchBillingRefresh } from "../shared/subscriptionFlow";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const maskToggle = $("mask-toggle") as HTMLInputElement;
const rehydrateToggle = $("rehydrate-toggle") as HTMLInputElement;
const masterToggle = $("master-toggle") as HTMLInputElement;
const maskState = $("mask-state");
const rehydrateState = $("rehydrate-state");
const masterState = $("master-state");
const pausedControlsNote = $("paused-controls-note");
const protectionPill = $("protection-pill");
const protectionStatusLabel = $("protection-status-label");
const tokenTotal = $("token-total");
const categoryList = $("category-list");
const vaultStatus = $("vault-status");
const settingsStatus = $("settings-status");
const clearButton = $("clear-vault") as HTMLButtonElement;
const tierBadge = $("tier-badge");
const categories: readonly EntityType[] = ["EMAIL", "API_KEY", "PHONE", "GOV_ID", "HEALTH_DATA", "CARD", "SECRET", "PRIVATE_KEY"];
let currentPaused = false;
let savedMaskOnSend = true;
let savedAutoRehydrate = true;
let billingRenderVersion = 0;

async function renderBillingLink(cachedOnly = false): Promise<void> {
  const version = ++billingRenderVersion;
  const link = $("billing-link");
  try {
    const billing = await (cachedOnly ? readCachedBillingDisplay() : readBillingDisplay());
    if (version !== billingRenderVersion) return;
    tierBadge.textContent = billingBadge(billing.status);
    tierBadge.dataset.status = billing.status;
    link.textContent = billingFooterLabel(billing.status);
  } catch {
    if (version !== billingRenderVersion) return;
    tierBadge.textContent = "FREE";
    tierBadge.dataset.status = "none";
    link.textContent = "7-day trial & billing";
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.auth || changes.userEmail || changes.session || changes.supabaseSession || changes.email) {
    void renderBillingLink();
  } else if (changes.billing) {
    void renderBillingLink(true);
  }
});

watchBillingRefresh(() => renderBillingLink());

function renderToggleStates(): void {
  masterToggle.checked = !currentPaused;
  masterState.textContent = currentPaused ? "OFF" : "ON";
  masterState.classList.toggle("is-off", currentPaused);
  masterToggle.closest(".control-row")?.classList.toggle("is-off", currentPaused);
  maskToggle.checked = !currentPaused && savedMaskOnSend;
  rehydrateToggle.checked = !currentPaused && savedAutoRehydrate;
  maskToggle.disabled = currentPaused;
  rehydrateToggle.disabled = currentPaused;
  maskToggle.closest(".control-row")?.classList.toggle("is-paused-disabled", currentPaused);
  rehydrateToggle.closest(".control-row")?.classList.toggle("is-paused-disabled", currentPaused);
  pausedControlsNote.hidden = !currentPaused;
  maskState.textContent = maskToggle.checked ? "ON" : "OFF";
  rehydrateState.textContent = rehydrateToggle.checked ? "ON" : "OFF";
  maskState.classList.toggle("is-off", !maskToggle.checked);
  rehydrateState.classList.toggle("is-off", !rehydrateToggle.checked);
  maskToggle.closest(".control-row")?.classList.toggle("is-off", !maskToggle.checked);
  rehydrateToggle.closest(".control-row")?.classList.toggle("is-off", !rehydrateToggle.checked);
  protectionStatusLabel.textContent = currentPaused ? "Protection paused" : "Protection on";
  protectionPill.classList.toggle("is-paused", currentPaused);
}

function renderVault(summary: VaultSummary): void {
  tokenTotal.textContent = String(summary.totalTokens);
  clearButton.disabled = summary.totalTokens === 0;
  categoryList.replaceChildren();
  for (const category of categories) {
    const count = summary.byCategory[category] ?? 0;
    if (!count) continue;
    const pill = document.createElement("span");
    pill.className = "category-pill";
    pill.textContent = `${category} · ${count}`;
    categoryList.append(pill);
  }
  if (!categoryList.childElementCount) {
    const empty = document.createElement("span");
    empty.className = "empty-summary";
    empty.textContent = "No active tokens";
    categoryList.append(empty);
  }
}

async function refreshVault(): Promise<void> {
  try {
    const response = await sendRuntimeMessage<VaultSummary>({ type: "GET_VAULT_SUMMARY" });
    if (response.ok) {
      renderVault(response.data);
      vaultStatus.textContent = "Counts only · never stores values here";
    } else {
      renderVault({ totalTokens: 0, byCategory: {} });
      vaultStatus.textContent = "Counts only · never stores values here";
    }
  } catch {
    renderVault({ totalTokens: 0, byCategory: {} });
    vaultStatus.textContent = "Counts only · never stores values here";
  }
}

async function refreshState(): Promise<void> {
  try {
    const response = await sendRuntimeMessage<ActiveSessionContext>({ type: "GET_ACTIVE_SESSION_CONTEXT" });
    if (response.ok) {
      savedMaskOnSend = response.data.settings.maskOnSend;
      savedAutoRehydrate = response.data.settings.autoRehydrate;
      currentPaused = response.data.settings.paused;
      applyTranslations(document.documentElement, response.data.settings.language);
      renderToggleStates();
      await refreshVault();
      return;
    }
  } catch {
    // Fall back to local storage settings below.
  }

  try {
    const localSettings = await loadUserSettings();
    savedMaskOnSend = localSettings.maskOnSend;
    savedAutoRehydrate = localSettings.autoRehydrate;
    currentPaused = localSettings.paused;
    applyTranslations(document.documentElement, localSettings.language);
  } catch {
    savedMaskOnSend = DEFAULT_USER_SETTINGS.maskOnSend;
    savedAutoRehydrate = DEFAULT_USER_SETTINGS.autoRehydrate;
    currentPaused = DEFAULT_USER_SETTINGS.paused;
  }
  renderToggleStates();
  await refreshVault();
}

async function saveToggle(key: "maskOnSend" | "autoRehydrate", value: boolean): Promise<void> {
  maskToggle.disabled = true;
  rehydrateToggle.disabled = true;
  settingsStatus.textContent = "Saving locally…";
  const response = await sendRuntimeMessage({ type: "UPDATE_SETTINGS", settings: { [key]: value } });
  if (!response.ok) {
    settingsStatus.textContent = "Could not save setting";
    await refreshState();
  } else {
    settingsStatus.textContent = "Saved on this device";
  }
  maskToggle.disabled = currentPaused;
  rehydrateToggle.disabled = currentPaused;
}

maskToggle.addEventListener("change", () => { savedMaskOnSend = maskToggle.checked; renderToggleStates(); void saveToggle("maskOnSend", savedMaskOnSend); });
rehydrateToggle.addEventListener("change", () => { savedAutoRehydrate = rehydrateToggle.checked; renderToggleStates(); void saveToggle("autoRehydrate", savedAutoRehydrate); });

masterToggle.addEventListener("change", async () => {
  masterToggle.disabled = true;
  settingsStatus.textContent = "Saving locally…";
  const response = await sendRuntimeMessage({ type: "SET_PAUSED", paused: !masterToggle.checked });
  if (response.ok) {
    currentPaused = !masterToggle.checked;
    renderToggleStates();
    settingsStatus.textContent = currentPaused ? "Protection paused · high-risk floor remains" : "Protection active on this device";
  } else {
    settingsStatus.textContent = "Could not save setting";
    await refreshState();
  }
  masterToggle.disabled = false;
});

clearButton.addEventListener("click", async () => {
  clearButton.disabled = true;
  vaultStatus.textContent = "Clearing local vault…";
  const response = await sendRuntimeMessage<{ cleared: boolean }>({ type: "CLEAR_VAULT" });
  await refreshVault();
  vaultStatus.textContent = response.ok && response.data.cleared ? "Session vault cleared" : "Counts only · never stores values here";
});

$("options-top").addEventListener("click", () => void openOptionsTab());

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "SETTINGS_UPDATED") void refreshState();
});

renderToggleStates();
renderVault({ totalTokens: 0, byCategory: {} });
void refreshState();
