# GriftFilter 🔍

**The AI that tells you which YouTube gurus are full of shit (and extracts the 2% that isn't)**

GriftFilter uses Claude's Agent SDK with specialized subagents to provide brutal, evidence-based analysis of educational/self-improvement video content, separating genuine insights from marketing fluff.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         GriftFilter                              │
├─────────────────────────────────────────────────────────────────┤
│  Frontend: Next.js 15 + Convex client                          │
├─────────────────────────────────────────────────────────────────┤
│  Convex Backend                                                 │
│  ├── Auth (built-in)                                           │
│  ├── DB: videos, analyses, nuggets, channels                   │
│  ├── File Storage: transcripts, raw outputs                    │
│  ├── Vector Search: nugget embeddings (RAG component)          │
│  └── Actions (long-running agent jobs)                         │
├─────────────────────────────────────────────────────────────────┤
│  Claude Agent SDK                                               │
│  ├── Subagent: "ruthless-critic" (Opus 4.5, temp 0.9)          │
│  ├── Subagent: "extractor" (Sonnet 4.5, structured)            │
│  └── Subagent: "verifier" (Haiku 4.5, cheap)                   │
└─────────────────────────────────────────────────────────────────┘
```

## Analysis Pipeline

1. **Submit URL** → Extract YouTube video ID
2. **Fetch Transcript** → Using youtubei.js (no API key needed)
3. **Ruthless Critic** (Opus 4.5)
   - Brutal, unfiltered assessment
   - Identifies misleading claims with evidence
   - Finds valid nuggets worth extracting
   - Scores: Deception (0-100), Substance (0-100)
4. **Extractor** (Sonnet 4.5)
   - Takes only validated nuggets
   - Creates actionable playbooks, checklists, templates
   - Strips all self-promotion and filler
5. **Verifier** (Haiku 4.5)
   - Catches unfair dunks
   - Fact-checks claims
   - Produces balanced "fair take" for publication

## Project Structure

```
griftfilter/
├── .claude/
│   └── agents/              # Filesystem-based subagent definitions
│       ├── ruthless-critic.md
│       ├── extractor.md
│       └── verifier.md
├── convex/
│   ├── agents/              # Programmatic subagent definitions
│   │   ├── subagents.ts     # AgentDefinition objects
│   │   └── analyzeVideo.ts  # Main orchestration action
│   ├── schema.ts            # Database schema
│   ├── convex.config.ts     # Component registration
│   ├── videos.ts            # Video CRUD
│   ├── analyses.ts          # Analysis results
│   ├── nuggets.ts           # Insight library
│   ├── analysisJobs.ts      # Job queue
│   └── transcripts.ts       # YouTube transcript fetching
├── app/                     # Next.js app directory
├── components/              # React components
└── lib/                     # Shared utilities
```

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Set up Convex

```bash
npx convex dev
```

This will:
- Create a Convex project
- Generate types
- Start the dev server

### 3. Configure authentication

Copy `.env.example` to `.env.local` and add your credentials:

**For development (using Max subscription):**
```bash
claude setup-token
# Copy the token to CLAUDE_CODE_OAUTH_TOKEN
```

**For production:**
```bash
# Get API key from https://console.anthropic.com/
ANTHROPIC_API_KEY=sk-ant-...
```

### 4. Run the app

```bash
npm run dev
```

## Subagent Configuration

### Programmatic (recommended for SDK)

```typescript
import { griftFilterAgents } from "./convex/agents/subagents";

const result = await query({
  prompt: "Analyze this transcript...",
  options: {
    allowedTools: ["Read", "Grep", "Task"],
    agents: griftFilterAgents,
  },
});
```

### Filesystem-based (for Claude Code CLI)

Subagents in `.claude/agents/` are automatically loaded:
- `ruthless-critic.md` - Opus, read-only tools
- `extractor.md` - Sonnet, read-only tools  
- `verifier.md` - Haiku, includes web search

## Database Schema

### Core Tables

- **users** - Auth, subscription tier, usage tracking
- **channels** - YouTube channel metadata, aggregated scores
- **videos** - Video metadata, transcript storage, analysis status
- **analyses** - Full analysis results (critic + extractor + verifier output)
- **nuggets** - Extracted insights as first-class objects
- **analysisJobs** - Processing queue
- **channelJobs** - Bulk channel analysis queue

### Key Indexes

- Videos by YouTube ID, channel, status
- Analyses by deception/substance score
- Nuggets by category, confidence, channel

## Output Schemas

### Critic Output
```typescript
{
  overall_take: string;          // 3-6 sentence brutal verdict
  misleading_points: [{
    claim: string;
    quote: string;
    timestamp?: string;
    why_misleading: string;
    severity: "minor" | "moderate" | "major" | "egregious";
  }];
  valid_nuggets: [{
    insight: string;
    quote: string;
    confidence: number;
  }];
  deception_score: number;       // 0-100
  substance_score: number;       // 0-100
  one_line_roast: string;        // Twitter-ready
}
```

### Extractor Output
```typescript
{
  action_playbook: [{
    step_number: number;
    action: string;
    tools_needed: string[];
    time_estimate: string;
    failure_modes: string[];
  }];
  checklists: [...];
  templates: [...];
  what_to_ignore: string[];
}
```

## Cost Estimates

Per video analysis (~20 min video, ~5k token transcript):

| Model | Role | Tokens | Cost |
|-------|------|--------|------|
| Opus 4.5 | Critic | ~8k | ~$0.60 |
| Sonnet 4.5 | Extractor | ~6k | ~$0.09 |
| Haiku 4.5 | Verifier | ~4k | ~$0.01 |
| **Total** | | ~18k | **~$0.70** |

With Max subscription (OAuth): **$0.00** ✨

## Roadmap

- [x] MVP: Single video analysis
- [x] Channel-level aggregation (with trends & themes)
- [x] Leaderboard: Top grifters / Most substantive
- [x] Nugget semantic search
- [x] Export: Markdown, Anki, JSON
- [x] User tier system & rate limiting
- [x] Channel bulk analysis
- [x] Cost & token tracking
- [x] Novelty & rigor scores
- [ ] Browser extension
- [ ] Public API

## License

MIT
