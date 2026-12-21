import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// Read the same skill distributed from GitHub while the repository is available at build time.
export const dynamic = "force-static";

export async function GET() {
  const skill = await readFile(resolve(process.cwd(), "../../skills/relic/SKILL.md"), "utf8");
  return new Response(skill, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": 'inline; filename="SKILL.md"',
      "X-Robots-Tag": "noindex",
    },
  });
}
