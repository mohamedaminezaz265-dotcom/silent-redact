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

const LEVELS: readonly { level: RiskLevel; label: string }[] = [
  { level: "L1", label: "L1 — Contact (Free)" },
  { level: "L2", label: "L2 — IDs & Health (Free)" },
  { level: "L3", label: "L3 — Payment cards (Luhn checked)" },
  { level: "L4", label: "L4 — API keys, private keys & secrets" },
];

const statusPill = document.getElementById("options-status-pill") as HTMLElement;
const pauseCheckbox = document.getElementById("pause-checkbox") as HTMLInputElement;
const proLicenseInput = document.getElementById("pro-license-input") as HTMLTextAreaElement;
const proAccessIndicator = document.getElementById("pro-access-indicator") as HTMLElement;
const tierPill = document.getElementById("options-tier-pill") as HTMLElement;
const languageSelect = document.getElementById("language-select") as HTMLSelectElement;
const policyGrid = document.getElementById("policy-grid") as HTMLElement;
const glossaryInput = document.getElementById("glossary-input") as HTMLTextAreaElement;
const saveBtn = document.getElementById("save-settings-btn") as HTMLButtonElement;
const saveFeedback = document.getElementById("save-feedback") as HTMLElement;
const historyCheckbox = document.getElementById("history-enabled-checkbox") as HTMLInputElement;
const clearHistoryBtn = document.getElementById("clear-history-btn") as HTMLButtonElement;
const historyBody = document.getElementById("history-body") as HTMLElement;
const coverageBody = document.getElementById("coverage-body") as HTMLElement;
const managedPolicyStatus = document.getElementById("managed-policy-status") as HTMLElement;

const levelSelects = new Map<RiskLevel, HTMLSelectElement>();
let savedLanguage: UserSettings["language"] = "en";
let savedHistoryEnabled = false;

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
    const tdLvl = document.createElement("td");
    tdLvl.textContent = entry.level;
    const tdMethod = document.createElement("td");
    tdMethod.textContent = entry.coverage;
    const tdLim = document.createElement("td");
    tdLim.textContent = entry.limitations.join(" ");
    tr.append(tdCat, tdLvl, tdMethod, tdLim);
    coverageBody.appendChild(tr);
  }
}

function renderPolicyControls(settings: UserSettings): void {
  policyGrid.innerHTML = "";
  levelSelects.clear();

  for (const { level, label } of LEVELS) {
    const wrapper = document.createElement("div");
    wrapper.className = "policy-item";
    const isProLevel = level === "L3" || level === "L4";
    if (isProLevel && !settings.proUnlocked) wrapper.classList.add("locked");

    const lbl = document.createElement("label");
    lbl.htmlFor = `policy-${level}`;
    lbl.textContent = label;

    const select = document.createElement("select");
    select.id = `policy-${level}`;
    select.disabled = isProLevel && !settings.proUnlocked;
    for (const optionValue of ["mask", "review", "block"] as const) {
      const opt = document.createElement("option");
      opt.value = optionValue;
      opt.textContent = optionValue.toUpperCase();
      select.appendChild(opt);
    }
    select.value = resolveAction(level, settings.actions[level]);
    select.addEventListener("change", markUnsaved);
    levelSelects.set(level, select);

    wrapper.append(lbl);
    if (isProLevel && !settings.proUnlocked) {
      const lock = document.createElement("span");
      lock.className = "pro-lock";
      lock.textContent = "PRO · LOCKED";
      wrapper.append(lock);
    }
    wrapper.append(select);
    policyGrid.appendChild(wrapper);
  }
}

function renderHistoryTable(entries: readonly ActivityEntry[]): void {
  historyBody.innerHTML = "";
  if (entries.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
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
      entry.level,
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
  statusPill.textContent = paused ? "L1–L2 paused · L3–L4 still masked" : "Protection active · L1–L4 floor";
}

async function init(): Promise<void> {
  for (const option of LANGUAGE_OPTIONS) {
    const item = document.createElement("option"); item.value = option.code; item.textContent = option.label; languageSelect.append(item);
  }
  renderCoverageTable();
  const [settings, history] = await Promise.all([
    loadUserSettings(),
    loadActivityHistory(),
  ]);
  pauseCheckbox.checked = settings.paused;
  savedLanguage = settings.language;
  savedHistoryEnabled = settings.historyEnabled;
  languageSelect.value = settings.language;
  applyTranslations(document.documentElement, settings.language);
  proLicenseInput.value = settings.proLicense;
  proAccessIndicator.textContent = settings.proUnlocked ? "PRO UNLOCKED · SIGNATURE VERIFIED" : "PRO LOCKED · LICENSE NOT VERIFIED";
  tierPill.textContent = settings.proUnlocked ? "PRO TIER" : "FREE TIER";
  historyCheckbox.checked = settings.historyEnabled;
  renderStatusPill(settings.paused);
  renderPolicyControls(settings);
  renderHistoryTable(history);
  glossaryInput.value = settings.glossary.join("\n");

  const managedRaw = await loadManagedPolicyRaw();
  managedPolicyStatus.textContent = managedRaw
    ? "Signed organization policy package detected in chrome.storage.managed."
    : "No organization policy installed (personal local-first mode).";
}

languageSelect.addEventListener("change", () => {
  languageSelect.disabled = true;
  void sendRuntimeMessage<UserSettings>({ type: "UPDATE_SETTINGS", settings: { language: languageSelect.value as UserSettings["language"] } }).then((res) => {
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
  const actions = {} as Record<RiskLevel, Action>;
  for (const { level } of LEVELS) {
    const select = levelSelects.get(level);
    actions[level] = resolveAction(level, (select?.value as Action) ?? "mask");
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
      renderStatusPill(res.data.paused);
      proAccessIndicator.textContent = res.data.proUnlocked ? "PRO UNLOCKED · SIGNATURE VERIFIED" : "PRO LOCKED · LICENSE NOT VERIFIED";
      tierPill.textContent = res.data.proUnlocked ? "PRO TIER" : "FREE TIER";
      renderPolicyControls(res.data);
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
