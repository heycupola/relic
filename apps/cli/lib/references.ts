export interface SecretLocation {
  environment: string;
  folder?: string;
  key: string;
}

export interface EncryptedSecretValue {
  encryptedValue: string;
}

export type EncryptedSecretLoader = (
  location: SecretLocation,
) => Promise<EncryptedSecretValue | undefined>;

export interface SecretReferenceOptions {
  location: { environment: string; folder?: string };
  load: EncryptedSecretLoader;
}

export interface SecretValue {
  key: string;
  value: string;
}

export interface SecretReferenceContext {
  location: { environment: string; folder?: string };
  load: (location: SecretLocation) => Promise<string | undefined>;
}

export class SecretReferenceError extends Error {
  override name = "SecretReferenceError";
}

class ReferenceSyntaxError extends Error {}

export type ReferenceTemplatePart =
  | { type: "text"; text: string }
  | { type: "reference"; target: SecretLocation };

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/;
const CONTROL_CHARS = /[\p{Cc}]/u;
const REFERENCE_OPEN = "${{";
const REFERENCE_CLOSE = "}}";

function failSyntax(message: string): never {
  throw new ReferenceSyntaxError(message);
}

export function parseReferenceTarget(raw: string): SecretLocation | null {
  const inner = raw.trim();
  if (!inner) return null;

  const dot = inner.indexOf(".");
  if (dot <= 0 || dot === inner.length - 1) return null;

  const environment = inner.slice(0, dot).trim();
  const path = inner.slice(dot + 1).trim();
  if (!environment || !path) return null;
  if (CONTROL_CHARS.test(environment) || /[{}]/.test(environment)) return null;

  const slash = path.lastIndexOf("/");
  let folder: string | undefined;
  let key = path;
  if (slash !== -1) {
    folder = path.slice(0, slash).trim();
    key = path.slice(slash + 1).trim();
    if (!folder || CONTROL_CHARS.test(folder) || /[{}]/.test(folder)) return null;
  }

  if (!KEY_PATTERN.test(key)) return null;
  return folder === undefined ? { environment, key } : { environment, folder, key };
}

export function parseReferenceTemplate(value: string): ReferenceTemplatePart[] {
  const parts: ReferenceTemplatePart[] = [];
  let text = "";
  const flush = () => {
    if (text.length > 0) {
      parts.push({ type: "text", text });
      text = "";
    }
  };

  let i = 0;
  while (i < value.length) {
    if (value.charAt(i) === "\\") {
      let end = i;
      while (value.charAt(end) === "\\") end++;
      const count = end - i;
      if (value.startsWith(REFERENCE_OPEN, end)) {
        text += "\\".repeat(Math.floor(count / 2));
        if (count % 2 === 1) {
          text += REFERENCE_OPEN;
          i = end + REFERENCE_OPEN.length;
          continue;
        }
        i = end;
      } else {
        text += value.slice(i, end);
        i = end;
        continue;
      }
    }

    if (value.startsWith(REFERENCE_OPEN, i)) {
      const close = value.indexOf(REFERENCE_CLOSE, i + REFERENCE_OPEN.length);
      if (close === -1) failSyntax("Unclosed secret reference");
      const target = parseReferenceTarget(value.slice(i + REFERENCE_OPEN.length, close));
      if (!target) failSyntax("Invalid secret reference");
      flush();
      parts.push({ type: "reference", target });
      i = close + REFERENCE_CLOSE.length;
      continue;
    }

    text += value.charAt(i);
    i++;
  }

  flush();
  return parts;
}

function slugOf(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

function canonicalId(location: SecretLocation): string {
  const folder = location.folder === undefined ? "" : slugOf(location.folder);
  return `${slugOf(location.environment)}\u0000${folder}\u0000${location.key}`;
}

function formatReference(location: SecretLocation): string {
  const folder = location.folder === undefined ? "" : `${location.folder}/`;
  return `${location.environment}.${folder}${location.key}`;
}

function describeSecret(location: SecretLocation): string {
  const where =
    location.folder === undefined
      ? location.environment
      : `${location.environment}/${location.folder}`;
  return `"${location.key}" in ${where}`;
}

export async function resolveSecretReferences(
  secrets: SecretValue[],
  context: SecretReferenceContext,
): Promise<SecretValue[]> {
  const initial = new Map<string, string>();
  for (const secret of secrets) {
    initial.set(
      canonicalId({
        environment: context.location.environment,
        folder: context.location.folder,
        key: secret.key,
      }),
      secret.value,
    );
  }

  const cache = new Map<string, string>();
  const stack: Array<{ id: string; location: SecretLocation }> = [];

  async function resolveTarget(target: SecretLocation, source: SecretLocation): Promise<string> {
    const id = canonicalId(target);
    const cached = cache.get(id);
    if (cached !== undefined) return cached;

    const cycleStart = stack.findIndex((entry) => entry.id === id);
    if (cycleStart !== -1) {
      const path = [
        ...stack.slice(cycleStart).map((entry) => formatReference(entry.location)),
        formatReference(target),
      ];
      throw new SecretReferenceError(`Circular secret reference: ${path.join(" -> ")}.`);
    }

    let raw = initial.get(id);
    if (raw === undefined) {
      let loaded: string | undefined;
      try {
        loaded = await context.load(target);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new SecretReferenceError(
          `Could not load secret ${formatReference(target)} referenced by ${describeSecret(source)}: ${message}`,
        );
      }
      if (loaded === undefined) {
        throw new SecretReferenceError(
          `Secret ${describeSecret(source)} references ${formatReference(target)}, which was not found.`,
        );
      }
      raw = loaded;
    }

    stack.push({ id, location: target });
    try {
      const resolved = await resolveValue(raw, target);
      cache.set(id, resolved);
      return resolved;
    } finally {
      stack.pop();
    }
  }

  async function resolveValue(raw: string, location: SecretLocation): Promise<string> {
    let parts: ReferenceTemplatePart[];
    try {
      parts = parseReferenceTemplate(raw);
    } catch (err) {
      if (err instanceof ReferenceSyntaxError) {
        const instruction =
          "Use " +
          REFERENCE_OPEN +
          " environment.KEY }} or " +
          REFERENCE_OPEN +
          " environment.folder/KEY }}, or escape a literal " +
          REFERENCE_OPEN +
          " as \\" +
          REFERENCE_OPEN +
          ".";
        throw new SecretReferenceError(
          `${err.message} in secret ${describeSecret(location)}. ${instruction}`,
        );
      }
      throw err;
    }

    let output = "";
    for (const part of parts) {
      if (part.type === "text") {
        output += part.text;
        continue;
      }
      output += await resolveTarget(part.target, location);
    }
    return output;
  }

  const result: SecretValue[] = [];
  for (const secret of secrets) {
    const location: SecretLocation = {
      environment: context.location.environment,
      folder: context.location.folder,
      key: secret.key,
    };
    const id = canonicalId(location);
    const cached = cache.get(id);
    if (cached !== undefined) {
      result.push({ key: secret.key, value: cached });
      continue;
    }

    stack.push({ id, location });
    try {
      const value = await resolveValue(secret.value, location);
      cache.set(id, value);
      result.push({ key: secret.key, value });
    } finally {
      stack.pop();
    }
  }

  return result;
}
