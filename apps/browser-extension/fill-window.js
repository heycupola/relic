import { fillLogin, site } from "./fill.js";
import { showSetup } from "./host.js";

const main = document.getElementById("main");
const button = document.getElementById("choose");
const label = document.getElementById("choose-label");
const status = document.getElementById("status");
const origin = document.getElementById("origin");

const REASONS = {
  form: "Relic can't fill this page. It needs a simple sign-in form with an empty username and an empty password.",
  changed: "The page changed before Relic could fill it.",
  refused: "Nothing was filled. The request was canceled, or no saved login has this website.",
  failed: "Relic did not answer. Check that the Relic CLI is signed in and unlocked.",
};

function setStatus(message, kind = "") {
  status.className = kind ? `result is-${kind}` : "result";
  status.textContent = message;
}

function setBusy(busy) {
  button.disabled = false;
  button.setAttribute("aria-busy", String(busy));
  button.setAttribute("aria-disabled", String(busy));
}

/** The new window can load before Chrome focuses it, and Fill needs it focused. */
function focused() {
  if (document.hasFocus()) return Promise.resolve();
  return new Promise((resolve) => {
    window.addEventListener("focus", resolve, { once: true });
    setTimeout(resolve, 2000);
  });
}

let done = false;

async function run(tabId) {
  if (button.getAttribute("aria-busy") === "true") return;
  setBusy(true);
  label.textContent = "Approve on your Mac…";
  setStatus("Relic does not submit the form.");

  let reason = "changed";
  try {
    const tab = await chrome.tabs.get(tabId);
    const active = site(tab);
    if (active) {
      origin.textContent = active;
      await focused();
      reason = await fillLogin(chrome, tab);
    }
  } catch {
    // The tab was closed or left the page while Relic waited.
  }

  setBusy(false);
  if (reason === "filled") {
    done = true;
    label.textContent = "Close";
    setStatus("Filled. Review the form before you sign in.", "success");
    return;
  }
  label.textContent = "Try again";
  if (reason === "setup") showSetup(main, () => run(tabId));
  else setStatus(REASONS[reason], "error");
}

// The popup opens this window after a click on "Choose login…", so the request starts at once.
const tabId = /^#\d+$/.test(location.hash) ? Number(location.hash.slice(1)) : null;
if (tabId !== null && (await chrome.windows.getCurrent()).type === "popup") {
  button.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    if (done) window.close();
    else run(tabId);
  });
  run(tabId);
} else {
  setStatus("Open a sign-in page, then choose Fill login in the Relic popup.", "error");
}
