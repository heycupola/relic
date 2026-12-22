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
import geistSans400 from "../assets/geist-sans-400.bin";
import geistSans600 from "../assets/geist-sans-600.bin";
import seal from "../assets/seal.bin";

const OG_SIZE = {
  width: 1200,
  height: 630,
} as const;

const BG = "#07050d";
const FG = "#f8f5fd";
const MUTED = "#a79fc0";
const INK = "#beadf9";
const RULE = "1px solid #241d43";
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

function Lockup({ height }: { height: number }) {
  return (
    <svg width={(height * 252.771) / 72} height={height} viewBox="0 0 252.771 72" fill="none">
      <g fill={FG}>
        <g transform="translate(-14 -14)">
          <path d="M36 83.166A36 36 0 1 1 81.733 33H58A22 22 0 0 0 36 55Z" />
          <path d="M44 85.496V55A14 14 0 0 1 58 41H84.857A36 36 0 0 1 44 85.496Z" />
        </g>
        <g transform="translate(88.098 65.2) scale(0.081301)">
          <path d="M48 0V-303C48 -428.92 155 -531 287 -531H360V-425H287C219.62 -425 165 -370.38 165 -303V0Z" />
          <path d="M689.209026847089 8.910672973467653Q599.1922991895984 8.910672973467653 534.1074226051792 -24.771308410509796Q469.02254602075993 -58.45328979448725 434.002812745827 -119.45861559974276Q398.9830794708941 -180.46394140499825 398.9830794708941 -262.1972604963605Q398.9830794708941 -347.29184557795145 434.2207849746093 -408.9944996297644Q469.4584904783244 -470.69715368157733 534.4313206761292 -504.2998290963469Q599.4041508739341 -537.9025045111165 687.8235679864968 -537.9025045111165Q783.2002614632568 -537.9025045111165 847.9504241802103 -500.96852984228406Q912.700586897164 -464.0345551734516 943.4416392640851 -397.37065649436664Q974.182691631006 -330.70675781528166 966.8214256407774 -240.44300562057163H519.0866718516343Q520.514661476414 -187.6345624961057 542.0152541906722 -151.31162584513024Q563.5158469049304 -114.98868919415477 602.487065597281 -96.04791398412743Q641.4582842896316 -77.10713877410008 693.0968071211524 -77.10713877410008Q751.6540932593196 -77.10713877410008 793.7652014786893 -100.41924009626682Q835.876309698059 -123.73134141843356 847.3963231270973 -162.0275330750307H961.8067770815809Q952.484159649297 -109.24367101547479 914.8631280340683 -70.87577904903132Q877.2420964188397 -32.50788708258786 819.1379242410587 -11.798607054560101Q761.0337520632777 8.910672973467653 689.209026847089 8.910672973467653ZM517.416136817359 -302.3917460858223 510.66801535977106 -313.1851524565453H857.7203945373697L849.4296562587622 -302.40369786729264Q850.0043634117087 -352.45877978574737 830.1790778873093 -386.1142871761342Q810.3537923629099 -419.7697945665211 774.0232384044764 -436.93451789606587Q737.6926844460429 -454.0992412256106 687.8235679864968 -454.0992412256106Q637.2904173474718 -454.0992412256106 599.9151998757723 -435.801177441747Q562.5399824040726 -417.5031136578834 541.5967032879344 -383.5169375666202Q520.653424171796 -349.53076147535694 517.416136817359 -302.3917460858223Z" />
          <path d="M1043.781899690628 0.0V-729.0H1161.0576209425926V0.0Z" />
          <path d="M1267.42 0V-531H1384.42V0ZM1254.92 -658A71 71 0 1 1 1396.92 -658A71 71 0 1 1 1254.92 -658Z" />
          <path d="M1746.4508489072323 8.914306640625Q1680.1493510007858 8.914306640625 1626.8152170032263 -10.152012974023819Q1573.4810830056667 -29.218332588672638 1535.690319404006 -65.52578438818455Q1497.8995558023453 -101.83323618769646 1477.7921772450209 -152.2932581603527Q1457.6847986876965 -202.75328013300896 1457.6847986876965 -264.97272711992264Q1457.6847986876965 -327.7887513935566 1478.7407246083021 -378.1602113544941Q1499.7966505289078 -428.5316713154316 1538.5811196267605 -464.22369579970837Q1577.3655887246132 -499.91572028398514 1631.5928678810596 -519.0865832865238Q1685.820147037506 -538.2574462890625 1752.0108405351639 -538.2574462890625Q1828.409439444542 -538.2574462890625 1887.2018076777458 -514.0779773294926Q1945.9941759109497 -489.89850836992264 1981.3071819096804 -446.76870431005955Q2016.620187908411 -403.63890025019646 2022.1400853693485 -345.9748219847679H1906.3147327005863Q1897.951471120119 -378.5973924398422 1876.0215158313513 -400.4852078706026Q1854.0915605425835 -422.373023301363 1822.123448446393 -433.6397902518511Q1790.1553363502026 -444.9065572023392 1750.8656122982502 -444.9065572023392Q1710.0409407019615 -444.9065572023392 1677.4636623114347 -432.08833761513233Q1644.886383920908 -419.2701180279255 1622.191856995225 -395.22797816991806Q1599.497330069542 -371.18583831191063 1587.4209494888783 -338.3591623902321Q1575.3445689082146 -305.53248646855354 1575.3445689082146 -264.51557379961014Q1575.3445689082146 -207.8289125263691 1596.4763182103634 -167.37030419707298Q1617.6080675125122 -126.91169586777687 1656.6315483301878 -105.6741391569376Q1695.6550291478634 -84.43658244609833 1749.4130818843842 -84.43658244609833Q1790.7405729591846 -84.43658244609833 1823.8012301176786 -97.50960414111614Q1856.8618872761726 -110.58262583613396 1879.0935235768557 -134.08698298037052Q1901.3251598775387 -157.5913401246071 1908.5284423828125 -189.3396311402321H2025.488596111536Q2019.1207116246223 -129.17040625214577 1980.5449217259884 -84.48806864023209Q1941.9691318273544 -39.805731028318405 1881.3539211004972 -15.445712193846703Q1820.73871037364 8.914306640625 1746.4508489072323 8.914306640625Z" />
        </g>
      </g>
    </svg>
  );
}

function renderCard({ type, title, description, footer }: OgImageOptions) {
  const section = type.startsWith("blog")
    ? "Blog"
    : type.startsWith("changelog")
      ? "Changelog"
      : null;
  const label = type.endsWith("-entry")
    ? section
    : Object.hasOwn(LEGAL_PAGES, type)
      ? "Legal"
      : null;
  const imageUrl = `data:image/png;base64,${new Uint8Array(seal).toBase64()}`;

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
        <Lockup height={48} />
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
          <img src={imageUrl} width={380} height={380} alt="" />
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
