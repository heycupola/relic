import { describe, expect, test } from "bun:test";
import {
  EXPIRES_AT_FIELD,
  generatePassword,
  MAX_FIELD_BYTES,
  MAX_TEXT_BYTES,
  MAX_VAULT_INPUT_BYTES,
  mergeVaultInput,
  parseVaultDraftText,
  parseVaultInput,
  parseVaultInputText,
  parseVaultLink,
  parseVaultMergeText,
  parseVaultTimestamp,
  sameLinkDestination,
  supportsExpiry,
  VAULT_KIND_SPECS,
  VAULT_KINDS,
  type VaultLink,
  VaultValidationError,
} from "./vault-model";

const SECRET = "synthetic-secret-do-not-print";

function errorOf(fn: () => unknown): VaultValidationError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(VaultValidationError);
    return err as VaultValidationError;
  }
  throw new Error("expected a validation error");
}

const validLink = {
  projectId: "proj_1",
  environmentId: "env_dev",
  environment: "development",
  as: "STRIPE_SECRET_KEY",
  field: "value",
  override: false,
};

describe("parseVaultInput", () => {
  test("accepts api and secret items with a primary value field", () => {
    expect(parseVaultInput({ kind: "api", name: "Stripe", fields: { value: SECRET } })).toEqual({
      kind: "api",
      name: "Stripe",
      fields: { value: SECRET },
    });
    expect(VAULT_KIND_SPECS.api.primary).toBe("value");
    expect(VAULT_KIND_SPECS.secret.primary).toBe("value");
  });

  test("requires username and password for logins and allows an optional url", () => {
    const login = parseVaultInput({
      kind: "login",
      name: "  Admin  ",
      fields: { url: "https://example.test", password: SECRET, username: "alice" },
    });
    expect(login.name).toBe("Admin");
    expect(Object.keys(login.fields)).toEqual(["username", "password", "url"]);

    const missing = errorOf(() =>
      parseVaultInput({ kind: "login", name: "Admin", fields: { username: "alice" } }),
    );
    expect(missing.message).toContain("`password` is required");
  });

  test("accepts each kind's required fields", () => {
    for (const kind of VAULT_KINDS) {
      const spec = VAULT_KIND_SPECS[kind];
      const fields: Record<string, string> = {};
      for (const field of spec.fields) if (field.required) fields[field.name] = "x";
      if (spec.requireOneOf) fields[spec.requireOneOf[0]!] = "x";
      expect(parseVaultInput({ kind, name: kind, fields }).kind).toBe(kind);
    }
  });

  test("needs a url or host for database connections and validates ports", () => {
    expect(
      errorOf(() => parseVaultInput({ kind: "database", name: "db", fields: { username: "u" } }))
        .message,
    ).toContain("at least one of");
    expect(
      errorOf(() =>
        parseVaultInput({ kind: "database", name: "db", fields: { host: "h", port: "70000" } }),
      ).message,
    ).toContain("port");
    expect(
      parseVaultInput({ kind: "database", name: "db", fields: { host: "h", port: "5432" } }).fields
        .port,
    ).toBe("5432");
  });

  test("rejects unknown kinds, extra properties and unknown fields without echoing them", () => {
    const cases: unknown[] = [
      { kind: SECRET, name: "x", fields: { value: "v" } },
      { kind: "api", name: "x", fields: { value: "v" }, [SECRET]: true },
      { kind: "api", name: "x", fields: { value: "v", [SECRET]: SECRET } },
      { kind: "api", name: "x", fields: { value: "v", password: SECRET } },
    ];
    for (const input of cases) {
      expect(errorOf(() => parseVaultInput(input)).message).not.toContain(SECRET);
    }
  });

  test("never includes submitted values in errors", () => {
    const cases: unknown[] = [
      { kind: "secret", name: "x", fields: { value: `${SECRET}\u0000` } },
      { kind: "secret", name: "x", fields: { value: `${SECRET}\n` } },
      { kind: "secret", name: "x", fields: { value: SECRET.repeat(1000) } },
      { kind: "database", name: "x", fields: { host: "h", port: SECRET } },
      { kind: "secret", name: `${SECRET}\u0007`, fields: { value: "v" } },
      { kind: "secret", name: SECRET.repeat(10), fields: { value: "v" } },
    ];
    for (const input of cases) {
      expect(errorOf(() => parseVaultInput(input)).message).not.toContain(SECRET);
    }
  });

  test("rejects empty strings, non-strings and empty names", () => {
    expect(
      errorOf(() => parseVaultInput({ kind: "secret", name: "x", fields: { value: "" } })).message,
    ).toContain("must not be empty");
    expect(
      errorOf(() => parseVaultInput({ kind: "secret", name: "x", fields: { value: 1 } })).message,
    ).toContain("must be a string");
    expect(
      errorOf(() => parseVaultInput({ kind: "secret", name: "   ", fields: { value: "v" } }))
        .message,
    ).toContain("`name`");
  });

  test("allows multiline values only in multiline fields and enforces size limits", () => {
    const key = "-----BEGIN KEY-----\nabc\n-----END KEY-----\n";
    expect(
      parseVaultInput({ kind: "ssh", name: "deploy", fields: { private_key: key } }).fields
        .private_key,
    ).toBe(key);
    expect(() =>
      parseVaultInput({
        kind: "secret",
        name: "x",
        fields: { value: "a".repeat(MAX_FIELD_BYTES + 1) },
      }),
    ).toThrow(`exceeds ${MAX_FIELD_BYTES} bytes`);
    expect(() =>
      parseVaultInput({
        kind: "note",
        name: "x",
        fields: { body: "é".repeat(MAX_TEXT_BYTES / 2 + 1) },
      }),
    ).toThrow(`exceeds ${MAX_TEXT_BYTES} bytes`);
  });

  test("ignores inherited properties and rejects non-plain objects", () => {
    const inherited = Object.create({ kind: "secret", name: "x", fields: { value: "v" } });
    expect(() => parseVaultInput(inherited)).toThrow(VaultValidationError);

    const fields = Object.create({ value: SECRET });
    expect(() => parseVaultInput({ kind: "secret", name: "x", fields })).toThrow(
      VaultValidationError,
    );

    expect(() => parseVaultInput([])).toThrow(VaultValidationError);
    expect(() => parseVaultInput(null)).toThrow(VaultValidationError);
    expect(() =>
      parseVaultInput({ kind: "secret", name: "x", fields: new Map([["value", "v"]]) }),
    ).toThrow(VaultValidationError);
  });

  test("rejects __proto__ keys from JSON input", () => {
    const text = `{"kind":"secret","name":"x","fields":{"value":"v","__proto__":{"a":"b"}}}`;
    expect(() => parseVaultInputText(text)).toThrow("unsupported properties");
  });
});

