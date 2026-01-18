"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ReactNode, useMemo } from "react";

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const convex = useMemo(() => {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (!url) {
      // Return a placeholder during build - the app won't work but build will pass
      console.warn("NEXT_PUBLIC_CONVEX_URL not set - Convex features disabled");
      return null;
    }
    return new ConvexReactClient(url);
  }, []);

  if (!convex) {
    // During build or without config, render children without Convex
    return <>{children}</>;
  }

  return <ConvexProvider client={convex}>{children}</ConvexProvider>;
}
