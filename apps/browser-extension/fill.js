import { FILL_HOST, needsSetup } from "./host.js";

// Chrome serializes this function into the isolated world. Only a boolean leaves the page.
export function loginForm(origin, nonce, step, login) {
  const page = window.document;
  const entry = window.navigation?.currentEntry;
  if (
    window !== window.top ||
    window.length !== 0 ||
    !window.isSecureContext ||
    window.origin !== origin ||
    window.location.protocol !== "https:" ||
    window.location.origin !== origin ||
    !entry ||
    window.navigation.transition ||
    page.visibilityState !== "visible" ||
    page.readyState !== "complete" ||
    page.querySelector(
      "iframe, frame, fencedframe, object, embed, base, [form], [formaction], [formtarget], [formmethod], textarea, select, input[is]",
    )
  ) {
    return false;
  }

  const forms = page.querySelectorAll("form");
  const form = forms[0];
  if (
    forms.length !== 1 ||
    form.method !== "post" ||
    (form.target !== "" && form.target !== "_self") ||
    typeof form.action !== "string"
  ) {
    return false;
  }
  const action = new URL(form.action);
  if (
    action.protocol !== "https:" ||
    action.origin !== origin ||
    action.username ||
    action.password
  ) {
    return false;
  }

  const inputs = page.querySelectorAll('input:not([type="hidden" i]):not([type="submit" i])');
  const [user, pass] = inputs;
  if (
    inputs.length !== 2 ||
    !["text", "email"].includes(user.type) ||
    user.autocomplete !== "username" ||
    pass.type !== "password" ||
    pass.autocomplete !== "current-password"
  ) {
    return false;
  }
  for (const input of inputs) {
    // For required controls, the browser can tell us "empty" without reading a value.
    if (
      input.form !== form ||
      !input.required ||
      !input.willValidate ||
      !input.validity.valueMissing ||
      input.multiple ||
      input.matches(":disabled, :read-only, :autofill") ||
      input.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') ||
      !input.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      })
    ) {
      return false;
    }
    const { left, top, width, height } = input.getBoundingClientRect();
    if (
      width < 48 ||
      height < 16 ||
      page.elementFromPoint(left + width / 2, top + height / 2) !== input
    ) {
      return false;
    }
  }

  // Expando properties in this isolated world are not DOM attributes. Pin the
  // history entry and actual controls, never credentials or existing values.
  const key = Symbol.for("com.withrelic.browser_fill");
  const targets = [entry, form, user, pass];
  if (step === "pin") {
    // Back can restore the same document and controls. Revoke this attempt on
    // departure, even then. Both one-shot guards expire with the attempt.
    const guard = new AbortController();
    const signal = AbortSignal.any([guard.signal, AbortSignal.timeout(90_000)]);
    const revoke = () => guard.abort();
    window.navigation.addEventListener("navigate", revoke, { once: true, signal });
    window.addEventListener("pagehide", revoke, { once: true, signal });
    const pin = { nonce, signal, revoke };
    for (const node of targets) node[key] = pin;
    return true;
  }
  const pin = entry[key];
  if (pin?.nonce !== nonce || pin.signal.aborted || targets.some((node) => node[key] !== pin)) {
    return false;
  }
  if (step === "check") return true;
  if (
    step !== "fill" ||
    !login ||
    (user.maxLength >= 0 && login.username.length > user.maxLength) ||
    (pass.maxLength >= 0 && login.password.length > pass.maxLength)
  ) {
    return false;
  }
  pin.revoke();
  for (const node of targets) delete node[key];
  user.value = login.username;
  pass.value = login.password;
  return true;
}

export function site(tab) {
  if (!tab.active || tab.discarded || tab.pendingUrl || tab.status !== "complete" || !tab.url)
    return null;
  const url = new URL(tab.url);
  if (url.protocol !== "https:" || url.username || url.password || url.hostname.includes("*"))
    return null;
  return url.origin;
}

function validField(value, limit) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= limit &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

/**
 * Fills one approved login. Resolves to "filled", or to why nothing was written:
 * "form" (no supported form), "changed" (the page or window changed), "refused" (canceled or
 * no match, which the host does not tell apart), "setup" (no host) or "failed".
 */
export async function fillLogin(api, tab) {
  const origin = site(tab);
  const nonce = crypto.randomUUID();
  let documentId;
  async function active() {
    const [live, popup] = await Promise.all([api.tabs.get(tab.id), api.windows.getCurrent()]);
    return (
      popup.focused &&
      live.id === tab.id &&
      live.windowId === tab.windowId &&
      live.url === tab.url &&
      site(live) === origin
    );
  }
  async function run(step, login = null) {
    const results = await api.scripting.executeScript({
      target: documentId
        ? { tabId: tab.id, documentIds: [documentId] }
        : { tabId: tab.id, frameIds: [0] },
      world: "ISOLATED",
      func: loginForm,
      args: [origin, nonce, step, login],
    });
    const top = results[0];
    if (results.length !== 1 || top.frameId !== 0 || top.result !== true || !top.documentId)
      return null;
    if (documentId && top.documentId !== documentId) return null;
    return top.documentId;
  }

  if (!origin || !(await active())) return "changed";
  documentId = await run("pin").catch(() => null);
  if (!documentId) return "form";
  if (!(await active())) return "changed";
  let timer;
  const reply = await Promise.race([
    api.runtime
      .sendNativeMessage(FILL_HOST, { method: "vault.fill", origin, documentId })
      .catch((error) => (needsSetup(error) ? "setup" : null)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), 90_000);
    }),
  ]).finally(() => clearTimeout(timer));
  if (reply === "setup") return "setup";
  if (reply?.ok === false) return "refused";
  if (
    !reply ||
    Object.keys(reply).length !== 2 ||
    !validField(reply.username, 256) ||
    !validField(reply.password, 4096)
  ) {
    return "failed";
  }
  if (!(await active()) || !(await run("check")) || !(await active())) return "changed";
  return (await run("fill", reply)) === documentId ? "filled" : "changed";
}
