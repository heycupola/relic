import { site } from "./fill.js";

// Must match the `name` in the installed native messaging host manifests.
const SAVE_HOST = "com.withrelic.browser_host";
const SAVE_METHOD = "vault.save";
const RESPONSE_TIMEOUT_MS = 30000;
const FILL_UNSUPPORTED = "Open an HTTPS page to fill a login.";

const LIMITS = { name: 128, value: 8192, username: 512, password: 4096, url: 2048 };
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const HOST_ERRORS = {
  origin_not_allowed:
    "Relic did not accept this extension. Check the extension ID in your host wrapper.",
  invalid_frame: "Relic could not read the request. Try again.",
  message_too_large: "That entry is too large to save.",
  invalid_message: "Relic rejected the entry. Check the fields and try again.",
  timeout: "Relic timed out. Try again.",
  save_failed: "Could not save. Check the Relic CLI and try again.",
  locked: "Vault locked. Unlock Relic, then try again.",
};

const tabButtons = Array.from(document.querySelectorAll(".tab"));
const form = document.getElementById("save-form");
const kindGroup = document.getElementById("kind-group");
const commonFields = document.getElementById("common-fields");
const apiFields = document.getElementById("api-fields");
const loginFields = document.getElementById("login-fields");
const nameInput = document.getElementById("name");
const valueInput = document.getElementById("api-value");
const usernameInput = document.getElementById("username");
const passwordInput = document.getElementById("password");
const urlInput = document.getElementById("url");
const urlHint = document.getElementById("url-hint");
const submitButton = document.getElementById("submit");
const submitLabel = document.getElementById("submit-label");
const idleLabel = submitLabel.textContent;
const statusRegion = document.getElementById("status");
const errorRegion = document.getElementById("error");
const fillOrigin = document.getElementById("fill-origin");
const fillHint = document.getElementById("fill-hint");
const fillOpen = document.getElementById("fill-open");
const fillOpenLabel = document.getElementById("fill-open-label");

const URL_HINT = urlHint.textContent;
let busy = false;
let fillOpening = false;
let fillTab = null;

function currentKind() {
  return form.elements.kind.value === "login" ? "login" : "api";
}

function isCleanText(value, max) {
  return value.length > 0 && value.length <= max && !CONTROL_CHARS.test(value);
}

function isSecret(value, max) {
  return value.trim().length > 0 && value.length <= max && !value.includes("\u0000");
}

