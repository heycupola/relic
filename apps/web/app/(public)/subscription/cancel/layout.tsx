import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Payment cancelled" };

export default function CancelLayout({ children }: { children: ReactNode }) {
  return children;
}
