"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ReactNode, useMemo } from "react";

const BUILD_PLACEHOLDER_CONVEX_URL = "https://build-placeholder.convex.cloud";

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const convex = useMemo(() => {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (url) {
      return new ConvexReactClient(url);
    }
    if (typeof window === "undefined") {
      // Allow Next.js static prerendering to succeed when NEXT_PUBLIC_CONVEX_URL is unset
      return new ConvexReactClient(BUILD_PLACEHOLDER_CONVEX_URL);
    }
    console.warn("NEXT_PUBLIC_CONVEX_URL not set - Convex features disabled");
    return null;
  }, []);

  if (!convex) {
    return <>{children}</>;
  }

  return <ConvexProvider client={convex}>{children}</ConvexProvider>;
}
