import { type NextRequest, NextResponse } from "next/server";
import { SESSION_HINT_COOKIE } from "@/lib/cookies";
import { LOCALE_HEADER, localeRoute } from "@/lib/i18n/locales";

const SESSION_COOKIE_NAMES = ["better-auth.session_token", "__Secure-better-auth.session_token"];

const EU_EEA_COUNTRIES = new Set([
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
  "CH",
  "GB",
]);

/**
 * A localized address such as /de/download shows the page at /download in German. The page and
 * the root layout learn the language from a request header, so one route serves every language.
 */
function route(request: NextRequest) {
  const found = localeRoute(request.nextUrl.pathname);

  if (!found) {
    if (!request.headers.has(LOCALE_HEADER)) return NextResponse.next();
    // The header is ours. A request cannot choose a language with it.
    const headers = new Headers(request.headers);
    headers.delete(LOCALE_HEADER);
    return NextResponse.next({ request: { headers } });
  }

  const url = request.nextUrl.clone();
  if ("redirect" in found) {
    url.pathname = found.redirect;
    return NextResponse.redirect(url);
  }

  url.pathname = found.path;
  const headers = new Headers(request.headers);
  headers.set(LOCALE_HEADER, found.locale);
  return NextResponse.rewrite(url, { request: { headers } });
}

export function proxy(request: NextRequest) {
  const response = route(request);
  if (response.headers.has("Location")) return response;
  response.headers.set("Vary", "Accept-Language, Cookie");

  const country = request.headers.get("CF-IPCountry") ?? "";
  const isEU = EU_EEA_COUNTRIES.has(country.toUpperCase());

  response.cookies.set("relic-geo", isEU ? "eu" : "other", {
    path: "/",
    sameSite: "lax",
    maxAge: 86400,
  });

  const hasSessionCookie = SESSION_COOKIE_NAMES.some((name) => request.cookies.has(name));
  if (hasSessionCookie) {
    response.cookies.set(SESSION_HINT_COOKIE, "1", { path: "/", sameSite: "lax" });
  } else if (request.cookies.has(SESSION_HINT_COOKIE)) {
    response.cookies.delete(SESSION_HINT_COOKIE);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|manifest).*)"],
};
