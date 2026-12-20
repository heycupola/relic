import type { Metadata } from "next";
import { ContentPageShell } from "@/components/content-page-shell";
import { FAQ } from "@/components/faq";
import { Features } from "@/components/features";
import { Hero } from "@/components/hero";
import { HeroTransitionProvider } from "@/components/hero-art/transition";
import { InstallSection } from "@/components/install-section";
import { Pricing } from "@/components/pricing";
import { FREE_PRICE_USD, PRO_PRICE_USD } from "@/lib/plans";
import {
  getAbsoluteUrl,
  SITE_BRAND_NAME,
  SITE_DESCRIPTION,
  SITE_FAQS,
  SITE_NAME,
  SITE_URL,
} from "@/lib/site";

export const metadata: Metadata = {
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
    types: { "text/markdown": "/index.md" },
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}#organization`,
      name: SITE_BRAND_NAME,
      url: SITE_URL,
      logo: getAbsoluteUrl("/apple-icon.png"),
      sameAs: [
        "https://github.com/heycupola/relic",
        "https://x.com/heycupola",
        "https://docs.withrelic.com",
      ],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}#website`,
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: "en-US",
      publisher: {
        "@id": `${SITE_URL}#organization`,
      },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}#software-application`,
      name: SITE_BRAND_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web, macOS, Linux, Windows",
      featureList: [
        "End-to-end encrypted secrets management on your device",
        "Memory-safe Rust runner with zero .env files on disk",
        "Built-in MCP server for Cursor, Claude Code, Codex, and Zed",
        "Direct secret sync to Vercel, Cloudflare Workers, GitHub Actions, and Fly.io",
        "Leak guard pre-commit hooks, secret history, rollback, and key rotation",
        "CLI, TUI, VS Code / Cursor extension, and web dashboard",
        "Encrypted secret sharing for teams and OIDC CI/CD pipelines",
      ],
      offers: [
        {
          "@type": "Offer",
          name: "Free",
          price: String(FREE_PRICE_USD),
          priceCurrency: "USD",
        },
        {
          "@type": "Offer",
          name: "Pro",
          price: String(PRO_PRICE_USD),
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: String(PRO_PRICE_USD),
            priceCurrency: "USD",
            unitCode: "MON",
            billingDuration: "P1M",
          },
        },
      ],
      publisher: {
        "@id": `${SITE_URL}#organization`,
      },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}#faq`,
      mainEntity: SITE_FAQS.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: faq.answer,
        },
      })),
    },
  ],
};

const structuredDataJson = JSON.stringify(structuredData).replace(/</g, "\\u003c");

export default function Home() {
  return (
    <HeroTransitionProvider>
      <ContentPageShell>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: structuredDataJson }}
        />
        <Hero artwork="hybrid-refined" />
        <InstallSection />
        <Features />
        <Pricing />
        <FAQ />
      </ContentPageShell>
    </HeroTransitionProvider>
  );
}
