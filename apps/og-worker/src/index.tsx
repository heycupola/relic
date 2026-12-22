import { cache, ImageResponse } from "@cf-wasm/og/workerd";
import {
  AGENTS_DESCRIPTION,
  AGENTS_TITLE,
  BLOG_DESCRIPTION,
  CHANGELOG_DESCRIPTION,
  LEGAL_PAGES,
  type LegalSlug,
  OG_VERSION,
  SITE_DESCRIPTION,
  SITE_SLOGAN,
} from "../../web/lib/site-copy";
import book from "../../web/public/relic-book.png";
import keycap from "../../web/public/relic-keycap.png";
import layers from "../../web/public/relic-layers.png";
import geistSans400 from "../assets/geist-sans-400.bin";
import geistSans600 from "../assets/geist-sans-600.bin";
import lock from "../assets/lock.bin";

const OG_SIZE = {
  width: 1200,
  height: 630,
} as const;

const BG = "#0a0a0a";
const FG = "#fafaf9";
const MUTED = "#b4b4b7";
const INK = "#baa7ff";
const RULE = "1px solid #29292c";
const CACHE_CONTROL = "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800";
const CACHE_NAME = `relic-og-v${OG_VERSION}`;

const FONTS = [
  { name: "Geist", data: geistSans400, weight: 400, style: "normal" },
  { name: "Geist", data: geistSans600, weight: 600, style: "normal" },
] as const;

type StaticPageType = "home" | "agents" | "blog-index" | "changelog-index" | LegalSlug;
type EntryPageType = "blog-entry" | "changelog-entry";

interface OgImageOptions {
  type: StaticPageType | EntryPageType;
  title: string;
  description: string;
  footer?: string;
}

const STATIC_IMAGES: Record<Exclude<StaticPageType, LegalSlug>, OgImageOptions> = {
  home: {
    type: "home",
    title: SITE_SLOGAN,
    description: SITE_DESCRIPTION,
  },
  agents: {
    type: "agents",
    title: AGENTS_TITLE,
    description: AGENTS_DESCRIPTION,
  },
  "blog-index": {
    type: "blog-index",
    title: "Blog",
    description: BLOG_DESCRIPTION,
  },
  "changelog-index": {
    type: "changelog-index",
    title: "Changelog",
    description: CHANGELOG_DESCRIPTION,
  },
};

function stripControlCharacters(value: string): string {
  return Array.from(value, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 ? " " : char;
  }).join("");
}

function normalizeText(value: string | null, maxLength: number, fallback = ""): string {
  const normalized = stripControlCharacters(value ?? fallback)
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return fallback;
  const points = Array.from(normalized);
  if (points.length <= maxLength) return normalized;
  return `${points
    .slice(0, maxLength - 1)
    .join("")
    .trimEnd()}…`;
}

