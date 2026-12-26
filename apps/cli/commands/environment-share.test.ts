import { describe, expect, test } from "bun:test";
import type { Id } from "@repo/backend";
import { capturePrinter } from "../lib/ui.capture";
import { renderPublicationReview, renderShares } from "./environment-share";

const FINGERPRINT = "ab12cd34ef56";

describe("renderShares", () => {
  const row = {
    id: "share_1" as Id<"environmentShare">,
    project: "Shop",
    environment: "development",
    otherParty: "alice@example.com",
    revision: 3,
    keyCount: 12,
  };

  test("shows the key, then one table for each direction", () => {
    const { lines, to } = capturePrinter();
    renderShares(
      {
        fingerprint: FINGERPRINT,
        received: [row],
        sent: [{ ...row, project: null, environment: null, otherParty: "bad\u001b[2J" }],
      },
      to,
    );
    expect(lines).toEqual([
      "Your key  AB12 CD34 EF56",
      "",
      "Received",
      "ID       PROJECT  ENVIRONMENT  FROM               REVISION  KEYS",
      "share_1  Shop     development  alice@example.com        v3    12",
      "",
      "Sent",
      "ID       PROJECT  ENVIRONMENT  TO       REVISION  KEYS",
      "share_1  —        —            bad?[2J        v3    12",
    ]);
  });

  test("says so when a direction is empty", () => {
    const { lines, to } = capturePrinter();
    renderShares({ fingerprint: FINGERPRINT, received: [], sent: [] }, to);
    expect(lines).toEqual([
      "Your key  AB12 CD34 EF56",
      "",
      "Received",
      "Nobody has shared an environment with you",
      "",
      "Sent",
      "You haven't shared an environment",
    ]);
  });
});

describe("renderPublicationReview", () => {
  test("shows the recipient and every key name, never a value", () => {
    const { lines, to } = capturePrinter();
    const entry = { folderId: null, encryptedValue: "ciphertext" };
    renderPublicationReview(
      {
        projectName: "Shop",
        descriptor: {
          environment: "development",
          recipientEmail: "alice@example.com",
          recipientFingerprint: FINGERPRINT,
        },
        entries: [
          { ...entry, folder: null, key: "API_KEY" },
          { ...entry, folder: "db", key: "DATABASE_URL" },
        ],
      } as Parameters<typeof renderPublicationReview>[0],
      to,
    );
    expect(lines).toEqual([
      "Project      Shop",
      "Environment  development",
      "Recipient    alice@example.com",
      "Fingerprint  AB12 CD34 EF56",
      "Verify this fingerprint with the recipient using relic env shares",
      "",
      "Every key in this environment, including folders (2)",
      "/API_KEY",
      "db/DATABASE_URL",
      "",
      expect.stringMatching(
        /^\S This read-only share has no expiry\. Already delivered values cannot be recalled\.$/,
      ),
    ]);
  });
});
