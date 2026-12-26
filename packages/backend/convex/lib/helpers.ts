export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

const EMAIL_PATTERN =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9._+-]*[a-zA-Z0-9])?@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z]{2,})+$/;

export function isEmailAddress(email: string): boolean {
  return EMAIL_PATTERN.test(email);
}

/**
 * The one answer for an email without an account, an account without encryption keys and an
 * account that the caller may not find. The server and the clients say it in these words.
 */
export function unknownRecipientMessage(callerEmail: string): string {
  return `No account that you can share with has this email. Its owner first has to run \`relic member allow ${callerEmail}\`.`;
}

/**
 * The same answer in an organization's project. Only members can be added there and members find
 * each other, so the step that helps is the invitation and not `relic member allow`.
 */
export const UNKNOWN_MEMBER_MESSAGE =
  "No member of the organization that you can add has this email. Invite them to it first, or ask them to set a master password.";
