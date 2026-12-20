import { describe, expect, test } from "bun:test";
import {
  assessVaultItem,
  buildVaultHealthReport,
  certificateExpiry,
  type VaultHealthItem,
} from "./vault-health";
import type { VaultInput, VaultLink } from "./vault-model";
import type { VaultRecord } from "./vault-store";

const SECRET = "synthetic-secret-do-not-print";
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 1);

// Self-signed test certificates; notAfter 2030-01-15T12:00:00Z and 2028-06-01T00:00:00Z.
const LEAF_2030 = `-----BEGIN CERTIFICATE-----
MIIBXzCCAQSgAwIBAgIUUiEXWti3Il8VqWq1+jg7D4C425QwCgYIKoZIzj0EAwIw
FTETMBEGA1UEAwwKcmVsaWMtdGVzdDAeFw0yNTAxMDEwMDAwMDBaFw0zMDAxMTUx
MjAwMDBaMBUxEzARBgNVBAMMCnJlbGljLXRlc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAAS/lAKGoMbVNwOSc/RvS6fOh5MzBZ6r7iTBX878hTpFjSSsyKcXWHeY
qPXM3P6u31lPpY0AX9fufyCS23Ncz65rozIwMDAdBgNVHQ4EFgQUcA2ChkwhPLCO
cAnmluwhq+Bj+AcwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNJADBGAiEA
zgTCcpkNZ5VxQp3VQL2+hH6m+Ia26OqC0QR6aRG1f6cCIQDPBdpwDweyU2TlTzcl
uBtjZJkPQWc8wD1RRHlQLsAEyQ==
-----END CERTIFICATE-----
`;
const CHAIN_2028 = `-----BEGIN CERTIFICATE-----
MIIBYDCCAQagAwIBAgIUbtja2Yu+aSiioBIwazgD6sIuLgAwCgYIKoZIzj0EAwIw
FjEUMBIGA1UEAwwLcmVsaWMtY2hhaW4wHhcNMjUwMTAxMDAwMDAwWhcNMjgwNjAx
MDAwMDAwWjAWMRQwEgYDVQQDDAtyZWxpYy1jaGFpbjBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABP3TOWrVzGrEpnq6+yhVaAGb43DBIFeXGrYjDQkBzOySI7480++4
+nxN0E4aCqlRjMLq7YqkDEri6n8ZLcsmuDGjMjAwMB0GA1UdDgQWBBS+yFeDOHPS
iIW96Qm9Blh3YJjF3DAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUC
IErBlHAHEqN+y69uZIAaBKzwLRwMrVPteIupwzcaYQNzAiEAw4O4CHZLqgsyCgeX
lmkDNr9GPRw2EjkUbMtuDCkgWYE=
-----END CERTIFICATE-----
`;
const MALFORMED = `-----BEGIN CERTIFICATE-----\n${Buffer.from(SECRET).toString("base64")}\n-----END CERTIFICATE-----\n`;

const link: VaultLink = {
  projectId: "proj_1",
  environmentId: "env_dev",
  environment: "development",
  as: "API_KEY",
  field: "value",
  override: false,
};

function record(input: VaultInput, extra: Partial<VaultRecord> = {}): VaultRecord {
  return { ...input, id: "item_1", revision: 3, updatedAt: NOW, links: [], ...extra };
}

function assess(input: VaultInput, extra: Partial<VaultRecord> = {}, within = 30) {
  return assessVaultItem(record(input, extra), NOW, within);
}

describe("certificateExpiry", () => {
  test("uses X509 notAfter and the earliest block across leaf and chain", () => {
    expect(certificateExpiry({ certificate: LEAF_2030 })).toEqual({
      expiresAt: Date.UTC(2030, 0, 15, 12),
      unreadable: false,
    });
    expect(certificateExpiry({ certificate: LEAF_2030, chain: CHAIN_2028 })).toEqual({
      expiresAt: Date.UTC(2028, 5, 1),
      unreadable: false,
    });
  });

  test("flags malformed or missing PEM blocks without throwing", () => {
    expect(certificateExpiry({ certificate: MALFORMED })).toEqual({
      expiresAt: undefined,
      unreadable: true,
    });
    expect(certificateExpiry({ certificate: SECRET })).toEqual({
      expiresAt: undefined,
      unreadable: true,
    });
    expect(certificateExpiry({ certificate: LEAF_2030, chain: MALFORMED })).toEqual({
      expiresAt: Date.UTC(2030, 0, 15, 12),
      unreadable: true,
    });
  });

  test("bounds the number of certificates it parses", () => {
    const result = certificateExpiry({ certificate: LEAF_2030.repeat(40) });
    expect(result.unreadable).toBe(true);
  });
});

