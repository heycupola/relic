import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Subscription status" };

export default function SuccessLayout({ children }: { children: ReactNode }) {
  return children;
}