function urlIsValid(value) {
  if (value === "") return true;
  if (value.length > LIMITS.url || CONTROL_CHARS.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

/** Returns the save request for the current form, or null if incomplete or invalid. */
function buildRequest() {
  const name = nameInput.value.trim();
  if (!isCleanText(name, LIMITS.name)) return null;

  if (currentKind() === "api") {
    const value = valueInput.value.trim();
    if (!isSecret(value, LIMITS.value)) return null;
    return { method: SAVE_METHOD, item: { kind: "api", name, fields: { value } } };
  }

  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  const url = urlInput.value.trim();
  if (!isCleanText(username, LIMITS.username)) return null;
  if (!isSecret(password, LIMITS.password)) return null;
  if (!urlIsValid(url)) return null;

  const fields = url === "" ? { username, password } : { username, password, url };
  return { method: SAVE_METHOD, item: { kind: "login", name, fields } };
}

function refresh() {
  const url = urlInput.value.trim();
  const urlBad = currentKind() === "login" && !urlIsValid(url);
  urlInput.setAttribute("aria-invalid", String(urlBad));
  urlHint.classList.toggle("is-error", urlBad);
  urlHint.textContent = urlBad
    ? "Enter a full https:// or http:// address, or leave it empty."
    : URL_HINT;
  if (!busy) submitButton.disabled = buildRequest() === null;
}

function clearMessages() {
  statusRegion.textContent = "";
  errorRegion.textContent = "";
}

function showSuccess(message) {
  errorRegion.textContent = "";
  statusRegion.className = "status status-success";
  statusRegion.textContent = message;
}

function showError(message, warning = false) {
  statusRegion.textContent = "";
  errorRegion.className = `status ${warning ? "status-warning" : "status-error"}`;
  errorRegion.textContent = message;
}

function setKind(kind) {
  const login = kind === "login";
  hideSecrets();
  if (login) valueInput.value = "";
  else {
    usernameInput.value = "";
    passwordInput.value = "";
    urlInput.value = "";
  }
  nameInput.placeholder = login ? "Work account" : "Stripe sandbox";
  apiFields.hidden = login;
  apiFields.disabled = login;
  loginFields.hidden = !login;
  loginFields.disabled = !login;
  clearMessages();
  refresh();
}

function setBusy(next) {
  busy = next;
  form.setAttribute("aria-busy", String(next));
  submitButton.setAttribute("aria-busy", String(next));
  submitButton.setAttribute("aria-disabled", String(next));
  submitLabel.textContent = next ? "Saving…" : idleLabel;
  if (next) hideSecrets();
  kindGroup.disabled = next;
  commonFields.disabled = next;
  for (const tab of tabButtons) tab.disabled = next;
  const active = currentKind() === "login" ? loginFields : apiFields;
  active.disabled = next;
  submitButton.disabled = next ? false : buildRequest() === null;
}

function setReveal(button, revealed) {
  const input = document.getElementById(button.dataset.target);
  const label = input.labels[0]?.textContent ?? "value";
  input.type = revealed ? "text" : "password";
  button.setAttribute("aria-pressed", String(revealed));
  button.setAttribute("aria-label", `${revealed ? "Hide" : "Show"} ${label}`);
  const text = button.querySelector(".reveal-label");
  if (text) text.textContent = revealed ? "Hide" : "Show";
}

function hideSecrets() {
  for (const button of document.querySelectorAll(".reveal")) setReveal(button, false);
}

function resetFields() {
  nameInput.value = "";
  valueInput.value = "";
  usernameInput.value = "";
  passwordInput.value = "";
  urlInput.value = "";
  hideSecrets();
}

function describeLastError(message) {
  const text = String(message || "").toLowerCase();
  if (text.includes("not found")) {
    return "Relic browser host is not installed. Follow the extension README to set it up.";
  }
  if (text.includes("forbidden")) {
    return "This extension is not allowed by the Relic host manifest. Check allowed_origins.";
  }
  return "Could not reach the Relic CLI. Try again.";
}

function interpretResponse(response) {
  if (response === null || typeof response !== "object" || Array.isArray(response)) {
    return { ok: false, message: "Relic returned an unexpected response." };
  }
  const keys = Object.keys(response);
  if (response.ok === true && keys.length === 1) return { ok: true };
  if (
    response.ok === false &&
    keys.length === 2 &&
    typeof response.error === "string" &&
    Object.hasOwn(HOST_ERRORS, response.error)
  ) {
    return {
      ok: false,
      message: HOST_ERRORS[response.error],
      warning: response.error === "locked",
    };
  }
  return { ok: false, message: "Relic returned an unexpected response." };
}

function sendOnce(request) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, message: HOST_ERRORS.timeout }),
      RESPONSE_TIMEOUT_MS,
    );
    try {
      chrome.runtime.sendNativeMessage(SAVE_HOST, request, (response) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) finish({ ok: false, message: describeLastError(lastError.message) });
        else finish(interpretResponse(response));
      });
    } catch {
      finish({ ok: false, message: "Could not reach the Relic CLI. Try again." });
    }
  });
}

function setFillUnavailable(message) {
  fillTab = null;
  fillOrigin.hidden = false;
  fillOrigin.className = "status status-warning";
  fillOrigin.textContent = message;
  fillHint.className = "status";
  fillHint.textContent = "";
  fillOpen.disabled = true;
  fillOpen.setAttribute("aria-busy", "false");
  fillOpen.setAttribute("aria-disabled", "false");
  fillOpenLabel.textContent = "Open Fill window";
}

