import fs from "node:fs/promises";
import path from "node:path";

type ContentCollection = "blog" | "changelog";

interface ContentSource {
  fileName: string;
  source: string;
}

const CONTENT_ROOT = path.join(process.cwd(), "content");
const OUTPUT_FILE = path.join(process.cwd(), "lib", "generated", "content-sources.json");
const COLLECTIONS: Record<ContentCollection, string> = {
  blog: path.join(CONTENT_ROOT, "blog"),
  changelog: path.join(CONTENT_ROOT, "changelog"),
};

async function getMarkdownFiles(directory: string): Promise<string[]> {
  let directoryEntries;
  try {
    directoryEntries = await fs.readdir(directory, { withFileTypes: true, encoding: "utf8" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const nested = await Promise.all(
    directoryEntries.map(async (entry) => {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return getMarkdownFiles(fullPath);
      }

      return /\.(md|mdx)$/.test(entry.name) ? [fullPath] : [];
    }),
  );

  return nested.flat();
}

async function loadCollection(collection: ContentCollection): Promise<ContentSource[]> {
  const files = (await getMarkdownFiles(COLLECTIONS[collection])).sort((left, right) =>
    left.localeCompare(right),
  );

  return Promise.all(
    files.map(async (fullPath) => ({
      fileName: path.basename(fullPath),
      source: await fs.readFile(fullPath, "utf8"),
    })),
  );
}

async function main() {
  const bundled = {
    blog: await loadCollection("blog"),
    changelog: await loadCollection("changelog"),
  };

  await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
  await fs.writeFile(OUTPUT_FILE, `${JSON.stringify(bundled, null, 2)}\n`, "utf8");
  console.log(
    `Bundled ${bundled.blog.length} blog post${bundled.blog.length === 1 ? "" : "s"} and ${bundled.changelog.length} changelog ${bundled.changelog.length === 1 ? "entry" : "entries"} into ${OUTPUT_FILE}.`,
  );
}

await main();
