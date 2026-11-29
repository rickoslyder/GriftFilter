"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ReactNode, useMemo } from "react";

const BUILD_PLACEHOLDER_CONVEX_URL = "https://build-placeholder.convex.cloud";

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const convex = useMemo(() => {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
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
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <div
          role="alert"
          className="max-w-md rounded-lg border border-border bg-card p-6 text-center shadow-sm space-y-3"
        >
          <h1 className="text-xl font-semibold">Configuration required</h1>
          <p className="text-sm text-muted-foreground">
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              NEXT_PUBLIC_CONVEX_URL
            </code>{" "}
            is not set. Configure this environment variable and reload the application to connect to
            the backend.
          </p>
        </div>
      </div>
    );
  }

  return <ConvexProvider client={convex}>{children}</ConvexProvider>;
}
