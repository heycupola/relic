"use client";

import { createContext, type ReactNode, type RefObject, useRef } from "react";

// Only a mounted, visible hero can defer navigation for the Markdown reveal.
type StartTransition = (navigate: () => void) => boolean;
export const HeroTransition = createContext<RefObject<StartTransition | null> | null>(null);

export function HeroTransitionProvider({ children }: { children: ReactNode }) {
  const start = useRef<StartTransition | null>(null);
  return <HeroTransition value={start}>{children}</HeroTransition>;
}
