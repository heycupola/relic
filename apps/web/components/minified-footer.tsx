import Link from "next/link";
import { SITE_DOCS_URL, SITE_RELEASES_URL, SITE_STATUS_URL } from "@/lib/site";
import { focusRing } from "@/lib/styles";

const externalLinks = [
  { href: SITE_DOCS_URL, label: "Docs" },
  { href: SITE_RELEASES_URL, label: "Binaries" },
  { href: SITE_STATUS_URL, label: "Status" },
];

const footerLink = `inline-flex min-h-11 items-center py-1 transition-colors hover:text-foreground ${focusRing}`;

export function MinifiedFooter() {
  return (
    <footer className="border-t border-border pb-[env(safe-area-inset-bottom)]">
      <div className="site-container flex flex-col gap-2 py-5 text-[13px] text-foreground/65 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:py-6">
        <p>
          © {new Date().getFullYear()} Relic by{" "}
          <a
            href="https://cupo.la"
            target="_blank"
            rel="noopener noreferrer"
            className={footerLink}
          >
            Cupola
          </a>
        </p>
        <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-4 gap-y-1 sm:gap-x-5">
          {externalLinks.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={footerLink}
            >
              {label}
            </a>
          ))}
          <a href="mailto:support@withrelic.com" className={footerLink}>
            Support
          </a>
          <Link href="/privacy-policy" className={footerLink}>
            Privacy
          </Link>
          <Link href="/terms-of-service" className={footerLink}>
            Terms
          </Link>
        </nav>
      </div>
    </footer>
  );
}
