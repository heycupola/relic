import { fillLogin, site } from "./fill.js";

const button = document.querySelector("button");
const status = document.getElementById("status");
const unsupported = "Open a fully loaded HTTPS login page and try again.";

async function openPopup() {
  // The toolbar bubble closes when the macOS chooser takes focus. Keep this
  // one user-invoked popup alive without a worker. Pass only the tab number.
  if (!location.hash) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!site(tab)) {
      status.textContent = unsupported;
      return;
    }
    await chrome.windows.create({
      url: chrome.runtime.getURL(`popup.html#${tab.id}`),
      type: "popup",
      width: 380,
      height: 352,
      focused: true,
    });
    return;
  }

  if (!/^#\d+$/.test(location.hash) || (await chrome.windows.getCurrent()).type !== "popup") return;
  const tab = await chrome.tabs.get(Number(location.hash.slice(1)));
  const origin = site(tab);
  if (!origin) {
    status.textContent = unsupported;
    return;
  }
  document.getElementById("origin").textContent = origin;
  button.disabled = false;
  button.addEventListener("click", async (event) => {
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Waiting for approval…";
    status.textContent = "";
    const filled = await fillLogin(chrome, tab).catch(() => false);
    button.setAttribute("aria-busy", "false");
    button.textContent = filled ? "Login filled" : "Choose login…";
    button.disabled = filled;
    if (!filled) {
      status.textContent =
        "Not filled. Check the empty login form, your approval and the Relic Fill setup.";
    }
  });
}

openPopup().catch(() => {
  status.textContent = unsupported;
});
