import { describe, expect, test } from "bun:test";
import { parseReferenceTarget, resolveSecretReferences, type SecretLocation } from "./references";

function locationKey(location: SecretLocation): string {
  const where = location.folder
    ? `${location.environment}/${location.folder}`
    : location.environment;
  return `${where}:${location.key}`;
}

function loaderFrom(values: Record<string, string>) {
  const calls: SecretLocation[] = [];
  const load = async (location: SecretLocation): Promise<string | undefined> => {
    calls.push(location);
    const key = locationKey(location);
    return Object.hasOwn(values, key) ? values[key] : undefined;
  };
  return { load, calls };
}

describe("parseReferenceTarget", () => {
  test("parses environment and folder references", () => {
    expect(parseReferenceTarget(" shared.DATABASE_URL ")).toEqual({
      environment: "shared",
      key: "DATABASE_URL",
    });
    expect(parseReferenceTarget("production.api/STRIPE_KEY")).toEqual({
      environment: "production",
      folder: "api",
      key: "STRIPE_KEY",
    });
  });

  test("rejects malformed targets", () => {
    for (const value of [
      "",
      "shared",
      "shared.",
      ".KEY",
      "shared./KEY",
      "shared.api/",
      "shared.1KEY",
    ]) {
      expect(parseReferenceTarget(value)).toBeNull();
    }
  });
});

