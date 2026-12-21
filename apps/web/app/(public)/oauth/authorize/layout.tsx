import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Authorize CLI access",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function AuthorizeLayout({ children }: { children: ReactNode }) {
  return children;
}