describe("parseVaultInputText", () => {
  test("parses one JSON document", () => {
    expect(parseVaultInputText(`{"kind":"secret","name":"x","fields":{"value":"v"}}`).kind).toBe(
      "secret",
    );
  });

  test("reports invalid JSON without echoing the input", () => {
    const error = errorOf(() => parseVaultInputText(`{"kind":"secret","value":${SECRET}`));
    expect(error.message).toBe("Input is not valid JSON.");
  });

  test("bounds the input size", () => {
    expect(() => parseVaultInputText(" ".repeat(MAX_VAULT_INPUT_BYTES + 1))).toThrow("exceeds");
  });
});

describe("parseVaultDraftText", () => {
  test("leaves a missing required field to the caller but checks the document's shape", () => {
    expect(
      parseVaultDraftText(`{"kind":"login","name":"x","fields":{"username":"alice"}}`),
    ).toEqual({ kind: "login", name: "x", fields: { username: "alice" } });
    for (const text of [
      `{"kind":"${SECRET}","name":"x","fields":{}}`,
      `{"kind":"login","name":"x","fields":"${SECRET}"}`,
      `{"kind":"login","name":"x","fields":{},"${SECRET}":1}`,
      `{"kind":"login",${SECRET}`,
    ]) {
      expect(errorOf(() => parseVaultDraftText(text)).message).not.toContain(SECRET);
    }
  });
});

describe("parseVaultMergeText", () => {
  test("keeps absent keys apart from removed fields", () => {
    expect(parseVaultMergeText("{}")).toEqual({ fields: {} });
    expect(parseVaultMergeText(`{"name":"  New  "}`)).toEqual({ name: "New", fields: {} });
    expect(parseVaultMergeText(`{"fields":{"url":null,"value":"v"}}`)).toEqual({
      fields: { url: null, value: "v" },
    });
  });

  test("refuses other shapes, keys and value types without echoing them", () => {
    for (const [document, message] of [
      [[SECRET], "must be an object"],
      [null, "must be an object"],
      [{ kind: "api" }, "Allowed: name, fields."],
      [{ [SECRET]: 1 }, "Allowed: name, fields."],
      [{ name: null }, "`name` must be a string"],
      [{ name: `${SECRET}\u0007` }, "control characters"],
      [{ fields: null }, "`fields`"],
      [{ fields: [SECRET] }, "`fields`"],
      [{ fields: { value: { nested: SECRET } } }, "Field `value` must be a string or null."],
      [{ fields: { value: 12345 } }, "Field `value` must be a string or null."],
      [{ fields: { [SECRET]: 1 } }, "Every field must be a string or null."],
    ] as const) {
      const error = errorOf(() => parseVaultMergeText(JSON.stringify(document)));
      expect(error.message).toContain(message);
      expect(error.message).not.toContain(SECRET);
      expect(error.message).not.toContain("12345");
    }
    expect(errorOf(() => parseVaultMergeText(`{"name":${SECRET}`)).message).toBe(
      "Input is not valid JSON.",
    );
  });

  test("bounds the input size", () => {
    expect(() => parseVaultMergeText(" ".repeat(MAX_VAULT_INPUT_BYTES + 1))).toThrow("exceeds");
  });
});

