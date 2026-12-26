export const SAVE_HOST = "com.withrelic.browser_host";
export const FILL_HOST = "com.withrelic.browser_fill";

const STORE_ID = "mbofjldndffjneofkdkelbgbcneijleb";
const GUIDE = "https://docs.withrelic.com/guides/browser-extension";

/** The command that connects this copy of the extension. Only the store build has the default ID. */
export function setupCommand(id) {
  return id === STORE_ID ? "relic browser install" : `relic browser install --extension-id ${id}`;
}

/** True if Chrome could not start the host because it is missing or allows another extension. */
export function needsSetup(error) {
  return /not found|forbidden/i.test(String(error?.message ?? error ?? ""));
}

/** Shows how to connect the CLI in place of `view`, until `retry` is pressed. */
export function showSetup(view, retry) {
  const setup = document.getElementById("setup");
  const command = document.getElementById("setup-command");
  const copy = document.getElementById("setup-copy");
  const again = document.getElementById("setup-retry");
  command.textContent = setupCommand(chrome.runtime.id);
  copy.textContent = "Copy";
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(command.textContent);
      copy.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren(command);
    }
  };
  document.getElementById("setup-guide").onclick = () => chrome.tabs.create({ url: GUIDE });
  again.onclick = () => {
    setup.hidden = true;
    view.hidden = false;
    retry();
  };
  view.hidden = true;
  setup.hidden = false;
  copy.focus();
}
