import type { Metadata } from "next";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { ConvexClientProvider } from "@/components/convex-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import "./globals.css";

export const metadata: Metadata = {
  title: "GriftFilter - AI YouTube Content Analysis",
  description: "The AI that tells you which YouTube gurus are full of shit (and extracts the 2% that isn't)",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://i.ytimg.com" />
        <link rel="dns-prefetch" href="https://i.ytimg.com" />
      </head>
      <body className="min-h-screen bg-background font-sans antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-4 focus:bg-background focus:text-foreground"
        >
          Skip to main content
        </a>
        <NuqsAdapter>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <ConvexClientProvider>
          <div className="relative flex min-h-screen flex-col">
            <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
              <div className="container flex h-14 items-center">
                <a href="/" className="flex items-center space-x-2">
                  <span className="text-lg sm:text-xl font-bold">GriftFilter</span>
                  <span className="hidden sm:inline text-xs text-muted-foreground">Beta</span>
                </a>
                <nav className="ml-auto flex items-center space-x-2 sm:space-x-4 text-sm">
                  <a href="/" className="text-muted-foreground hover:text-foreground">
                    Analyze
                  </a>
                  <a href="/leaderboard" className="text-muted-foreground hover:text-foreground">
                    <span className="hidden sm:inline">Leaderboard</span>
                    <span className="sm:hidden">Board</span>
                  </a>
                  <a href="/about" className="text-muted-foreground hover:text-foreground">
                    About
                  </a>
                  <ThemeToggle />
                </nav>
              </div>
            </header>
            <main id="main-content" className="flex-1">{children}</main>
            <footer className="border-t py-6 md:py-0">
              <div className="container flex h-14 items-center justify-between text-sm text-muted-foreground">
                <p>Built with Claude Agent SDK</p>
                <p>Analyses are AI-generated and may contain errors</p>
              </div>
            </footer>
          </div>
          </ConvexClientProvider>
        </ThemeProvider>
        </NuqsAdapter>
      </body>
    </html>
  );
}
