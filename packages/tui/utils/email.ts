/**
 * The forms of an email to look an account up by, in order. The server compares emails exactly
 * and stores them in lowercase, so an email typed with capitals is tried in lowercase too.
 */
export function emailLookupForms(email: string): string[] {
  const typed = email.trim();
  return [...new Set([typed, typed.toLowerCase()])];
}
