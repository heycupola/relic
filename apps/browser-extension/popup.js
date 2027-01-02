import { site } from "./fill.js";
import { needsSetup, SAVE_HOST, showSetup } from "./host.js";
import { generatePassword } from "./password.js";

const RESPONSE_TIMEOUT_MS = 30000;
const UNEXPECTED = "Relic returned an unexpected response. Update the CLI and try again.";
const UNREACHABLE = "Could not reach the Relic CLI. Try again.";

const LIMITS = { name: 128, value: 8192, username: 512, password: 4096, url: 2048 };
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const HOST_ERRORS = {
  invalid_frame: "Relic could not read the request. Try again.",
  message_too_large: "This item is too large to save.",
  invalid_message: "Relic rejected this item. Check the fields and try again.",
  timeout: "Relic did not answer in time. Try again.",
  save_failed: "Could not save. If Relic is locked on this device, run relic unlock in a terminal.",
  locked: "Relic is locked on this device. Run relic unlock in a terminal, then try again.",
};

const main = document.getElementById("main");
const tabs = Array.from(document.querySelectorAll(".tab"));
const savePanel = document.getElementById("save-panel");
const fillPanel = document.getElementById("fill-panel");
const form = document.getElementById("save-form");
const commonFields = document.getElementById("common-fields");
const apiFields = document.getElementById("api-fields");
const loginFields = document.getElementById("login-fields");
const nameInput = document.getElementById("name");
const valueInput = document.getElementById("api-value");
const usernameInput = document.getElementById("username");
const passwordInput = document.getElementById("password");
const urlInput = document.getElementById("url");
const useSite = document.getElementById("use-site");
const generate = document.getElementById("generate");
const submitButton = document.getElementById("submit");
const submitLabel = document.getElementById("submit-label");
const saveLabel = submitLabel.textContent;
const result = document.getElementById("result");
const fillOrigin = document.getElementById("fill-origin");
const fillOpen = document.getElementById("fill-open");
const fillResult = document.getElementById("fill-result");

const SAVE_NOTE = "The Relic CLI encrypts this on your device.";
const FILL_NOTE = "Your Mac asks you to approve. The site can read both fields.";

let kind = "api";
let busy = false;
let fillTab = null;

function setResult(element, message, state = "") {
  element.className = state ? `result is-${state}` : "result";
  element.textContent = message;
}

function isCleanText(value, max) {
  return value.length > 0 && value.length <= max && !CONTROL_CHARS.test(value);
}

function isSecret(value, max) {
  return value.trim().length > 0 && value.length <= max && !value.includes("\u0000");
}

/** Returns the website with a scheme, "" if there is none, or null if it is not a web address. */
function website() {
  const text = urlInput.value.trim();
  if (text === "") return "";
  if (/\s/.test(text)) return null;
  const value = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (value.length > LIMITS.url || CONTROL_CHARS.test(value)) return null;
  try {
    const url = new URL(value);
    const web = url.protocol === "https:" || url.protocol === "http:";
    return web && !url.username && !url.password ? value : null;
  } catch {
    return null;
  }
}

/** Returns the save request for the current form, or null if incomplete or invalid. */
function buildRequest() {
  const name = nameInput.value.trim();
  if (!isCleanText(name, LIMITS.name)) return null;

  if (kind === "api") {
    const value = valueInput.value.trim();
    if (!isSecret(value, LIMITS.value)) return null;
    return { method: "vault.save", item: { kind, name, fields: { value } } };
  }

  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  const url = website();
  if (!isCleanText(username, LIMITS.username)) return null;
  if (!isSecret(password, LIMITS.password)) return null;
  if (url === null) return null;

  const fields = url === "" ? { username, password } : { username, password, url };
  return { method: "vault.save", item: { kind, name, fields } };
}

function refresh() {
  if (!busy) submitButton.disabled = buildRequest() === null;
}

function setReveal(button, revealed) {
  const input = document.getElementById(button.dataset.target);
  input.type = revealed ? "text" : "password";
  button.setAttribute("aria-pressed", String(revealed));
  button.setAttribute(
    "aria-label",
    `${revealed ? "Hide" : "Show"} ${input.labels[0]?.textContent ?? "value"}`,
  );
}

function hideSecrets() {
  for (const button of document.querySelectorAll(".reveal")) setReveal(button, false);
}

function resetFields() {
  for (const input of [nameInput, valueInput, usernameInput, passwordInput, urlInput]) {
    input.value = "";
  }
  urlInput.setAttribute("aria-invalid", "false");
  hideSecrets();
}

function setBusy(next) {
  busy = next;
  form.setAttribute("aria-busy", String(next));
  submitButton.setAttribute("aria-busy", String(next));
  submitButton.setAttribute("aria-disabled", String(next));
  submitLabel.textContent = next ? "Saving…" : saveLabel;
  if (next) hideSecrets();
  commonFields.disabled = next;
  apiFields.disabled = next || kind !== "api";
  loginFields.disabled = next || kind !== "login";
  for (const tab of tabs) tab.disabled = next;
  submitButton.disabled = next ? false : buildRequest() === null;
}

