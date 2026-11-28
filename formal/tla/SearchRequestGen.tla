--------------------------- MODULE SearchRequestGen ---------------------------
\* Models: lib/ui-state.ts, app/search/page.tsx
\*
\* Formal model of GriftFilter's client semantic search async lifecycle:
\*   - User rapidly edits query input and triggers overlapping searches
\*   - Network / Convex action responses arrive out of order, fail, or abort
\*   - Compares monotonic requestGen + executedQuery isolation ("fixed")
\*     against unguarded state updates reading live draftQuery ("buggy").

EXTENDS Integers, FiniteSets

CONSTANTS
    Mode,       \* "fixed" or "buggy"
    MaxGen,     \* Max search generations (e.g., 3)
    Queries     \* Finite set of distinct query strings (e.g., {"q1", "q2"})

VARIABLES
    status,         \* "idle" | "searching" | "success" | "empty" | "error"
    draftQuery,     \* Current text input value
    displayedQuery, \* Query label shown above results
    resultQuery,    \* Which query the currently displayed results actually came from
    requestGen,     \* Monotonic generation counter
    inFlight        \* Set of pending responses [gen |-> g, q |-> q, outcome |-> "ok"|"empty"|"err"]

vars == <<status, draftQuery, displayedQuery, resultQuery, requestGen, inFlight>>

Init ==
    /\ status = "idle"
    /\ draftQuery = "none"
    /\ displayedQuery = "none"
    /\ resultQuery = "none"
    /\ requestGen = 0
    /\ inFlight = {}

\* User edits the search input box
EditDraft ==
    /\ \E q \in Queries :
        /\ draftQuery' = q
        /\ IF Mode = "buggy" /\ status \in {"success", "empty"}
           THEN displayedQuery' = q  \* Buggy UI rendered live `query` in header!
           ELSE displayedQuery' = displayedQuery
    /\ UNCHANGED <<status, resultQuery, requestGen, inFlight>>

\* User clicks Search / presses Enter
StartSearch ==
    /\ draftQuery \in Queries
    /\ requestGen < MaxGen
    /\ LET nextGen == requestGen + 1 IN
        /\ status' = "searching"
        /\ displayedQuery' = draftQuery
        /\ requestGen' = nextGen
        /\ \E outcome \in {"ok", "empty", "err"} :
            inFlight' = inFlight \cup {[gen |-> nextGen, q |-> draftQuery, outcome |-> outcome]}
    /\ UNCHANGED <<draftQuery, resultQuery>>

\* Fixed response handler: drops stale generations, preserves executedQuery
FixedReceive ==
    /\ Mode = "fixed"
    /\ \E resp \in inFlight :
        /\ inFlight' = inFlight \ {resp}
        /\ IF status = "searching" /\ resp.gen = requestGen
           THEN /\ displayedQuery' = resp.q
                /\ IF resp.outcome = "ok"
                   THEN /\ status' = "success"
                        /\ resultQuery' = resp.q
                   ELSE IF resp.outcome = "empty"
                        THEN /\ status' = "empty"
                             /\ resultQuery' = resp.q
                        ELSE /\ status' = "error"
                             /\ resultQuery' = "none"
           ELSE UNCHANGED <<status, displayedQuery, resultQuery>>
    /\ UNCHANGED <<draftQuery, requestGen>>

\* Buggy response handler: applies ANY arriving response regardless of generation!
BuggyReceive ==
    /\ Mode = "buggy"
    /\ \E resp \in inFlight :
        /\ inFlight' = inFlight \ {resp}
        /\ displayedQuery' = draftQuery
        /\ IF resp.outcome = "ok"
           THEN /\ status' = "success"
                /\ resultQuery' = resp.q
           ELSE IF resp.outcome = "empty"
                THEN /\ status' = "empty"
                     /\ resultQuery' = resp.q
                ELSE /\ status' = "error"
                     /\ resultQuery' = "none"
    /\ UNCHANGED <<draftQuery, requestGen>>

\* User clears search cleanly (aborts in-flight via gen bump)
ClearSearch ==
    /\ requestGen < MaxGen
    /\ status' = "idle"
    /\ draftQuery' = "none"
    /\ displayedQuery' = "none"
    /\ resultQuery' = "none"
    /\ requestGen' = requestGen + 1
    /\ UNCHANGED <<inFlight>>

Next ==
    \/ EditDraft
    \/ StartSearch
    \/ FixedReceive
    \/ BuggyReceive
    \/ ClearSearch

Spec == Init /\ [][Next]_vars

\* SAFETY INVARIANT: Whenever results are displayed ("success" or "empty"),
\* the displayed query header MUST match the actual query that produced those results!
DisplayedResultsMatchQuery ==
    (status \in {"success", "empty"}) => (displayedQuery = resultQuery /\ resultQuery \in Queries)

\* SAFETY INVARIANT: Error state never displays stale query results simultaneously
ErrorHasNoResults ==
    (status = "error") => (resultQuery = "none")

=============================================================================
