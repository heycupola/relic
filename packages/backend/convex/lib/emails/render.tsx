import { render } from "@react-email/render";
import { EmailKind } from "../types";
import { accessTemplates } from "./access";
import { accountTemplates } from "./account";
import { billingTemplates } from "./billing";
import type { EmailData } from "./data";
import { unlinked } from "./format";
import { EmailLayout } from "./layout";
import { organizationTemplates } from "./organization";
import type { EmailContent, Templates } from "./template";

const templates: Templates<EmailKind> = {
  ...accessTemplates,
  ...accountTemplates,
  ...billingTemplates,
  ...organizationTemplates,
};

export async function renderEmail(data: EmailData): Promise<{ subject: string; html: string }> {
  // The kind picks the template that takes this data, which TypeScript can't follow.
  const template = templates[data.kind] as (data: EmailData) => EmailContent;
  const { subject, title = subject, preview, footnote, body } = template(data);
  const html = await render(
    <EmailLayout title={unlinked(title, Infinity)} preview={preview} footnote={footnote}>
      {body}
    </EmailLayout>,
  );
  return { subject, html };
}
