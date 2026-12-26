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
import { pageMetadata, pageSchema } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { localizedPage } from "@/lib/localized-page";
import { ENTERPRISE_DOCS_URL, ENTERPRISE_PATH, ogImagePath } from "@/lib/site";
import { ENTERPRISE_DESCRIPTION, ENTERPRISE_TITLE, ENTERPRISE_UPDATED } from "@/lib/site-copy";

const imagePath = ogImagePath("enterprise");

function getPage() {
  return localizedPage(
    {
      path: ENTERPRISE_PATH,
      title: "Relic Enterprise — dedicated and self-hosted secret management",
      description: ENTERPRISE_DESCRIPTION,
      name: ENTERPRISE_TITLE,
    },
    { name: "enterprise.title", description: "enterprise.description" },
  );
}

export async function generateMetadata() {
  return pageMetadata({ ...(await getPage()), imagePath });
}

export default async function EnterprisePage() {
  const page = await getPage();

  return (
    <ContentPageShell>
      <JsonLd data={pageSchema({ ...page, imagePath, updated: ENTERPRISE_UPDATED })} />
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