function createBadRequest(message: string): Response {
  return new Response(message, {
    status: 400,
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=60",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

function resolveImageOptions(url: URL): OgImageOptions | Response {
  const type = url.searchParams.get("type");
  if (!type) return createBadRequest("Missing type");

  if (type === "home" || type === "agents" || type === "blog-index" || type === "changelog-index") {
    return STATIC_IMAGES[type];
  }

  if (type === "privacy-policy" || type === "terms-of-service" || type === "dpa") {
    return { type, ...LEGAL_PAGES[type] };
  }

  if (type === "blog-entry" || type === "changelog-entry") {
    const title = normalizeText(url.searchParams.get("title"), 140);
    if (!title) return createBadRequest("Missing title");

    return {
      type,
      title,
      description: normalizeText(url.searchParams.get("description"), 180),
      footer: normalizeText(url.searchParams.get("footer"), 58),
    };
  }

  return createBadRequest(`Unsupported type: ${type}`);
}

function getTitleFontSize(title: string): number {
  if (title.length <= 16) return 82;
  if (title.length <= 44) return 60;
  if (title.length <= 75) return 52;
  return 44;
}

function Wordmark({ height }: { height: number }) {
  return (
    <svg width={(height * 390) / 104} height={height} viewBox="0 -2 390 104" fill="none">
      <path d="M0 100V0H100V100H39V39H61V78H78V22H22V100Z" fill={FG} />
      <path
        d="M0 100V25.07H13.66L14.23 44.93L12.96 44.51Q14.51 34.37 19.23 29.72Q23.94 25.07 31.97 25.07H39.15V38.45H31.97Q26.34 38.45 22.54 40.28Q18.73 42.11 16.83 45.92Q14.93 49.72 14.93 55.77V100ZM82.11 101.69Q71.13 101.69 63.17 96.9Q55.21 92.11 50.92 83.24Q46.62 74.37 46.62 62.54Q46.62 50.7 50.92 41.9Q55.21 33.1 63.1 28.24Q70.99 23.38 81.69 23.38Q91.83 23.38 99.58 28.1Q107.32 32.82 111.62 41.69Q115.92 50.56 115.92 63.1V66.9H62.11Q62.68 77.89 67.96 83.38Q73.24 88.87 82.25 88.87Q88.87 88.87 93.24 85.77Q97.61 82.68 99.3 77.46L114.79 78.45Q111.83 88.87 103.17 95.28Q94.51 101.69 82.11 101.69ZM62.11 55.63H100.14Q99.44 45.63 94.44 40.85Q89.44 36.06 81.69 36.06Q73.66 36.06 68.52 41.06Q63.38 46.06 62.11 55.63ZM144.51 100Q137.18 100 132.68 96.2Q128.17 92.39 128.17 84.08V0H143.1V82.68Q143.1 85.21 144.44 86.48Q145.77 87.75 148.31 87.75H154.23V100ZM163.66 100V25.07H178.59V100ZM163.38 14.23V-0.7H178.87V14.23ZM226.34 101.69Q215.63 101.69 207.61 96.9Q199.58 92.11 195.21 83.24Q190.85 74.37 190.85 62.54Q190.85 50.7 195.21 41.9Q199.58 33.1 207.61 28.24Q215.63 23.38 226.34 23.38Q235.49 23.38 242.61 26.55Q249.72 29.72 254.15 35.77Q258.59 41.83 259.86 50.56L244.23 51.41Q243.1 44.08 238.31 40.21Q233.52 36.34 226.34 36.34Q216.9 36.34 211.62 43.31Q206.34 50.28 206.34 62.54Q206.34 74.79 211.62 81.76Q216.9 88.73 226.34 88.73Q233.52 88.73 238.31 84.72Q243.1 80.7 244.23 72.54L259.86 73.38Q258.59 81.97 254.15 88.31Q249.72 94.65 242.61 98.17Q235.49 101.69 226.34 101.69Z"
        fill={FG}
        transform="translate(130 0)"
      />
    </svg>
  );
}

function renderCard({ type, title, description, footer }: OgImageOptions) {
  const section = type.startsWith("blog")
    ? "Blog"
    : type.startsWith("changelog")
      ? "Changelog"
      : null;
  const illustration =
    type === "agents"
      ? keycap
      : section === "Blog"
        ? book
        : section === "Changelog"
          ? layers
          : lock;
  const label = type.endsWith("-entry")
    ? section
    : Object.hasOwn(LEGAL_PAGES, type)
      ? "Legal"
      : null;
  const imageUrl = `data:image/png;base64,${new Uint8Array(illustration).toBase64()}`;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        padding: "0 48px",
        backgroundColor: BG,
        fontFamily: "Geist",
        color: FG,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          height: 124,
          padding: "0 48px",
          borderLeft: RULE,
          borderRight: RULE,
        }}
      >
        <Wordmark height={37} />
        {label && (
          <div
            style={{
              display: "flex",
              marginLeft: 28,
              paddingLeft: 28,
              borderLeft: RULE,
              fontSize: 24,
              color: INK,
            }}
          >
            {label}
          </div>
        )}
        <div style={{ display: "flex", marginLeft: "auto", fontSize: 23, color: MUTED }}>
          withrelic.com
        </div>
      </div>
      <div style={{ display: "flex", margin: "0 -48px", borderTop: RULE }} />
      <div
        style={{
          display: "flex",
          flexGrow: 1,
          alignItems: "center",
          padding: "0 36px 20px 48px",
          borderLeft: RULE,
          borderRight: RULE,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: 640 }}>
          <div
            style={{
              display: "block",
              fontSize: getTitleFontSize(title),
              fontWeight: 600,
              letterSpacing: "-0.045em",
              lineHeight: 1.09,
              lineClamp: 4,
              wordBreak: "break-word",
              paddingBottom: "0.08em",
            }}
          >
            {title}
          </div>
          {description && (
            <div
              style={{
                display: "block",
                width: 604,
                marginTop: 20,
                fontSize: 26,
                lineHeight: 1.42,
                letterSpacing: "-0.01em",
                color: MUTED,
                lineClamp: title.length > 75 ? 2 : 3,
              }}
            >
              {description}
            </div>
          )}
          {footer && (
            <div
              style={{ display: "block", marginTop: 32, fontSize: 21, color: INK, lineClamp: 1 }}
            >
              {footer}
            </div>
          )}
        </div>
        <div style={{ display: "flex", flexGrow: 1, justifyContent: "center" }}>
          <img
            src={imageUrl}
            width={illustration === lock ? 304 : 348}
            height={illustration === lock ? 365 : 348}
            alt=""
          />
        </div>
      </div>
    </div>
  );
}

function createHeadResponse(response: Response): Response {
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export default {
  async fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/" && url.pathname !== "/og") {
      return new Response("Not found", { status: 404 });
    }

    const isLocalRequest = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    const cacheStorage = isLocalRequest ? null : await caches.open(CACHE_NAME);
    const cacheKey = new Request(url.toString(), { method: "GET" });
    const cached = cacheStorage ? await cacheStorage.match(cacheKey) : null;
    if (cached) {
      return request.method === "HEAD" ? createHeadResponse(cached) : cached;
    }

    const options = resolveImageOptions(url);
    if (options instanceof Response) {
      return options;
    }

    cache.setExecutionContext(ctx);

    const response = await ImageResponse.async(renderCard(options), {
      ...OG_SIZE,
      fonts: [...FONTS],
      headers: {
        "Cache-Control": isLocalRequest ? "no-store" : CACHE_CONTROL,
      },
    });

    if (cacheStorage) {
      ctx.waitUntil(cacheStorage.put(cacheKey, response.clone()));
    }

    return request.method === "HEAD" ? createHeadResponse(response) : response;
  },
} satisfies ExportedHandler;
