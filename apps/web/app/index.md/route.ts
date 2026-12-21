import { SITE_URL } from "@/lib/site";
import { INDEX_MARKDOWN } from "@/lib/site-markdown";

export const dynamic = "force-static";

export function GET() {
  return new Response(INDEX_MARKDOWN, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${SITE_URL}/>; rel="canonical"`,
    },
  });
}
