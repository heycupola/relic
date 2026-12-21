import { fillLogin, site } from "./fill.js";

const button = document.getElementById("choose");
const label = document.getElementById("choose-label");
const status = document.getElementById("status");
const origin = document.getElementById("origin");
const unsupported = "Open a fully loaded HTTPS login page and try again.";

function setStatus(message, kind = "") {
  status.className = kind ? `status status-${kind}` : "status";
  status.textContent = message;
}

function setChecking() {
  origin.hidden = false;
  origin.classList.add("is-checking");
  origin.textContent = "Checking active site…";
  button.disabled = true;
  button.setAttribute("aria-busy", "false");
  button.setAttribute("aria-disabled", "false");
  label.textContent = "Choose login…";
  setStatus("");
}

function showUnsupported(message) {
  origin.hidden = true;
  origin.classList.remove("is-checking");
  origin.textContent = "";
  button.disabled = true;
  setStatus(message, "error");
}

async function openFillWindow() {
  setChecking();
  if (!/^#\d+$/.test(location.hash)) {
    showUnsupported(unsupported);
    return;
  }
  if (typeof chrome === "undefined" || !chrome.windows || !chrome.tabs) {
    showUnsupported(unsupported);
    return;
  }
  if ((await chrome.windows.getCurrent()).type !== "popup") {
    showUnsupported(unsupported);
    return;
  }
  const tab = await chrome.tabs.get(Number(location.hash.slice(1)));
  const activeOrigin = site(tab);
  if (!activeOrigin) {
    showUnsupported(unsupported);
    return;
  }
  origin.classList.remove("is-checking");
  origin.textContent = activeOrigin;
  button.disabled = false;

  let busy = false;
  button.addEventListener("click", async (event) => {
    if (!event.isTrusted || busy || button.disabled) return;
    busy = true;
    button.setAttribute("aria-disabled", "true");
    button.setAttribute("aria-busy", "true");
    label.textContent = "Waiting for approval…";
    setStatus("");
    const filled = await fillLogin(chrome, tab).catch(() => false);
    busy = false;
    button.setAttribute("aria-busy", "false");
    if (filled) {
      label.textContent = "Filled";
      button.setAttribute("aria-disabled", "false");
      button.disabled = true;
      setStatus("✓ Login filled. Review before submitting.", "success");
    } else {
      label.textContent = "Choose login…";
      button.setAttribute("aria-disabled", "false");
      button.disabled = false;
      setStatus("Could not fill. Check the active site and try again.", "error");
    }
  });
}

openFillWindow().catch(() => {
  showUnsupported(unsupported);
});
