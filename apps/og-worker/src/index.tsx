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
    <svg width={(height * 256) / 103} height={height} viewBox="0 0 256 103" fill="none">
      <path
        d="M0 102V29H16V38.6C18.2 32.1 23.6 29 30.6 29H42V43.4H33C23.61 43.4 16 51.01 16 60.4V102Z"
        fill={FG}
      />
      <path
        d="M85 28C103.61 28 117.24 39.8 120.34 57.6C120.77 60.12 121 62.76 121 65.5C121 66.89 120.94 68.26 120.83 69.6H65.24C66.67 81.52 74.38 89.5 85 89.5C93.62 89.5 100.33 84.24 103.31 75.89L117.38 83.05C111.75 95.34 99.99 103 85 103C63.76 103 49 87.62 49 65.5C49 43.38 63.76 28 85 28ZM104.06 57.6C101.59 47.81 94.45 41.5 85 41.5C75.55 41.5 68.41 47.81 65.94 57.6H104.06Z"
        fill={FG}
      />
      <path d="M129 102V0H145V102Z" fill={FG} />
      <path
        d="M156 102V29H172V102ZM164 21.2A10.6 10.6 0 1 0 164 0A10.6 10.6 0 0 0 164 21.2Z"
        fill={FG}
      />
      <path
        d="M219.5 28C237.19 28 250.45 38.38 254.62 54.35L239.38 58.64C237.1 48.26 229.57 41.5 219.5 41.5C207.35 41.5 198.9 51.34 198.9 65.5C198.9 79.66 207.35 89.5 219.5 89.5C229.57 89.5 237.1 82.74 239.38 72.36L254.62 76.65C250.45 92.62 237.19 103 219.5 103C197.96 103 183 87.62 183 65.5C183 43.38 197.96 28 219.5 28Z"
        fill={FG}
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
