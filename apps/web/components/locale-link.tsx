"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { useLocalePath } from "@/lib/i18n";

/**
 * A link to a page of this site. A reader who came in on the address of a language, such as /de,
 * goes on to that language's address of the page, when the page has one.
 */
export function LocaleLink({
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const localePath = useLocalePath();
  return <Link href={localePath(href)} {...props} />;
}
