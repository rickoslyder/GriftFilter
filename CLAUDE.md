# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

GriftFilter is an AI-powered YouTube content analyzer using Claude's Agent SDK with a three-subagent pipeline to detect marketing tactics, extract genuine insights, and verify analysis fairness. Built with Next.js 15 + Convex backend.

## Development Commands

```bash
# Install dependencies
npm install

# Start Convex dev server (run first in separate terminal)
npx convex dev

# Start Next.js dev server
npm run dev

# Manually trigger job processing
# In Convex dashboard or via API:
# api.jobProcessor.processNextJob()
# api.jobProcessor.processAllJobs({ maxJobs: 10 })
```

## Architecture

### Three-Subagent Pipeline

The analysis pipeline runs sequentially through three specialized agents in `convex/agents/`:

1. **Ruthless Critic** (`subagents.ts:21-132`) - Opus 4.5 at temperature 0.9
   - Produces brutal, unfiltered assessment
   - Outputs: `overall_take`, `misleading_points[]`, `valid_nuggets[]`, `deception_score`, `substance_score`
   - Only nuggets validated here pass to the Extractor

2. **Extractor** (`subagents.ts:144-264`) - Sonnet 4.5
   - Transforms critic's `valid_nuggets` into actionable content
   - Outputs: `action_playbook[]`, `checklists[]`, `templates[]`, `key_principles[]`
   - Skipped if critic found zero valid nuggets

3. **Verifier** (`subagents.ts:276-402`) - Haiku 4.5
   - Catches unfair criticism, verifies factual claims
   - Can adjust scores if critic was too harsh/lenient
   - Outputs: `verification_status`, `fair_take`, `score_adjustments`

### Orchestration Flow

`analyzeVideo.ts` orchestrates the full pipeline:
- Fetches transcript → runs Critic → runs Extractor (if nuggets exist) → runs Verifier → stores results

### Job Processing

`jobProcessor.ts` handles the analysis queue:
- `processNextJob()` - Process single queued job
- `processAllJobs({ maxJobs })` - Batch process
- `triggerAnalysis({ videoId })` - Manual trigger for specific video

Cron job in `crons.ts` polls every 30 seconds for new jobs.

### Dual Subagent Definition Pattern

Subagents are defined in two places:
- **Filesystem-based** (`.claude/agents/*.md`) - Used by Claude Code CLI with YAML frontmatter
- **Programmatic** (`convex/agents/subagents.ts`) - Used by SDK via `griftFilterAgents` export

Both must stay in sync.

## Key Files

```
convex/
├── agents/
│   ├── analyzeVideo.ts    # Main pipeline orchestration
│   └── subagents.ts       # AgentDefinition objects
├── schema.ts              # Database schema
├── videos.ts              # Video CRUD + submission
├── analyses.ts            # Analysis results
├── nuggets.ts             # Extracted insights
├── channels.ts            # Channel metrics
├── transcripts.ts         # YouTube transcript fetching
├── analysisJobs.ts        # Job queue management
├── jobProcessor.ts        # Queue processing actions
└── crons.ts               # Scheduled job processing

app/
├── page.tsx               # Home page with video submission
├── video/[id]/page.tsx    # Video detail + analysis results
└── channel/[id]/page.tsx  # Channel overview + metrics

components/
├── analysis-progress.tsx  # Real-time status display
├── analysis-results.tsx   # Full analysis with tabs
├── video-card.tsx         # Video thumbnail + scores
└── convex-provider.tsx    # Convex React client
```

## Database Schema

Key tables in `schema.ts`:
- `videos` - YouTube metadata, transcript storage, analysis status
- `analyses` - Full output from all three agents (JSON-stringified fields)
- `nuggets` - Individual insights as first-class objects for vector search
- `analysisJobs` - Processing queue with `currentStep` tracking
- `channels` - Aggregated scores across videos

Scores are 0-100:
- `deceptionScore` - 90+ = pure grift, 0-9 = genuinely educational
- `substanceScore` - Inverse correlation with marketing-to-instruction ratio

## JSON Output Contracts

All three agents output structured JSON. Key structures:

**Critic's `misleading_points[]`:**
```typescript
{ claim, quote, timestamp?, why_misleading, severity: "minor"|"moderate"|"major"|"egregious" }
```

**Critic's `valid_nuggets[]`:**
```typescript
{ insight, quote, timestamp?, conditions_when_true, confidence: 0-1 }
```

**Extractor's `action_playbook[]`:**
```typescript
{ step_number, action, details, tools_needed[], prerequisites[], time_estimate, failure_modes[] }
```

## Authentication

Development uses Max subscription OAuth token:
```bash
claude setup-token
# Set CLAUDE_CODE_OAUTH_TOKEN in .env.local
```

Production uses `ANTHROPIC_API_KEY`.

## Analysis Visibility

All analyses are **public by default** - set `isPublic: true` in `videos.ts:submitVideo`.
