import { DESKTOP_FEED_URL, DESKTOP_RELEASES_URL, desktopDownloadUrl } from "@/lib/desktop-release";

export const dynamic = "force-dynamic";

/** Sends people to the newest Mac app, or to the list of releases when the feed is unavailable. */
export async function GET() {
  let url: string | null = null;
  try {
    const response = await fetch(DESKTOP_FEED_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) url = desktopDownloadUrl(await response.text());
    else console.error(`Desktop feed error: ${response.status} ${response.statusText}`);
  } catch (error) {
    console.error("Failed to fetch the desktop feed:", error);
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: url ?? DESKTOP_RELEASES_URL,
      "Cache-Control": url ? "public, max-age=300" : "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
