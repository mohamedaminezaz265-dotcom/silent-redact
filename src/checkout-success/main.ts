import { openOptionsTab } from "../shared/subscriptionFlow";

const button = document.getElementById("open-settings") as HTMLButtonElement;
const instructions = document.getElementById("settings-instructions") as HTMLElement;
const feedback = document.getElementById("return-feedback") as HTMLElement;

if (typeof chrome !== "undefined" && chrome.runtime?.id && chrome.tabs) {
  button.addEventListener("click", () => {
    void openOptionsTab().catch(() => { feedback.textContent = "Could not open settings. Please open them from the extension menu."; });
  });
} else {
  instructions.hidden = false;
  button.addEventListener("click", () => {
    const url = new URL(location.href);
    url.searchParams.set("status", "success");
    url.searchParams.set("open", "settings");
    location.assign(url.toString());
  });
}
