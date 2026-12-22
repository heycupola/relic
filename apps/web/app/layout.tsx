import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import {
  BLOG_FEED_PATH,
  CHANGELOG_FEED_PATH,
  SITE_AUTHOR,
  SITE_AUTHOR_URL,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "@/lib/site";
import { I18nProvider } from "@/lib/i18n";
import { htmlLang, localeDirection } from "@/lib/i18n/locales";
import { getRequestI18n } from "@/lib/i18n/server";
import { themeScript } from "@/lib/theme";

import { ConvexClientProvider, PostHogProvider, ThemeProvider } from "./providers";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
const relicDisplay = localFont({
  src: "./fonts/RelicDisplayVF.woff2",
  weight: "400 600",
  variable: "--font-relic-display",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: {
    default: SITE_TITLE,
    template: `%s — ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  authors: [{ name: SITE_AUTHOR, url: SITE_AUTHOR_URL }],
  creator: SITE_AUTHOR,
  category: "Developer tools",
  referrer: "origin-when-cross-origin",
  // Only public documents opt in to indexing and social previews.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f5fd" },
    { media: "(prefers-color-scheme: dark)", color: "#07050d" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { locale, preference, messages } = await getRequestI18n();

  return (
    <html
      lang={htmlLang(locale)}
      dir={localeDirection(locale)}
      className={`${geist.variable} ${geistMono.variable} ${relicDisplay.variable}`}
      suppressHydrationWarning
    >
      <head>
        <link rel="manifest" href="/manifest.webmanifest" />
        <link
          rel="alternate"
          type="application/rss+xml"
          title="Relic Blog RSS Feed"
          href={BLOG_FEED_PATH}
        />
        <link
          rel="alternate"
          type="application/rss+xml"
          title="Relic Changelog RSS Feed"
          href={CHANGELOG_FEED_PATH}
        />
        <link rel="icon" href="/icon.svg" sizes="any" type="image/svg+xml" />
        <link rel="shortcut icon" href="/icon.svg" />
        <link
          rel="icon"
          href="/icon-light-32x32.png"
          sizes="32x32"
          type="image/png"
          media="(prefers-color-scheme: light)"
        />
        <link
          rel="icon"
          href="/icon-dark-32x32.png"
          sizes="32x32"
          type="image/png"
          media="(prefers-color-scheme: dark)"
        />
        <link rel="apple-touch-icon" href="/apple-icon.png" sizes="180x180" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans antialiased" suppressHydrationWarning>
        <I18nProvider locale={locale} preference={preference} messages={messages}>
          <PostHogProvider>
            <ConvexClientProvider>
              <ThemeProvider>{children}</ThemeProvider>
            </ConvexClientProvider>
          </PostHogProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
