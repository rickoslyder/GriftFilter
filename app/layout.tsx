import type { Metadata } from "next";
import { ConvexClientProvider } from "@/components/convex-provider";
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
    <html lang="en">
      <body className="min-h-screen bg-background font-sans antialiased">
        <ConvexClientProvider>
          <div className="relative flex min-h-screen flex-col">
            <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
              <div className="container flex h-14 items-center">
                <a href="/" className="flex items-center space-x-2">
                  <span className="text-xl font-bold">GriftFilter</span>
                  <span className="text-xs text-muted-foreground">Beta</span>
                </a>
                <nav className="ml-auto flex items-center space-x-4 text-sm">
                  <a href="/" className="text-muted-foreground hover:text-foreground">
                    Analyze
                  </a>
                  <a href="/leaderboard" className="text-muted-foreground hover:text-foreground">
                    Leaderboard
                  </a>
                </nav>
              </div>
            </header>
            <main className="flex-1">{children}</main>
            <footer className="border-t py-6 md:py-0">
              <div className="container flex h-14 items-center justify-between text-sm text-muted-foreground">
                <p>Built with Claude Agent SDK</p>
                <p>Analyses are AI-generated and may contain errors</p>
              </div>
            </footer>
          </div>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
