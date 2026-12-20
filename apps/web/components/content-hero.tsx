import Link from "next/link";
import type React from "react";
import { focusRing } from "@/lib/styles";

export interface ContentHeroLink {
  href: string;
  label: string;
  icon?: React.ReactNode;
  external?: boolean;
}

interface ContentHeroProps {
  title: string;
  description: string;
  links?: ContentHeroLink[];
  children?: React.ReactNode;
}

export function ContentHero({ title, description, links = [], children }: ContentHeroProps) {
  return (
    <section aria-labelledby="content-hero-title" className="border-b border-border">
      <div className="site-container site-enter py-12 sm:py-16">
        <div className="grid items-center gap-4 md:grid-cols-[1fr_auto]">
          <h1
            id="content-hero-title"
            className="text-4xl font-[550] tracking-[-0.045em] sm:text-5xl"
          >
            {title}
          </h1>
          <p className="max-w-2xl text-pretty text-foreground/65 sm:text-lg md:col-span-2">
            {description}
          </p>
          {links.length > 0 && (
            <div className="flex flex-wrap gap-x-5 md:col-start-2 md:row-start-1">
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  target={link.external ? "_blank" : undefined}
                  rel={link.external ? "noopener noreferrer" : undefined}
                  className={`inline-flex items-center gap-1.5 py-2 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
                >
                  {link.icon}
                  {link.label}
                </Link>
              ))}
            </div>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}
