import { describe, expect, test } from "bun:test";
import { desktopDownloadUrl } from "./desktop-release";

const file = (version: string, repository = "heycupola/relic") =>
  `https://github.com/${repository}/releases/download/desktop-v${version}/Relic-Desktop-${version}.zip`;
const item = (url: string) => `<item><enclosure length="1" url="${url}" type="x"/></item>`;

describe("Mac app download", () => {
  test("picks the first release in the feed", () => {
    expect(desktopDownloadUrl(item(file("0.2.0")) + item(file("0.1.1")))).toBe(file("0.2.0"));
  });

  test("only follows files released by Relic", () => {
    expect(desktopDownloadUrl(item(file("0.2.0", "someone/relic")))).toBeNull();
    expect(desktopDownloadUrl("not a feed")).toBeNull();
  });
});