describe("mergeVaultInput", () => {
  const item = { kind: "api", name: "Stripe", fields: { value: SECRET, url: "u" } } as const;

  test("changes only what the document names and leaves the item alone", () => {
    const before = structuredClone(item);
    expect(mergeVaultInput(item, { fields: {} })).toEqual(item);
    expect(mergeVaultInput(item, { name: "New", fields: { url: null, key_id: "k" } })).toEqual({
      kind: "api",
      name: "New",
      fields: { value: SECRET, key_id: "k" },
    });
    expect(item).toEqual(before);
  });

  test("refuses a field the kind does not have, also when it is removed", () => {
    for (const text of [
      `{"fields":{"password":null}}`,
      `{"fields":{"${SECRET}":"x"}}`,
      `{"fields":{"__proto__":"x"}}`,
      `{"fields":{"__proto__":null}}`,
    ]) {
      const error = errorOf(() => mergeVaultInput(item, parseVaultMergeText(text)));
      expect(error.message).toContain("A api item has unsupported properties");
      expect(error.message).not.toContain(SECRET);
    }
  });
});

describe("parseVaultLink", () => {
  test("accepts a development link and keeps only known properties", () => {
    expect(parseVaultLink(validLink)).toEqual(validLink);
    expect(parseVaultLink({ ...validLink, environment: "local", folder: "payments" })).toEqual({
      ...validLink,
      environment: "local",
      folder: "payments",
    });
    expect(parseVaultLink({ ...validLink, environment: "Dev", profile: "api" }).profile).toBe(
      "api",
    );
  });

  test("limits links to development environments", () => {
    for (const environment of ["production", "staging", "preview", ""]) {
      expect(() => parseVaultLink({ ...validLink, environment })).toThrow("development");
    }
  });

  test("rejects unsafe output names, bad fields and ambiguous targets", () => {
    expect(() => parseVaultLink({ ...validLink, as: "NOT VALID" })).toThrow("`as`");
    expect(() => parseVaultLink({ ...validLink, as: "" })).toThrow("`as`");
    expect(() => parseVaultLink({ ...validLink, field: "Value" })).toThrow("`field`");
    expect(() => parseVaultLink({ ...validLink, profile: "api", folder: "db" })).toThrow(
      "not both",
    );
    expect(() => parseVaultLink({ ...validLink, folder: "a/b" })).toThrow("`folder`");
    expect(() => parseVaultLink({ ...validLink, profile: "" })).toThrow("`profile`");
  });

  test("requires a boolean override, valid IDs and no extra properties", () => {
    const { override: _, ...withoutOverride } = validLink;
    expect(() => parseVaultLink(withoutOverride)).toThrow("`override`");
    expect(() => parseVaultLink({ ...validLink, override: "true" })).toThrow("`override`");
    expect(() => parseVaultLink({ ...validLink, projectId: "../x" })).toThrow("`projectId`");
    expect(() => parseVaultLink({ ...validLink, environmentId: "" })).toThrow("`environmentId`");
    expect(() => parseVaultLink({ ...validLink, value: SECRET })).toThrow("unsupported");
    expect(() => parseVaultLink(Object.create(validLink))).toThrow(VaultValidationError);
  });
});

describe("sameLinkDestination", () => {
  const link = validLink as VaultLink;

  test("matches the same output in the same target regardless of field or intent", () => {
    expect(sameLinkDestination(link, { ...link, field: "url", override: true })).toBe(true);
    expect(
      sameLinkDestination({ ...link, folder: "Payments" }, { ...link, folder: "payments" }),
    ).toBe(true);
  });

  test("distinguishes environments, targets and names", () => {
    expect(sameLinkDestination(link, { ...link, environmentId: "env_local" })).toBe(false);
    expect(sameLinkDestination(link, { ...link, folder: "payments" })).toBe(false);
    expect(sameLinkDestination(link, { ...link, profile: "api" })).toBe(false);
    expect(sameLinkDestination(link, { ...link, as: "OTHER" })).toBe(false);
  });
});

