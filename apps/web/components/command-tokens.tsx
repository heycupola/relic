import type { ReactNode } from "react";

/** Keep flags and other space-separated command tokens from breaking mid-word. */
export function CommandTokens({ text }: { text: string }): ReactNode {
  return text.split(/(\s+)/).map((part, index) =>
    /^\s+$/.test(part) ? (
      part
    ) : (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ),
  );
}

export function wrapInlineCode(children: ReactNode): ReactNode {
  if (typeof children === "string" || typeof children === "number") {
    return <CommandTokens text={String(children)} />;
  }
  if (Array.isArray(children) && children.every((child) => typeof child === "string")) {
    return <CommandTokens text={children.join("")} />;
  }
  return children;
}
