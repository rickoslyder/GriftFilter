# GriftFilter Implementation Roadmap

> Prioritized development plan for pending features

---

## Priority Tiers

| Tier | Criteria | Timeline |
|------|----------|----------|
| **P0** | Critical for core UX, minimal effort | Immediate |
| **P1** | High user value, moderate effort | Near-term |
| **P2** | Nice-to-have, significant effort | Medium-term |
| **P3** | Future vision, requires foundation | Long-term |

---

## P0: Quick Wins (Low Effort, High Impact)

### 1. Real-Time Analysis Step UI
**Status:** Schema exists, UI missing
**Files:** `components/analysis-progress.tsx`, `convex/analysisJobs.ts`

The `currentStep` field already tracks: `fetching_transcript` → `running_critic` → `running_extractor` → `running_verifier` → `indexing_nuggets`

**Tasks:**
- [ ] Subscribe to `analysisJobs` in progress component
- [ ] Display current step with animated progress indicator
- [ ] Show step-specific messaging (e.g., "Ruthless Critic is tearing this apart...")

**Effort:** ~2 hours

---

### 2. Display Verifier Corrections
**Status:** Data stored in `verifierCorrections`, not shown
**Files:** `components/analysis-results.tsx`, `convex/analyses.ts`

**Tasks:**
- [ ] Parse `verifierCorrections` JSON in results component
- [ ] Add "Fairness Check" tab/section showing verifier adjustments
- [ ] Show score adjustments if verifier modified deception/substance scores
- [ ] Display `fairTake` prominently as the "balanced view"

**Effort:** ~2 hours

---

### 3. Populate Channel Trend Fields
**Status:** Fields exist, calculation missing
**Files:** `convex/channels.ts:106-148`

**Tasks:**
- [ ] Calculate `substanceTrend` from last 5 videos (improving/declining/stable)
- [ ] Extract `topRepeatedPhrases` using simple frequency analysis on nuggets
- [ ] Update `updateChannelMetrics` mutation

**Effort:** ~3 hours

---

## P1: Core Feature Completion

### 4. Cost & Token Tracking
**Status:** Schema ready, no implementation
**Files:** `convex/agents/analyzeVideo.ts`, `convex/http.ts`

**Why:** Enables usage dashboards, billing features, optimization insights

**Tasks:**
- [ ] Capture token counts from Claude SDK response metadata
- [ ] Calculate costs using model pricing constants
- [ ] Store `modelsUsed`, `totalTokensUsed`, `totalCost` in analysis record
- [ ] Add cost display in analysis results (optional toggle)
- [ ] Create usage dashboard component

**Dependencies:** None
**Effort:** ~4 hours

---

### 5. Channel Bulk Analysis (channelJobs)
**Status:** Full schema, no implementation
**Files:** `convex/channelJobs.ts` (new), `convex/jobProcessor.ts`

**Why:** Major UX win - analyze entire channels in one click

**Tasks:**
- [ ] Create `submitChannelJob` mutation
- [ ] Implement YouTube channel video listing (via youtubei.js or API)
- [ ] Create `processChannelJob` action that:
  - Fetches video list respecting `maxVideos` and `includeShorts`
  - Queues individual video analyses
  - Tracks `videosProcessed` / `videosFailed`
- [ ] Add channel job UI (submit form, progress tracker)
- [ ] Add cron job for channel processing

**Dependencies:** None
**Effort:** ~8 hours

---

### 6. User Tier System & Rate Limiting
**Status:** Schema defined, no enforcement
**Files:** `convex/users.ts`, `convex/videos.ts`, middleware

**Why:** Required for any monetization or abuse prevention

**Tier Limits (suggested):**
| Tier | Videos/Month | Channel Jobs | Priority |
|------|--------------|--------------|----------|
| free | 5 | 0 | low |
| pro | 50 | 3 | normal |
| power | 200 | 10 | high |
| team | unlimited | unlimited | highest |

**Tasks:**
- [ ] Add Clerk/Auth.js authentication
- [ ] Create `getOrCreateUser` mutation
- [ ] Add `checkUserLimits` helper function
- [ ] Enforce limits in `submitVideo` and `submitChannelJob`
- [ ] Increment `videosAnalyzedThisMonth` / `videosAnalyzedLifetime`
- [ ] Add monthly reset cron job
- [ ] Create tier upgrade UI

**Dependencies:** Auth provider selection
**Effort:** ~12 hours

---

## P2: Advanced Features

### 7. Vector Search / Semantic RAG for Nuggets
**Status:** `embeddingId` field exists, no implementation
**Files:** `convex/nuggets.ts`, new embedding logic

**Why:** Enables "find nuggets similar to X" across all analyzed videos

**Architecture Options:**
1. **Convex Vector Search** (native, simplest)
2. **Pinecone/Weaviate** (more powerful, separate service)
3. **OpenAI embeddings → Convex** (hybrid)

