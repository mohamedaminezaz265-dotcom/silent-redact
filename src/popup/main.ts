import type { ActiveSessionContext, EntityType, PolicyAction, RiskLevel, UserSettings, VaultSummary } from "../shared/contracts";
import { sendRuntimeMessage } from "../shared/messaging";
import { applyTranslations, translate } from "../shared/i18n";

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
const categories: readonly EntityType[] = ["EMAIL", "API_KEY", "PHONE", "GOV_ID", "HEALTH_DATA", "CARD", "SECRET", "PRIVATE_KEY"];
let currentPaused = false;
let savedMaskOnSend = true;
let savedAutoRehydrate = true;
let currentSettings: UserSettings | null = null;
const levelCheckboxes = ["L1", "L2"] as const;
const proLevels = ["L3", "L4"] as const;
const tierBadge = $("tier-badge");
const levelSummary = $("level-summary");
const levelDetail = $("level-detail");
const levelDetailCopy = $("level-detail-copy");
const levelDetailTitle = $("level-detail-title");
const levelProgression = $("level-progression");
const levelPrivacyBenefit = $("level-privacy-benefit");
const levelActionFloor = $("level-action-floor");

function renderLevels(): void {
  if (!currentSettings) return;
  (document.getElementById("all-access-banner") as HTMLElement).hidden = currentSettings.proUnlocked;
  levelActionFloor.textContent = `${translate(currentSettings.language, "actions")} · ${translate(currentSettings.language, "floor")}`;
  tierBadge.textContent = currentSettings.proUnlocked ? "ALL-ACCESS ACTIVE" : "ALL-ACCESS AVAILABLE";
  for (const level of levelCheckboxes) {
    const input = $(`level-${level}`) as HTMLInputElement;
    const row = $(`level-control-${level}`);
    input.checked = !currentPaused && savedMaskOnSend && currentSettings.enabledLevels[level];
    input.disabled = currentPaused;
    row.classList.toggle("is-active", input.checked);
  }
  for (const level of proLevels) {
    const lockButton = $(`level-${level}`) as HTMLButtonElement;
    const select = $(`action-${level}`) as HTMLSelectElement;
    const row = $(`level-control-${level}`);
    lockButton.querySelector(".level-lock")!.textContent = currentSettings.proUnlocked ? "" : "PRO";
    select.hidden = !currentSettings.proUnlocked;
    select.disabled = !currentSettings.proUnlocked;
    select.value = currentSettings.actions[level];
    row.classList.toggle("is-active", currentSettings.proUnlocked);
  }
  const active: string[] = [];
  if (!currentPaused && savedMaskOnSend) {
    for (const level of levelCheckboxes) if (currentSettings.enabledLevels[level]) active.push(level);
  }
  if (currentSettings.proUnlocked) active.push("L3", "L4");
  levelSummary.textContent = active.length ? `${active.join("–")} ACTIVE` : "NO LEVELS ACTIVE";
  protectionStatusLabel.textContent = currentPaused ? "L1/L2 PAUSED" : `${active.length ? active.join("–") : "NO LEVELS"} ACTIVE`;
  protectionPill.classList.toggle("is-paused", currentPaused || active.length === 0);
}

async function saveLevelSettings(patch: Partial<UserSettings>): Promise<void> {
  settingsStatus.textContent = "Saving locally…";
  const response = await sendRuntimeMessage<UserSettings>({ type: "UPDATE_SETTINGS", settings: patch });
  if (response.ok) {
    currentSettings = response.data;
    renderLevels();
    settingsStatus.textContent = "Saved on this device";
  } else {
    settingsStatus.textContent = "Could not save setting";
    await refreshState();
  }
}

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
  renderLevels();
}

function renderVault(summary: VaultSummary): void {
  tokenTotal.textContent = String(summary.totalTokens);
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
  const response = await sendRuntimeMessage<VaultSummary>({ type: "GET_VAULT_SUMMARY" });
  if (response.ok) {
    renderVault(response.data);
    vaultStatus.textContent = "Counts only · never stores values here";
  } else {
    renderVault({ totalTokens: 0, byCategory: {} });
    vaultStatus.textContent = "Vault summary unavailable";
  }
}

async function refreshState(): Promise<void> {
  const response = await sendRuntimeMessage<ActiveSessionContext>({ type: "GET_ACTIVE_SESSION_CONTEXT" });
  if (!response.ok) {
    vaultStatus.textContent = "Active tab unavailable";
    return;
  }
  savedMaskOnSend = response.data.settings.maskOnSend;
  savedAutoRehydrate = response.data.settings.autoRehydrate;
  currentPaused = response.data.settings.paused;
  currentSettings = response.data.settings;
  applyTranslations(document.documentElement, currentSettings.language);
  renderToggleStates();
  const site = response.data.hostname;
  vaultStatus.textContent = site ? `${site} · local session` : "No active page";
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
  maskToggle.disabled = false;
  rehydrateToggle.disabled = false;
}

maskToggle.addEventListener("change", () => { savedMaskOnSend = maskToggle.checked; renderToggleStates(); void saveToggle("maskOnSend", savedMaskOnSend); });
rehydrateToggle.addEventListener("change", () => { savedAutoRehydrate = rehydrateToggle.checked; renderToggleStates(); void saveToggle("autoRehydrate", savedAutoRehydrate); });

for (const level of levelCheckboxes) {
  ($(`level-${level}`) as HTMLInputElement).addEventListener("change", (event) => {
    if (!currentSettings) return;
    const enabledLevels = { ...currentSettings.enabledLevels, [level]: (event.currentTarget as HTMLInputElement).checked };
    void saveLevelSettings({ enabledLevels });
  });
}

for (const level of proLevels) {
  $(`level-${level}`).addEventListener("click", () => {
    if (currentSettings?.proUnlocked) return;
    levelDetailTitle.textContent = `${level} · ${translate(currentSettings?.language ?? "en", "proLocked")}`;
    levelProgression.hidden = level !== "L4";
    levelPrivacyBenefit.hidden = level !== "L4";
    if (level === "L4") {
      levelProgression.textContent = translate(currentSettings?.language ?? "en", "freePro");
      levelPrivacyBenefit.textContent = translate(currentSettings?.language ?? "en", "privacy");
    }
    levelDetailCopy.textContent = level === "L3"
      ? translate(currentSettings?.language ?? "en", "l3desc")
      : translate(currentSettings?.language ?? "en", "l4desc");
    if (currentSettings) levelActionFloor.textContent = `${translate(currentSettings.language, "actions")} · ${translate(currentSettings.language, "floor")}`;
    levelDetail.hidden = false;
  });
  ($(`action-${level}`) as HTMLSelectElement).addEventListener("change", (event) => {
    if (!currentSettings) return;
    const actions = { ...currentSettings.actions, [level]: (event.currentTarget as HTMLSelectElement).value as PolicyAction };
    void saveLevelSettings({ actions });
  });
}

$("level-options").addEventListener("click", () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL("dist/options.html#pro-access") });
});

(document.getElementById("all-access-link") as HTMLAnchorElement).href =
  chrome.runtime.getURL("dist/options.html#pro-access");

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
  vaultStatus.textContent = response.ok && response.data.cleared ? "Session vault cleared" : "No active supported tab to clear";
  clearButton.disabled = false;
});

for (const id of ["options-top", "options-bottom"]) {
  $(id).addEventListener("click", () => void chrome.runtime.openOptionsPage());
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "SETTINGS_UPDATED") void refreshState();
});

void refreshState();
