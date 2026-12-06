import Link from "next/link";
import { SITE_DOCS_URL, SITE_RELEASES_URL, SITE_STATUS_URL } from "@/lib/site";

const footerLinks: ReadonlyArray<{ href: string; label: string; external?: boolean }> = [
  { href: SITE_DOCS_URL, label: "Docs", external: true },
  { href: SITE_RELEASES_URL, label: "Binaries", external: true },
  { href: SITE_STATUS_URL, label: "Status", external: true },
];

export function MinifiedFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5 lg:px-12">
        <p>
          © {new Date().getFullYear()} Relic by{" "}
          <a
            href="https://cupo.la"
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            Cupola
          </a>
        </p>
        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {footerLinks.map((link) =>
            link.external ? (
              <Link
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
              >
                {link.label}
              </Link>
            ) : (
              <Link
                key={link.href}
                href={link.href}
                className="transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
              >
                {link.label}
              </Link>
            ),
          )}
          <a
            href="mailto:support@withrelic.com"
            className="transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            Support
          </a>
          <Link
            href="/privacy-policy"
            className="transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            Privacy
          </Link>
          <Link
            href="/terms-of-service"
            className="transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            Terms
          </Link>
        </nav>
      </div>
    </footer>
  );
}