**Tasks:**
- [ ] Choose embedding provider (recommend: OpenAI `text-embedding-3-small`)
- [ ] Create `generateNuggetEmbedding` function
- [ ] Add embedding generation to nugget creation flow
- [ ] Store embedding ID reference
- [ ] Create semantic search query function
- [ ] Build search UI component

**Dependencies:** Embedding provider API key
**Effort:** ~10 hours

---

### 8. Export Functionality
**Status:** Not implemented
**Files:** `convex/exports.ts` (new), `app/api/export/route.ts` (new)

**Formats:**
- **Markdown:** Full analysis + nuggets as `.md` file
- **JSON:** Raw structured data
- **Anki:** Flashcard deck (nuggets as Q&A pairs)

**Tasks:**
- [ ] Create export formatters for each type
- [ ] Add export buttons to analysis results page
- [ ] Implement server-side generation (for large exports)
- [ ] Add download handlers

**Dependencies:** None
**Effort:** ~6 hours

---

### 9. Novelty & Rigor Scores
**Status:** Schema fields exist, never calculated
**Files:** `convex/agents/subagents.ts`, `convex/http.ts`

**Definitions:**
- **Novelty Score (0-100):** How original/unique is the content vs. common advice?
- **Rigor Score (0-100):** How well-sourced and evidence-based are claims?

**Tasks:**
- [ ] Add novelty/rigor prompts to Critic agent
- [ ] Update output schema to include these scores
- [ ] Store in analysis record
- [ ] Add to leaderboard sorting options
- [ ] Display in analysis results

**Dependencies:** Agent prompt changes
**Effort:** ~4 hours

---

## P3: Future Vision

### 10. Browser Extension
**Status:** Not started
**Files:** `extension/` (new directory)

**Features:**
- Overlay GriftFilter scores on YouTube video pages
- One-click analysis submission
- Quick nugget viewer

**Tasks:**
- [ ] Create Chrome extension manifest v3
- [ ] Build content script for YouTube injection
- [ ] Connect to GriftFilter API
- [ ] Design minimal overlay UI

**Dependencies:** Public API (#11)
**Effort:** ~20 hours

---

### 11. Public API
**Status:** Not started
**Files:** `app/api/v1/` (new routes)

**Endpoints:**
```
POST /api/v1/analyze     - Submit video for analysis
GET  /api/v1/video/:id   - Get analysis results
GET  /api/v1/search      - Search nuggets
GET  /api/v1/channel/:id - Get channel metrics
```

**Tasks:**
- [ ] Design API schema (OpenAPI spec)
- [ ] Implement rate limiting
- [ ] Add API key management
- [ ] Create documentation
- [ ] Build developer portal

**Dependencies:** User tier system (#6)
**Effort:** ~16 hours

---

### 12. Raw Output Storage
**Status:** Schema fields exist, not used
**Files:** `convex/http.ts`, Convex file storage

**Why:** Debugging, auditing, potential reprocessing

**Tasks:**
- [ ] Store raw JSON outputs to Convex file storage
- [ ] Save storage IDs to `rawCriticOutput`, `rawExtractorOutput`, `rawVerifierOutput`
- [ ] Add admin UI to view raw outputs
- [ ] Implement retention policy (auto-delete after 30 days?)

**Dependencies:** None
**Effort:** ~4 hours

---

## Cleanup Tasks (Low Priority)

### Remove Unused Schema Fields
If features are definitively not planned, remove these fields to reduce schema complexity:

```typescript
// Only remove if feature is cancelled:
// analyses.noveltyScore
// analyses.rigorScore
// analyses.rawCriticOutput (etc.)
// nuggets.embeddingId
// channels.substanceTrend
// channels.topRepeatedPhrases
```

**Recommendation:** Keep fields until features are implemented or explicitly cancelled.

---

## Implementation Order (Recommended)

```
Week 1: P0 Quick Wins
├── Real-time step UI
├── Verifier corrections display
└── Channel trend calculation

Week 2-3: P1 Core Features
├── Cost & token tracking
├── Channel bulk analysis
└── User authentication foundation

Week 4-5: P2 Advanced
├── Export functionality
├── Novelty/rigor scores
└── Vector search foundation

Week 6+: P3 Vision
├── Public API
├── Browser extension
└── Advanced RAG features
```

---

## Decision Log

| Decision | Options | Chosen | Rationale |
|----------|---------|--------|-----------|
| Auth provider | Clerk, Auth.js, Convex Auth | TBD | Depends on team preference |
| Embedding provider | OpenAI, Cohere, local | TBD | OpenAI recommended for quality |
| Vector DB | Convex native, Pinecone | TBD | Start with Convex, migrate if needed |

---

## How to Use This Roadmap

1. **Pick a task** from current priority tier
2. **Create a branch** named `feat/<feature-name>`
3. **Check the Tasks** list for implementation steps
4. **Update README roadmap** checkboxes when complete
5. **Move to next priority** when tier is complete

---

*Last updated: 2025-01-25*
