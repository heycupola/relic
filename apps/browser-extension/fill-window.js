import { fillLogin, site } from "./fill.js";

const button = document.getElementById("choose");
const label = document.getElementById("choose-label");
const status = document.getElementById("status");
const origin = document.getElementById("origin");
const unsupported = "Open a fully loaded HTTPS login page and try again.";

async function openFillWindow() {
  if (!/^#\d+$/.test(location.hash)) {
    status.textContent = unsupported;
    return;
  }
  if (typeof chrome === "undefined" || !chrome.windows || !chrome.tabs) {
    status.textContent = unsupported;
    return;
  }
  if ((await chrome.windows.getCurrent()).type !== "popup") {
    status.textContent = unsupported;
    return;
  }
  const tab = await chrome.tabs.get(Number(location.hash.slice(1)));
  const activeOrigin = site(tab);
  if (!activeOrigin) {
    status.textContent = unsupported;
    return;
  }
  origin.textContent = activeOrigin;
  button.disabled = false;
  button.addEventListener("click", async (event) => {
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    label.textContent = "Waiting for approval…";
    status.textContent = "";
    const filled = await fillLogin(chrome, tab).catch(() => false);
    button.setAttribute("aria-busy", "false");
    label.textContent = filled ? "Login filled" : "Choose login…";
    button.disabled = filled;
    if (!filled) {
      status.textContent =
        "Not filled. Check the empty login form, your approval and the Relic Fill setup.";
    }
  });
}

openFillWindow().catch(() => {
  status.textContent = unsupported;
});