describe("parseVaultTimestamp", () => {
  test("resolves explicit offsets to the same instant", () => {
    const utc = Date.UTC(2027, 0, 1, 4, 30);
    expect(parseVaultTimestamp("2027-01-01T04:30:00Z")).toBe(utc);
    expect(parseVaultTimestamp("2026-12-31T23:30:00-05:00")).toBe(utc);
    expect(parseVaultTimestamp("2027-01-01T10:00:00+05:30")).toBe(utc);
    expect(parseVaultTimestamp("2027-01-01T18:30:00+14:00")).toBe(utc);
    expect(parseVaultTimestamp("2027-01-01T04:30:00.5Z")).toBe(utc + 500);
    expect(parseVaultTimestamp("2028-02-29T00:00:00Z")).toBe(Date.UTC(2028, 1, 29));
  });

  test("rejects missing timezones, rollover dates and loose formats without echoing", () => {
    const invalid = [
      "2027-01-01T00:00:00",
      "2027-01-01",
      "2027-01-01 00:00:00Z",
      "2027-01-01t00:00:00z",
      "2027-01-01T00:00Z",
      "2027-02-29T00:00:00Z",
      "2027-04-31T00:00:00Z",
      "2027-13-01T00:00:00Z",
      "2027-01-01T24:00:00Z",
      "2027-01-01T23:60:00Z",
      "2027-01-01T23:59:60Z",
      "2027-01-01T00:00:00+15:00",
      "2027-01-01T00:00:00+05:60",
      "2027-01-01T00:00:00+0500",
      "2027-01-01T00:00:00.1234Z",
      "1969-12-31T23:59:59Z",
      " 2027-01-01T00:00:00Z",
      "2027-01-01T00:00:00Z\n",
      "1798761600000",
      `${SECRET}T00:00:00Z`,
    ];
    for (const value of invalid) {
      const error = errorOf(() => parseVaultTimestamp(value));
      expect(error.message).not.toContain(SECRET);
      expect(error.message).not.toContain(value.trim() || "\u0000");
    }
  });
});

describe("expires_at field", () => {
  const credentials = {
    api: { value: SECRET },
    login: { username: "alice", password: SECRET },
    database: { host: "db" },
    ssh: { private_key: SECRET },
    certificate: { certificate: "pem" },
    secret: { value: SECRET },
  } as const;

  test("is optional for credential kinds and absent from file and note", () => {
    for (const [kind, fields] of Object.entries(credentials)) {
      expect(supportsExpiry(kind as never)).toBe(true);
      expect(parseVaultInput({ kind, name: "x", fields }).fields).toEqual(fields);
      const withExpiry = { ...fields, [EXPIRES_AT_FIELD]: "2027-01-01T00:00:00+02:00" };
      expect(parseVaultInput({ kind, name: "x", fields: withExpiry }).fields).toEqual(withExpiry);
    }
    for (const kind of ["file", "note"] as const) {
      expect(supportsExpiry(kind)).toBe(false);
      expect(() =>
        parseVaultInput({
          kind,
          name: "x",
          fields: {
            filename: "f",
            content: "c",
            body: "b",
            [EXPIRES_AT_FIELD]: "2027-01-01T00:00:00Z",
          },
        }),
      ).toThrow("unsupported properties");
    }
  });

  test("is validated strictly and never echoed", () => {
    const error = errorOf(() =>
      parseVaultInput({
        kind: "secret",
        name: "x",
        fields: { value: "v", [EXPIRES_AT_FIELD]: `${SECRET}` },
      }),
    );
    expect(error.message).toContain("`expires_at`");
    expect(error.message).not.toContain(SECRET);
  });
});

describe("generatePassword", () => {
  test("generates passwords of the requested length from a safe alphabet", () => {
    const password = generatePassword(64);
    expect(password).toHaveLength(64);
    expect(password).toMatch(/^[A-Za-z0-9\-_.~!@#%^*+=]+$/);
    expect(generatePassword()).toHaveLength(32);
    expect(generatePassword()).not.toBe(generatePassword());
  });

  test("rejects out-of-range lengths", () => {
    expect(() => generatePassword(8)).toThrow(VaultValidationError);
    expect(() => generatePassword(129)).toThrow(VaultValidationError);
    expect(() => generatePassword(20.5)).toThrow(VaultValidationError);
  });
});