describe("resolveSecretReferences", () => {
  test("resolves a root secret in another environment", async () => {
    const { load, calls } = loaderFrom({ "shared:DATABASE_URL": "postgres://shared" });

    const result = await resolveSecretReferences(
      [{ key: "DATABASE_URL", value: "${{ shared.DATABASE_URL }}" }],
      { location: { environment: "production" }, load },
    );

    expect(result).toEqual([{ key: "DATABASE_URL", value: "postgres://shared" }]);
    expect(calls).toEqual([{ environment: "shared", key: "DATABASE_URL" }]);
  });

  test("resolves a secret in another folder", async () => {
    const { load, calls } = loaderFrom({ "production/api:STRIPE_KEY": "sk_live_123" });

    const result = await resolveSecretReferences(
      [{ key: "BILLING_KEY", value: "${{ production.api/STRIPE_KEY }}" }],
      { location: { environment: "production", folder: "web" }, load },
    );

    expect(result).toEqual([{ key: "BILLING_KEY", value: "sk_live_123" }]);
    expect(calls).toEqual([{ environment: "production", folder: "api", key: "STRIPE_KEY" }]);
  });

  test("resolves nested references and interpolation", async () => {
    const { load } = loaderFrom({
      "shared:URL": "postgres://${{ production.api/ORIGIN }}/app",
      "production/api:ORIGIN": "${{ shared.HOST }}:5432",
      "shared:HOST": "db.internal",
    });

    const result = await resolveSecretReferences(
      [
        { key: "DATABASE_URL", value: "${{ shared.URL }}" },
        { key: "BANNER", value: "connected to ${{ shared.HOST }} as ${{ shared.URL }}" },
      ],
      { location: { environment: "production" }, load },
    );

    expect(result).toEqual([
      { key: "DATABASE_URL", value: "postgres://db.internal:5432/app" },
      { key: "BANNER", value: "connected to db.internal as postgres://db.internal:5432/app" },
    ]);
  });

  test("uses secrets from the same selection without loading them again", async () => {
    const { load, calls } = loaderFrom({});

    const result = await resolveSecretReferences(
      [
        { key: "API_URL", value: "${{ production.BASE_URL }}/api" },
        { key: "BASE_URL", value: "https://example.com" },
      ],
      { location: { environment: "production" }, load },
    );

    expect(result).toEqual([
      { key: "API_URL", value: "https://example.com/api" },
      { key: "BASE_URL", value: "https://example.com" },
    ]);
    expect(calls).toEqual([]);
  });

  test("matches environment and folder names case-insensitively", async () => {
    const { load, calls } = loaderFrom({});

    const result = await resolveSecretReferences(
      [
        { key: "API_URL", value: "${{ production.api/ORIGIN }}/v1" },
        { key: "ORIGIN", value: "https://example.com" },
      ],
      { location: { environment: "Production", folder: "API" }, load },
    );

    expect(result[0]).toEqual({ key: "API_URL", value: "https://example.com/v1" });
    expect(calls).toEqual([]);
  });

  test("caches a loaded target used more than once", async () => {
    const { load, calls } = loaderFrom({ "shared:HOST": "db.internal" });

    const result = await resolveSecretReferences(
      [{ key: "DSN", value: "${{ shared.HOST }}/${{ shared.HOST }}" }],
      { location: { environment: "production" }, load },
    );

    expect(result).toEqual([{ key: "DSN", value: "db.internal/db.internal" }]);
    expect(calls).toHaveLength(1);
  });

  test("reports direct and indirect cycles with locations only", async () => {
    const direct = await resolveSecretReferences(
      [{ key: "LOOP", value: "${{ production.LOOP }}" }],
      {
        location: { environment: "production" },
        load: async () => undefined,
      },
    ).catch((err: unknown) => err);

    expect(direct).toBeInstanceOf(Error);
    expect((direct as Error).message).toBe(
      "Circular secret reference: production.LOOP -> production.LOOP.",
    );

    const { load } = loaderFrom({
      "shared:B": "${{ production.A }}",
      "shared:VALUE": "never-print-this-value",
    });
    const indirect = await resolveSecretReferences(
      [
        { key: "A", value: "${{ shared.B }}" },
        { key: "OTHER", value: "never-print-this-value" },
      ],
      { location: { environment: "production" }, load },
    ).catch((err: unknown) => err);

    expect(indirect).toBeInstanceOf(Error);
    expect((indirect as Error).message).toContain(
      "Circular secret reference: production.A -> shared.B -> production.A.",
    );
    expect((indirect as Error).message).not.toContain("never-print-this-value");
  });

  test("reports missing targets without printing values", async () => {
    const { load } = loaderFrom({ "shared:PRESENT": "present-value" });
    const error = await resolveSecretReferences(
      [
        { key: "API_URL", value: "${{ shared.MISSING }}" },
        { key: "UNRELATED", value: "never-print-this-value" },
      ],
      { location: { environment: "production" }, load },
    ).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Secret "API_URL" in production references shared.MISSING, which was not found.',
    );
    expect((error as Error).message).not.toContain("never-print-this-value");
  });

  test("wraps loader failures without printing values", async () => {
    const error = await resolveSecretReferences(
      [{ key: "API_URL", value: "${{ shared.PRIVATE }}" }],
      {
        location: { environment: "production" },
        load: async () => {
          throw new Error("permission denied");
        },
      },
    ).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Could not load secret shared.PRIVATE referenced by "API_URL" in production: permission denied',
    );
  });

  test("escapes a literal reference opener and a backslash before a reference", async () => {
    const { load, calls } = loaderFrom({ "shared:KEY": "value" });

    const result = await resolveSecretReferences(
      [
        { key: "LITERAL", value: "\\${{ shared.KEY }}" },
        { key: "INLINE", value: "before \\${{ shared.KEY }} after" },
        { key: "BACKSLASH", value: "\\\\${{ shared.KEY }}" },
      ],
      { location: { environment: "production" }, load },
    );

    expect(result).toEqual([
      { key: "LITERAL", value: "${{ shared.KEY }}" },
      { key: "INLINE", value: "before ${{ shared.KEY }} after" },
      { key: "BACKSLASH", value: "\\value" },
    ]);
    expect(calls).toEqual([{ environment: "shared", key: "KEY" }]);
  });

  test("does not resolve an escaped literal produced by a referenced secret", async () => {
    const { load, calls } = loaderFrom({ "shared:B": "\\${{ shared.C }}" });

    const result = await resolveSecretReferences([{ key: "A", value: "${{ shared.B }}" }], {
      location: { environment: "production" },
      load,
    });

    expect(result).toEqual([{ key: "A", value: "${{ shared.C }}" }]);
    expect(calls).toEqual([{ environment: "shared", key: "B" }]);
  });

  test("rejects invalid and unclosed references without echoing the value", async () => {
    const invalid = await resolveSecretReferences([{ key: "BROKEN", value: "${{ shared }}" }], {
      location: { environment: "production" },
      load: async () => undefined,
    }).catch((err: unknown) => err);

    expect(invalid).toBeInstanceOf(Error);
    expect((invalid as Error).message).toContain(
      'Invalid secret reference in secret "BROKEN" in production.',
    );
    expect((invalid as Error).message).toContain("environment.KEY");
    expect((invalid as Error).message).not.toContain("${{ shared }}");

    const unclosed = await resolveSecretReferences(
      [{ key: "BROKEN", value: "prefix ${{ shared.KEY" }],
      { location: { environment: "production" }, load: async () => undefined },
    ).catch((err: unknown) => err);

    expect(unclosed).toBeInstanceOf(Error);
    expect((unclosed as Error).message).toContain(
      'Unclosed secret reference in secret "BROKEN" in production.',
    );
    expect((unclosed as Error).message).not.toContain("shared.KEY");
  });
});
