// Tells IndexNow search engines (Bing, which also feeds other assistants, Yandex, and others)
// about pages that changed recently. Google does not use IndexNow; it reads the sitemap.
import { SITE_URL } from "../lib/site";

// Public by design: the matching file in `public/` proves that we control the site.
const KEY = "34304b68f3aaf8862722132e3f7c8693";
const RECENT_DAYS = 3;

export function recentUrls(sitemap: string, now: Date): string[] {
  const since = now.getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000;
  return [...sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)].flatMap(([, entry = ""]) => {
    const url = /<loc>(.*?)<\/loc>/.exec(entry)?.[1];
    const modified = /<lastmod>(.*?)<\/lastmod>/.exec(entry)?.[1];
    return url && modified && Date.parse(modified) >= since ? [url] : [];
  });
}

if (import.meta.main) {
  const sitemap = await fetch(`${SITE_URL}/sitemap.xml`);
  if (!sitemap.ok) throw new Error(`Could not read the sitemap: HTTP ${sitemap.status}`);

  const urlList = recentUrls(await sitemap.text(), new Date());
  if (urlList.length === 0) {
    console.log("No pages changed recently.");
  } else {
    const response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: new URL(SITE_URL).host,
        key: KEY,
        keyLocation: `${SITE_URL}/${KEY}.txt`,
        urlList,
      }),
    });
    if (!response.ok) throw new Error(`IndexNow answered HTTP ${response.status}`);
    console.log(`Submitted ${urlList.length} pages:\n${urlList.join("\n")}`);
  }
}
