"use client";

import { useReducer, useRef, useEffect } from "react";
import { useAction } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, Loader2, Sparkles, ArrowLeft, X } from "lucide-react";
import type { Doc } from "@/convex/_generated/dataModel";
import {
  createInitialSearchState,
  searchReducer,
  isAbortError,
  normalizeClientError,
} from "@/lib/ui-state";

interface SearchResult extends Doc<"nuggets"> {
  score: number;
}

export default function SearchPage() {
  const [state, dispatch] = useReducer(
    searchReducer<SearchResult>,
    undefined,
    createInitialSearchState<SearchResult>
  );
  const mountedRef = useRef(true);
  const activeGenRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const semanticSearch = useAction(api.nuggets.semanticSearch);

  const handleSearch = async (overrideQuery?: string) => {
    const trimmed = (overrideQuery ?? state.draftQuery).trim();
    if (!trimmed) return;

    // Cancel any previous in-flight search logically via AbortController + monotonic ref requestGen
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const nextGen = activeGenRef.current + 1;
    activeGenRef.current = nextGen;
    dispatch({ type: "START_SEARCH", requestGen: nextGen, query: trimmed });

    try {
      const searchResults = await semanticSearch({
        query: trimmed,
        limit: 20,
      });

      if (!mountedRef.current || controller.signal.aborted || activeGenRef.current !== nextGen) {
        return;
      }

      dispatch({
        type: "SEARCH_RESOLVED",
        requestGen: nextGen,
        results: Array.isArray(searchResults) ? (searchResults as SearchResult[]) : [],
      });
    } catch (err) {
      if (!mountedRef.current || activeGenRef.current !== nextGen) {
        return;
      }

      if (controller.signal.aborted || isAbortError(err)) {
        dispatch({ type: "SEARCH_ABORTED", requestGen: nextGen });
        return;
      }

      dispatch({
        type: "SEARCH_FAILED",
        requestGen: nextGen,
        error: normalizeClientError(
          err,
          "Search failed. Make sure OPENAI_API_KEY is configured."
        ),
      });
    }
  };

  const handleClear = () => {
    abortControllerRef.current?.abort();
    const nextGen = activeGenRef.current + 1;
    activeGenRef.current = nextGen;
    dispatch({ type: "CLEAR", requestGen: nextGen });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      void handleSearch();
    }
  };

  const isSearching = state.status === "searching";

  return (
    <div className="container py-10">
      <a
        href="/"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to Home
      </a>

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
        <div className="relative flex-1">
          <Input
            type="text"
            placeholder="Search for insights... (e.g., 'how to grow an audience', 'productivity techniques')"
            value={state.draftQuery}
            onChange={(e) => dispatch({ type: "SET_DRAFT", draftQuery: e.target.value })}
            onKeyDown={handleKeyDown}
            className="pr-9"
            aria-label="Semantic nugget search query"
          />
          {state.draftQuery && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Button onClick={() => void handleSearch()} disabled={isSearching || !state.draftQuery.trim()}>
          {isSearching ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Search className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="ml-2">Search</span>
        </Button>
      </div>

      {/* Error State */}
      {state.status === "error" && (
        <Card className="mb-8 border-red-500/50">
          <CardContent className="py-4 space-y-2">
            <p className="text-red-600 dark:text-red-400" role="alert">
              {state.error}
            </p>
            <p className="text-sm text-muted-foreground">
              Vector search requires an OpenAI API key. Please add OPENAI_API_KEY to your
              environment variables.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSearch(state.executedQuery)}
            >
              Retry Search
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Results State */}
      {state.status === "success" && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {state.results.length} results for &ldquo;{state.executedQuery}&rdquo;
          </p>

          {state.results.map((nugget) => (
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
                    <p className="text-sm italic">&ldquo;{nugget.sourceQuote}&rdquo;</p>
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
          ))}
        </div>
      )}

      {/* Empty Search Result State */}
      {state.status === "empty" && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            0 results for &ldquo;{state.executedQuery}&rdquo;
          </p>
          <Card>
            <CardContent className="py-8 text-center text-muted-foreground">
              No matching nuggets found. Try a different search term or analyze more videos.
            </CardContent>
          </Card>
        </div>
      )}

      {/* Initial Idle State */}
      {state.status === "idle" && (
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
