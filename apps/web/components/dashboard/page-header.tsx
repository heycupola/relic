interface PageHeaderProps {
  title: string;
  description: string;
}

export function PageHeader({ title, description }: PageHeaderProps) {
  return (
    <header className="space-y-2">
      <h1 className="text-3xl leading-tight font-[550] tracking-[-0.04em] text-balance wrap-anywhere sm:text-4xl">
        {title}
      </h1>
      <p className="text-sm leading-relaxed text-pretty text-foreground/65 sm:text-base">
        {description}
      </p>
    </header>
  );
}