function interpretResponse(response) {
  if (response === null || typeof response !== "object" || Array.isArray(response)) {
    return { ok: false, message: UNEXPECTED };
  }
  const keys = Object.keys(response);
  if (response.ok === true && keys.length === 1) return { ok: true };
  if (response.ok === false && keys.length === 2) {
    if (response.error === "origin_not_allowed") return { ok: false, setup: true };
    if (Object.hasOwn(HOST_ERRORS, response.error)) {
      return { ok: false, message: HOST_ERRORS[response.error] };
    }
  }
  return { ok: false, message: UNEXPECTED };
}

async function send(request) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, message: HOST_ERRORS.timeout }),
      RESPONSE_TIMEOUT_MS,
    );
  });
  const reply = chrome.runtime
    .sendNativeMessage(SAVE_HOST, request)
    .then(interpretResponse, (error) =>
      needsSetup(error) ? { ok: false, setup: true } : { ok: false, message: UNREACHABLE },
    );
  return Promise.race([reply, timeout]).finally(() => clearTimeout(timer));
}

async function save() {
  const request = buildRequest();
  if (busy || !request) return;
  setResult(result, "");
  setBusy(true);
  const answer = await send(request);
  setBusy(false);

  if (answer.ok) {
    resetFields();
    refresh();
    setResult(result, `Saved “${request.item.name}”.`, "success");
    nameInput.focus();
  } else if (answer.setup) {
    setResult(result, SAVE_NOTE);
    showSetup(main, save);
  } else {
    setResult(result, answer.message, "error");
    submitButton.focus();
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function refreshFillSite() {
  let origin = null;
  fillTab = null;
  fillOpen.disabled = true;
  try {
    const tab = await activeTab();
    origin = site(tab);
    if (origin) fillTab = tab;
  } catch {
    // Without a readable tab there is nothing to fill.
  }
  fillOrigin.textContent = origin ?? "No website";
  fillOrigin.classList.toggle("is-empty", !origin);
  fillOpen.disabled = !origin;
  setResult(fillResult, origin ? FILL_NOTE : "Open a sign-in page that uses HTTPS.");
}

async function selectMode(mode) {
  for (const tab of tabs) {
    const selected = tab.dataset.mode === mode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  hideSecrets();
  if (mode === "fill") {
    await refreshFillSite();
    savePanel.hidden = true;
    fillPanel.hidden = false;
    return;
  }

  if (mode !== kind) {
    // A secret does not stay in a field that is out of view.
    valueInput.value = "";
    passwordInput.value = "";
  }
  kind = mode;
  const login = kind === "login";
  savePanel.setAttribute("aria-labelledby", `tab-${mode}`);
  nameInput.placeholder = login ? "Work account" : "Stripe sandbox";
  apiFields.hidden = login;
  apiFields.disabled = login;
  loginFields.hidden = !login;
  loginFields.disabled = !login;
  setResult(result, SAVE_NOTE);
  fillPanel.hidden = true;
  savePanel.hidden = false;
  refresh();
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", async () => {
    await selectMode(tab.dataset.mode);
    if (tab.dataset.mode !== "fill") nameInput.focus();
  });
  tab.addEventListener("keydown", (event) => {
    const visible = tabs.filter((item) => !item.hidden);
    const next = {
      ArrowLeft: visible.at(index - 1),
      ArrowRight: visible[(index + 1) % visible.length],
      Home: visible[0],
      End: visible.at(-1),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    next.focus();
    selectMode(next.dataset.mode);
  });
}

useSite.addEventListener("click", async () => {
  try {
    const url = new URL((await activeTab()).url);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("not a website");
    urlInput.value = url.origin;
    urlInput.setAttribute("aria-invalid", "false");
    if (nameInput.value.trim() === "") nameInput.value = url.hostname.replace(/^www\./, "");
    setResult(result, SAVE_NOTE);
    refresh();
    usernameInput.focus();
  } catch {
    setResult(result, "This tab is not a website.", "error");
  }
});

generate.addEventListener("click", () => {
  passwordInput.value = generatePassword();
  setReveal(document.querySelector('.reveal[data-target="password"]'), true);
  passwordInput.focus();
  passwordInput.select();
  setResult(result, SAVE_NOTE);
  refresh();
});

urlInput.addEventListener("change", () => {
  const url = website();
  urlInput.setAttribute("aria-invalid", String(url === null));
  if (url === null) setResult(result, "Enter a website such as example.com.", "error");
  else urlInput.value = url;
});

fillOpen.addEventListener("click", async (event) => {
  if (!event.isTrusted || fillOpen.disabled || !fillTab) return;
  fillOpen.disabled = true;
  try {
    await chrome.windows.create({
      url: chrome.runtime.getURL(`fill.html#${fillTab.id}`),
      type: "popup",
      width: 380,
      height: 260,
      focused: true,
    });
    window.close();
  } catch {
    fillOpen.disabled = false;
    setResult(fillResult, "Could not open the Fill window. Try again.", "error");
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  save();
});

form.addEventListener("input", (event) => {
  if (event.target === urlInput) urlInput.setAttribute("aria-invalid", "false");
  setResult(result, SAVE_NOTE);
  refresh();
});

for (const button of document.querySelectorAll(".reveal")) {
  button.addEventListener("click", () => {
    setReveal(button, button.getAttribute("aria-pressed") !== "true");
  });
}

window.addEventListener("pagehide", resetFields);

// The fill host runs on macOS only, so other systems do not get the tab.
document.getElementById("tab-fill").hidden = !/^mac/i.test(navigator.platform);
selectMode("api");
nameInput.focus();
