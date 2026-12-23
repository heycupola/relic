import { SITE_GITHUB_URL } from "./site";

/** Relic Desktop reads this feed for its updates, so it names a release only once its file is up. */
export const DESKTOP_FEED_URL =
  "https://raw.githubusercontent.com/heycupola/relic/desktop-appcast/appcast.xml";
export const DESKTOP_RELEASES_URL = `${SITE_GITHUB_URL}/releases?q=desktop`;

const DESKTOP_FILE =
  /<enclosure\s[^>]*url="(https:\/\/github\.com\/heycupola\/relic\/releases\/download\/desktop-v[\w.-]+\/Relic-Desktop-[\w.-]+\.zip)"/;

/** The file of the newest release in the feed, which lists the newest first. */
export function desktopDownloadUrl(feed: string): string | null {
  return feed.match(DESKTOP_FILE)?.[1] ?? null;
}
