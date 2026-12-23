import { FileText } from "lucide-react";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import {
  EnterpriseContact,
  EnterpriseDeployments,
  EnterpriseFormLink,
  EnterpriseSecurity,
  EnterpriseSteps,
} from "@/components/enterprise";
import { JsonLd } from "@/components/json-ld";
import { SectionGap } from "@/components/section-wrapper";
import { breadcrumbs, pageMetadata, publisher } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { ENTERPRISE_DOCS_URL, ENTERPRISE_PATH, getAbsoluteUrl, ogImagePath } from "@/lib/site";
import { ENTERPRISE_DESCRIPTION, ENTERPRISE_TITLE, ENTERPRISE_UPDATED } from "@/lib/site-copy";

const imagePath = ogImagePath("enterprise");
const title = "Relic Enterprise — dedicated and self-hosted secret management";

export const metadata = pageMetadata({
  path: ENTERPRISE_PATH,
  title,
  description: ENTERPRISE_DESCRIPTION,
  imagePath,
});

const page = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: title,
  description: ENTERPRISE_DESCRIPTION,
  url: getAbsoluteUrl(ENTERPRISE_PATH),
  inLanguage: "en-US",
  dateModified: ENTERPRISE_UPDATED,
  image: getAbsoluteUrl(imagePath),
  publisher,
};

export default function EnterprisePage() {
  return (
    <ContentPageShell>
      <JsonLd data={[page, breadcrumbs({ name: ENTERPRISE_TITLE, path: ENTERPRISE_PATH })]} />
      <ContentHero
        title={<Trans id="enterprise.title" />}
        artwork="safe"
        description={<Trans id="enterprise.description" />}
        action={<EnterpriseFormLink />}
        links={[
          {
            href: ENTERPRISE_DOCS_URL,
            label: <Trans id="enterprise.docs" />,
            external: true,
            icon: <FileText aria-hidden="true" className="size-4" />,
          },
        ]}
      />
      <SectionGap />
      <EnterpriseDeployments />
      <SectionGap />
      <EnterpriseSecurity />
      <SectionGap />
      <EnterpriseSteps />
      <SectionGap />
      <EnterpriseContact />
    </ContentPageShell>
  );
}