async function refreshFillSite() {
  fillTab = null;
  fillOrigin.hidden = false;
  fillOrigin.className = "origin is-checking";
  fillOrigin.textContent = "Checking active site…";
  fillHint.className = "status";
  fillHint.textContent = "";
  fillOpen.disabled = true;
  fillOpen.setAttribute("aria-busy", "false");
  fillOpen.setAttribute("aria-disabled", "false");
  fillOpenLabel.textContent = "Open Fill window";
  if (typeof chrome === "undefined" || !chrome.tabs || !chrome.tabs.query) {
    setFillUnavailable(FILL_UNSUPPORTED);
    return;
  }
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const origin = site(tab);
    if (!origin) {
      setFillUnavailable(FILL_UNSUPPORTED);
      return;
    }
    fillTab = tab;
    fillOrigin.className = "origin";
    fillOrigin.textContent = origin;
    fillHint.className = "status";
    fillHint.textContent = "";
    fillOpen.disabled = false;
  } catch {
    setFillUnavailable(FILL_UNSUPPORTED);
  }
}

function selectMode(mode) {
  for (const tab of tabButtons) {
    const selected = tab.dataset.mode === mode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(`${tab.dataset.mode}-panel`);
    if (panel) panel.hidden = !selected;
  }
  if (mode === "save") nameInput.focus();
  else refreshFillSite();
}

for (const tab of tabButtons) {
  tab.addEventListener("click", () => {
    if (!tab.disabled) selectMode(tab.dataset.mode);
  });
  tab.addEventListener("keydown", (event) => {
    if (tab.disabled) return;
    const index = tabButtons.indexOf(tab);
    let nextIndex;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabButtons.length) % tabButtons.length;
    else if (event.key === "ArrowRight") nextIndex = (index + 1) % tabButtons.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabButtons.length - 1;
    else return;
    event.preventDefault();
    const next = tabButtons[nextIndex];
    next.focus();
    selectMode(next.dataset.mode);
  });
}

fillOpen.addEventListener("click", async (event) => {
  if (!event.isTrusted || fillOpening || fillOpen.disabled || !fillTab) return;
  const tabId = fillTab.id;
  fillOpening = true;
  fillOpen.setAttribute("aria-disabled", "true");
  fillOpen.setAttribute("aria-busy", "true");
  fillOpenLabel.textContent = "Opening…";
  try {
    await chrome.windows.create({
      url: chrome.runtime.getURL(`fill.html#${tabId}`),
      type: "popup",
      width: 380,
      height: 360,
      focused: true,
    });
    window.close();
  } catch {
    fillOpening = false;
    fillOpen.disabled = false;
    fillOpen.setAttribute("aria-disabled", "false");
    fillOpen.setAttribute("aria-busy", "false");
    fillOpenLabel.textContent = "Open Fill window";
    fillHint.className = "status status-error";
    fillHint.textContent = "Could not open the Fill window. Try again.";
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const request = buildRequest();
  if (!request) {
    refresh();
    return;
  }

  const savedName = request.item.name;
  clearMessages();
  setBusy(true);
  const result = await sendOnce(request);
  setBusy(false);

  if (result.ok) {
    resetFields();
    refresh();
    showSuccess(`✓ Saved “${savedName}” to Relic.`);
    nameInput.focus();
  } else {
    showError(result.message, result.warning);
    submitButton.focus();
  }
});

form.addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.name !== "kind") {
    clearMessages();
    refresh();
  }
});

form.addEventListener("change", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.name === "kind") {
    setKind(currentKind());
  }
});

for (const button of document.querySelectorAll(".reveal")) {
  button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.target);
    setReveal(button, input.type === "password");
  });
}

window.addEventListener("pagehide", resetFields);

setKind(currentKind());
refreshFillSite();
nameInput.focus();
