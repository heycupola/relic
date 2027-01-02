/** What the downloaded and the printed recovery code say. The page passes translated text. */
export interface RecoveryCodeSheet {
  title: string;
  account: string;
  code: string;
  created: string;
  note: string;
}

export function recoveryCodeText({ title, account, code, created, note }: RecoveryCodeSheet) {
  return [title, "", code, "", account, created, "", note, ""].join("\n");
}

export function downloadRecoveryCode(sheet: RecoveryCodeSheet) {
  const url = URL.createObjectURL(
    new Blob([recoveryCodeText(sheet)], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "relic-recovery-code.txt";
  link.click();
  // Safari reads the file after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Prints only the code, from a frame that is gone afterwards. */
export function printRecoveryCode(sheet: RecoveryCodeSheet, language: string, direction: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;inset-inline-end:0;bottom:0";
  document.body.append(frame);
  const target = frame.contentWindow;
  if (!target) {
    frame.remove();
    return;
  }
  const page = target.document;
  page.title = sheet.title;
  page.documentElement.lang = language;
  page.documentElement.dir = direction;
  page.body.style.cssText = "font:12pt/1.6 system-ui,sans-serif;margin:2cm";
  const add = (tag: string, text: string, style = "") => {
    const element = page.createElement(tag);
    element.textContent = text;
    element.style.cssText = style;
    page.body.append(element);
    return element;
  };
  add("h1", sheet.title, "font-size:18pt;font-weight:600;margin:0 0 1cm");
  add(
    "p",
    sheet.code,
    "font:600 16pt/1.8 ui-monospace,monospace;margin:0 0 1cm;white-space:pre-wrap",
  ).dir = "ltr";
  add("p", sheet.account, "margin:0");
  add("p", sheet.created, "margin:0 0 .6cm");
  add("p", sheet.note, "margin:0");

  const remove = () => frame.remove();
  target.addEventListener("afterprint", remove, { once: true });
  // Some browsers never say that printing is over.
  setTimeout(remove, 5 * 60_000);
  target.focus();
  target.print();
}
