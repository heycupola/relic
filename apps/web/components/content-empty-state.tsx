import Link from "next/link";
import type { ReactNode } from "react";
import { secondaryButton } from "@/lib/styles";

interface EmptyStateAction {
  href: string;
  label: ReactNode;
  external?: boolean;
}

interface ContentEmptyStateProps {
  title: ReactNode;
  description: ReactNode;
  actions?: EmptyStateAction[];
}

export function ContentEmptyState({ title, description, actions = [] }: ContentEmptyStateProps) {
  return (
    <div className="py-12 text-center sm:py-16">
      <h2 className="site-heading">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-foreground/60 text-pretty">
        {description}
      </p>
      {actions.length > 0 && (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {actions.map((action) => (
            <Link
              key={action.href}
              href={action.href}
              target={action.external ? "_blank" : undefined}
              rel={action.external ? "noopener noreferrer" : undefined}
              className={`px-4 py-2.5 text-sm font-medium ${secondaryButton}`}
            >
              {action.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
