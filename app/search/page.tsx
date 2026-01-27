"use client";

export const dynamic = "force-dynamic";

import { useState, useTransition } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, Loader2, Sparkles, ArrowLeft } from "lucide-react";
import type { Id, Doc } from "@/convex/_generated/dataModel";

interface SearchResult extends Doc<"nuggets"> {
  score: number;
}

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isPending, startTransition] = useTransition();
  const [hasSearched, setHasSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const semanticSearch = useAction(api.nuggets.semanticSearch);

  const handleSearch = () => {
    if (!query.trim()) return;

    setError(null);
    startTransition(async () => {
      try {
        const searchResults = await semanticSearch({
          query: query.trim(),
          limit: 20,
        });
        setResults(searchResults as SearchResult[]);
        setHasSearched(true);
      } catch (err) {
        console.error("Search error:", err);
        setError(
          err instanceof Error
            ? err.message
            : "Search failed. Make sure OPENAI_API_KEY is configured."
        );
        setResults([]);
        setHasSearched(true);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      handleSearch();
    }
  };

  return (
    <div className="container py-10">
      {/* Navigation */}
      <a
        href="/"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to Home
      </a>

      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold flex items-center gap-3">
          <Sparkles className="h-8 w-8 text-primary" aria-hidden="true" />
          Semantic Nugget Search
        </h1>
        <p className="mt-2 text-muted-foreground">
          Search across all extracted insights using natural language. Find similar concepts,
          techniques, and advice from analyzed videos.
        </p>
      </div>

      {/* Search Input */}
      <div className="flex gap-2 mb-8">
        <Input
          type="text"
          placeholder="Search for insights... (e.g., 'how to grow an audience', 'productivity techniques')"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          className="flex-1"
        />
        <Button onClick={handleSearch} disabled={isPending || !query.trim()}>
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Search className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="ml-2">Search</span>
        </Button>
      </div>

      {/* Error Message */}
      {error && (
        <Card className="mb-8 border-red-500/50">
          <CardContent className="py-4">
            <p className="text-red-600 dark:text-red-400">{error}</p>
            <p className="text-sm text-muted-foreground mt-2">
              Vector search requires an OpenAI API key. Please add OPENAI_API_KEY to your
              environment variables.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Results */}
      {hasSearched && !error && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {results.length} results for "{query}"
          </p>

          {results.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No matching nuggets found. Try a different search term or analyze more videos.
              </CardContent>
            </Card>
          ) : (
            results.map((nugget) => (
              <Card key={nugget._id} className="border-l-4 border-l-green-500">
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-4">
                    <CardTitle className="text-base">{nugget.insight}</CardTitle>
                    <span className="shrink-0 rounded bg-muted px-2 py-1 text-xs">
                      {Math.round(nugget.score * 100)}% match
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {nugget.conditionsWhenTrue && (
                    <p className="text-sm text-muted-foreground">{nugget.conditionsWhenTrue}</p>
                  )}
                  {nugget.sourceQuote && (
                    <div className="rounded bg-muted p-3">
                      <p className="text-sm italic">"{nugget.sourceQuote}"</p>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-primary">
                      {nugget.category}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {Math.round(nugget.confidence * 100)}% confidence
                    </span>
                    {nugget.videoId && (
                      <a
                        href={`/video/${nugget.videoId}`}
                        className="text-xs text-primary hover:underline ml-auto"
                      >
                        View source video
                      </a>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Empty State */}
      {!hasSearched && !error && (
        <Card>
          <CardContent className="py-12 text-center">
            <Sparkles className="h-12 w-12 mx-auto text-muted-foreground mb-4" aria-hidden="true" />
            <p className="font-medium">Enter a search query to find relevant insights</p>
            <p className="text-sm text-muted-foreground mt-1">
              Semantic search finds conceptually similar nuggets, not just keyword matches
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
