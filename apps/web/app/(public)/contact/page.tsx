import { ContactChannels } from "@/components/contact";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { pageMetadata, pageSchema } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { localizedPage } from "@/lib/localized-page";
import { CONTACT_PATH, ogImagePath } from "@/lib/site";
import { CONTACT_DESCRIPTION, CONTACT_TITLE, CONTACT_UPDATED } from "@/lib/site-copy";

const imagePath = ogImagePath("contact");

function getPage() {
  return localizedPage(
    {
      path: CONTACT_PATH,
      title: "Contact Relic — sales, support, and security",
      description: CONTACT_DESCRIPTION,
      name: CONTACT_TITLE,
    },
    { name: "contact.title", description: "contact.description" },
  );
}

export async function generateMetadata() {
  return pageMetadata({ ...(await getPage()), imagePath });
}

export default async function ContactPage() {
  const page = await getPage();

  return (
    <ContentPageShell>
      <JsonLd data={pageSchema({ ...page, imagePath, updated: CONTACT_UPDATED })} />
      <ContentHero
        title={<Trans id="contact.title" />}
        artwork="keycap"
        description={<Trans id="contact.description" />}
      />
      <ContactChannels />
    </ContentPageShell>
  );
}
