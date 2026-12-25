import type { Metadata } from "next";
import { AgentsHome } from "@/components/agents-home";
import { Clients } from "@/components/clients";
import { ContentCta } from "@/components/content-cta";
import { ContentPageShell } from "@/components/content-page-shell";
import { FAQ } from "@/components/faq";
import { Features, HowItWorks } from "@/components/features";
import { FollowSecret } from "@/components/follow-secret";
import { Hero } from "@/components/hero";
import { HeroTransitionProvider } from "@/components/hero-art/transition";
import { ImportHome } from "@/components/import-home";
import { JsonLd } from "@/components/json-ld";
import { Pricing } from "@/components/pricing";
import { SectionGap } from "@/components/section-wrapper";
import { Trust } from "@/components/trust";
import { pageMetadata, publisher } from "@/lib/content-seo";
import {
  PRO_PRICE_USD,
  PRO_YEARLY_PRICE_USD,
  TEAM_MIN_PEOPLE,
  TEAM_PRICE_PER_PERSON_USD,
} from "@/lib/plans";
import {
  getAbsoluteUrl,
  ogImagePath,
  SITE_BRAND_NAME,
  SITE_DESCRIPTION,
  SITE_FAQS,
  SITE_GITHUB_URL,
  SITE_NAME,
  SITE_PROFILES,
  SITE_RELEASES_URL,
  SITE_SLOGAN,
  SITE_TITLE,
  SITE_URL,
  SITE_X_URL,
} from "@/lib/site";

const imagePath = ogImagePath("home");

export const metadata: Metadata = pageMetadata({
  path: "/",
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  imagePath,
});

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      ...publisher,
      slogan: SITE_SLOGAN,
      sameAs: [...SITE_PROFILES, SITE_X_URL],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      inLanguage: "en-US",
      publisher: {
        "@id": publisher["@id"],
      },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#software-application`,
      name: SITE_BRAND_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web, macOS, Linux, Windows",
      image: getAbsoluteUrl(imagePath),
      downloadUrl: SITE_RELEASES_URL,
      releaseNotes: getAbsoluteUrl("/changelog"),
      license: `${SITE_GITHUB_URL}/blob/HEAD/LICENSE`,
      featureList: [
        "End-to-end encrypted secrets management on your device",
        "Memory-safe Rust runner with zero .env files on disk",
        "MCP for coding agents with key checks and locally approved, status-only runs",
        "Direct secret sync to Vercel, Cloudflare Workers, GitHub Actions, and Fly.io",
        "Leak guard pre-commit hooks, secret history, rollback, and key rotation",
        "CLI, TUI, web vault, VS Code / Cursor extension, Chrome extension, and macOS menu bar app",
        "Protected environments with second-member approval and break-glass overrides",
        "SSO and SCIM provisioning for Okta and Microsoft Entra ID",
        "Automatic credential rotation for Stripe, AWS, and PostgreSQL",
        "Kubernetes External Secrets provider and Terraform provider",
        "Encrypted secret sharing for teams and OIDC CI/CD pipelines",
        "Personal vault, application profiles, and time-limited access",
      ],
      offers: [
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
        {
          "@type": "Offer",
          name: "Pro, yearly",
          price: String(PRO_YEARLY_PRICE_USD),
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: String(PRO_YEARLY_PRICE_USD),
            priceCurrency: "USD",
            unitCode: "ANN",
            billingDuration: "P1Y",
          },
        },
        {
          "@type": "Offer",
          name: "Team",
          price: String(TEAM_PRICE_PER_PERSON_USD),
          priceCurrency: "USD",
          eligibleQuantity: { "@type": "QuantitativeValue", minValue: TEAM_MIN_PEOPLE },
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: String(TEAM_PRICE_PER_PERSON_USD),
            priceCurrency: "USD",
            unitText: "person per month",
            billingDuration: "P1M",
          },
        },
      ],
      publisher: {
        "@id": publisher["@id"],
      },
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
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

export default function Home() {
  return (
    <HeroTransitionProvider>
      <ContentPageShell>
        <JsonLd data={structuredData} />
        <Hero artwork="hybrid-refined" />
        <SectionGap />
        <AgentsHome />
        <SectionGap />
        <HowItWorks />
        <SectionGap />
        <FollowSecret />
        <SectionGap />
        <Features />
        <SectionGap />
        <ImportHome />
        <SectionGap />
        <Clients />
        <SectionGap />
        <Trust />
        <SectionGap />
        <Pricing />
        <SectionGap />
        <FAQ />
        <SectionGap />
        <ContentCta
          titleId="common.install"
          descriptionId="editorial.installDescription"
          place="home"
        />
      </ContentPageShell>
    </HeroTransitionProvider>
  );
}