describe("assessVaultItem", () => {
  const api: VaultInput = { kind: "api", name: "Stripe", fields: { value: SECRET } };
  const at = (iso: string): VaultInput => ({ ...api, fields: { ...api.fields, expires_at: iso } });

  test("classifies overdue, due soon, ok and unknown", () => {
    expect(assess(at("2026-12-31T23:59:59Z")).status).toBe("overdue");
    expect(assess(at("2027-01-01T00:00:00Z")).status).toBe("overdue");
    expect(assess(at("2027-01-31T00:00:00Z")).status).toBe("due_soon");
    expect(assess(at("2027-01-31T00:00:01Z")).status).toBe("ok");
    expect(assess(at("2027-01-31T00:00:01Z"), {}, 31).status).toBe("due_soon");
    expect(assess(at("2027-01-02T00:00:00Z"), {}, 0).status).toBe("ok");
    expect(assess(api)).toMatchObject({ status: "unknown", expiresAt: null, expirySource: null });
  });

  test("compares instants, not wall-clock text, across timezones", () => {
    // 2026-12-31T23:30-05:00 is 04:30 UTC on Jan 1, after NOW.
    const item = assess(at("2026-12-31T23:30:00-05:00"));
    expect(item).toMatchObject({ status: "due_soon", expiresAt: "2027-01-01T04:30:00.000Z" });
    // 2027-01-01T01:00+02:00 is 23:00 UTC on Dec 31, before NOW.
    expect(assess(at("2027-01-01T01:00:00+02:00")).status).toBe("overdue");
  });

  test("never treats updatedAt as a rotation date", () => {
    expect(assess(api, { updatedAt: NOW - 3650 * DAY }).status).toBe("unknown");
    expect(assess(at("2026-06-01T00:00:00Z"), { updatedAt: NOW }).status).toBe("overdue");
  });

  test("uses the earliest of explicit and certificate expiry", () => {
    const cert: VaultInput = {
      kind: "certificate",
      name: "TLS",
      fields: { certificate: LEAF_2030, private_key: SECRET },
    };
    expect(assess(cert)).toMatchObject({
      status: "ok",
      expiresAt: "2030-01-15T12:00:00.000Z",
      expirySource: "certificate",
    });
    expect(
      assess({ ...cert, fields: { ...cert.fields, expires_at: "2027-01-10T00:00:00Z" } }),
    ).toMatchObject({ status: "due_soon", expirySource: "explicit" });
    expect(
      assess({ ...cert, fields: { ...cert.fields, expires_at: "2031-01-01T00:00:00Z" } }),
    ).toMatchObject({ expiresAt: "2030-01-15T12:00:00.000Z", expirySource: "certificate" });
    expect(
      assess({ ...cert, fields: { ...cert.fields, chain: CHAIN_2028 } }, {}, 365 * 2),
    ).toMatchObject({ status: "due_soon", expiresAt: "2028-06-01T00:00:00.000Z" });
  });

  test("an unreadable certificate is never reported as ok", () => {
    const cert: VaultInput = {
      kind: "certificate",
      name: "TLS",
      fields: { certificate: LEAF_2030, chain: MALFORMED },
    };
    expect(assess(cert)).toMatchObject({ status: "unknown", certificateUnreadable: true });
    for (const chain of ["not a certificate", `${LEAF_2030}\n-----BEGIN CERTIFICATE-----`]) {
      expect(assess({ ...cert, fields: { certificate: LEAF_2030, chain } })).toMatchObject({
        status: "unknown",
        certificateUnreadable: true,
      });
    }
    expect(
      assess({ ...cert, fields: { certificate: MALFORMED, expires_at: "2026-01-01T00:00:00Z" } }),
    ).toMatchObject({ status: "overdue", expirySource: "explicit", certificateUnreadable: true });
  });

  test("returns metadata only", () => {
    const item = assess(
      {
        kind: "login",
        name: "Admin",
        fields: {
          username: "alice",
          password: SECRET,
          url: "https://internal.example.test",
          expires_at: "2027-06-01T00:00:00Z",
        },
      },
      { links: [link, { ...link, as: "OTHER" }] },
    );
    expect(item).toEqual({
      id: "item_1",
      name: "Admin",
      kind: "login",
      status: "ok",
      expiresAt: "2027-06-01T00:00:00.000Z",
      expirySource: "explicit",
      certificateUnreadable: false,
      linkCount: 2,
    } satisfies VaultHealthItem);
  });
});

describe("buildVaultHealthReport", () => {
  test("counts statuses, skips kinds without expiry and sorts by urgency", () => {
    const items: VaultRecord[] = [
      record(
        { kind: "secret", name: "ok", fields: { value: "v", expires_at: "2028-01-01T00:00:00Z" } },
        { id: "a" },
      ),
      record({ kind: "secret", name: "none", fields: { value: "v" } }, { id: "b" }),
      record({ kind: "note", name: "note", fields: { body: SECRET } }, { id: "c" }),
      record(
        {
          kind: "secret",
          name: "late",
          fields: { value: "v", expires_at: "2026-01-01T00:00:00Z" },
        },
        { id: "d" },
      ),
      record(
        {
          kind: "secret",
          name: "soon",
          fields: { value: "v", expires_at: "2027-01-05T00:00:00Z" },
        },
        { id: "e" },
      ),
      record(
        {
          kind: "secret",
          name: "later",
          fields: { value: "v", expires_at: "2026-12-01T00:00:00Z" },
        },
        { id: "f" },
      ),
    ];
    const report = buildVaultHealthReport(items, NOW, 30);
    expect(report.checkedAt).toBe("2027-01-01T00:00:00.000Z");
    expect(report.withinDays).toBe(30);
    expect(report.counts).toEqual({ total: 5, overdue: 2, due_soon: 1, unknown: 1, ok: 1 });
    expect(report.items.map((item) => item.id)).toEqual(["d", "f", "e", "b", "a"]);
    expect(JSON.stringify(report)).not.toContain(SECRET);
  });

  test("does not modify the records it reads", () => {
    const items = [
      record({ kind: "api", name: "k", fields: { value: SECRET } }, { links: [link] }),
    ];
    const before = structuredClone(items);
    buildVaultHealthReport(items, NOW, 30);
    expect(items).toEqual(before);
  });
});
