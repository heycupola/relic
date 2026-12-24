import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

initOpenNextCloudflareForDev();

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
// Keeps search engines away from the test copy.
const isTestCopy = Boolean(siteUrl) && siteUrl !== "https://withrelic.com";

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["convex", "@repo/backend"],

  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          ...(isTestCopy ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] : []),
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://us.i.posthog.com https://us-assets.i.posthog.com https://static.cloudflareinsights.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "img-src 'self' data: https:",
              "font-src 'self' data: https://fonts.gstatic.com",
              "connect-src 'self' https: wss: ws:",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
