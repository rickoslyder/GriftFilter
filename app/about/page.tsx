import type { Metadata } from "next";
import { Card, CardContent } from "@/components/ui/card";
import {
  Shield,
  Sparkles,
  Scale,
  Brain,
  Target,
  Zap,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Quote
} from "lucide-react";

export const metadata: Metadata = {
  title: "About - GriftFilter",
  description: "How GriftFilter's three-AI-agent pipeline delivers the most accurate content analysis available",
};

export default function AboutPage() {
  return (
    <div className="container py-10 max-w-4xl">
      {/* Hero Section */}
      <div className="text-center mb-16">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl mb-6">
          The AI That Calls{" "}
          <span className="text-red-500">Bullshit</span>
        </h1>
        <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
          Most AI tools summarize content. GriftFilter <em>interrogates</em> it.
          Three specialized AI agents work together to separate genuine insights
          from manipulative marketing.
        </p>
      </div>

      {/* The Problem */}
      <section className="mb-16">
        <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
          <XCircle className="h-6 w-6 text-red-500" />
          The Problem With Online Advice
        </h2>
        <div className="prose prose-neutral dark:prose-invert max-w-none">
          <p className="text-lg text-muted-foreground">
            YouTube is flooded with self-proclaimed experts promising life-changing results.
            Some deliver genuine value. Many don't. The problem? <strong>It's nearly impossible to tell
            the difference</strong> until you've already wasted hours watching, or worse, spent money
            on their course.
          </p>
          <div className="grid sm:grid-cols-2 gap-4 mt-6 not-prose">
            <Card className="border-red-500/20 bg-red-500/5">
              <CardContent className="pt-6">
                <p className="font-medium text-red-600 dark:text-red-400 mb-2">What you usually get:</p>
                <ul className="space-y-2 text-sm text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <XCircle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                    <span>10 minutes of "value" buried in 45 minutes of hype</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <XCircle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                    <span>Vague advice like "provide value" with no specifics</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <XCircle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                    <span>Cherry-picked success stories, survivorship bias ignored</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <XCircle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                    <span>Hard prerequisites conveniently skipped over</span>
                  </li>
                </ul>
              </CardContent>
            </Card>
            <Card className="border-green-500/20 bg-green-500/5">
              <CardContent className="pt-6">
                <p className="font-medium text-green-600 dark:text-green-400 mb-2">What you actually need:</p>
                <ul className="space-y-2 text-sm text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                    <span>Honest assessment: is this worth your time?</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                    <span>The useful parts extracted and made actionable</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                    <span>What they didn't tell you (the hard parts)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                    <span>Marketing tactics identified so you're not manipulated</span>
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* Our Solution */}
      <section className="mb-16">
        <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
          <Sparkles className="h-6 w-6 text-yellow-500" />
          Our Three-Agent System
        </h2>
        <p className="text-lg text-muted-foreground mb-8">
          GriftFilter doesn't just use AI to summarize content. We've built a <strong>pipeline
          of three specialized AI agents</strong>, each with a distinct role. This adversarial
          approach catches what single-AI systems miss.
        </p>

        {/* Agent Pipeline */}
        <div className="space-y-6">
          {/* Agent 1: Ruthless Critic */}
          <Card className="relative overflow-hidden">
            <div className="absolute top-0 left-0 w-1 h-full bg-red-500" />
            <CardContent className="pt-6 pl-8">
              <div className="flex items-start gap-4">
                <div className="rounded-full bg-red-500/10 p-3 shrink-0">
                  <Shield className="h-6 w-6 text-red-500" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2">
                    <h3 className="text-xl font-bold">The Ruthless Critic</h3>
                    <span className="text-xs bg-red-500/10 text-red-500 px-2 py-0.5 rounded-full">
                      Claude Opus 4.5
                    </span>
                  </div>
                  <p className="text-muted-foreground mb-4">
                    A battle-hardened skeptic who has seen every marketing trick in the book.
                    Explicitly designed to be harsh, direct, and uncharitable to commercial claims.
                  </p>
                  <div className="grid sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="font-medium mb-2">What it does:</p>
                      <ul className="space-y-1 text-muted-foreground">
                        <li>• Identifies misleading claims with evidence</li>
                        <li>• Spots the business model and profit motives</li>
                        <li>• Finds valid nuggets anyway (credit where due)</li>
                        <li>• Assigns deception & substance scores</li>
                      </ul>
                    </div>
                    <div>
                      <p className="font-medium mb-2">Why it matters:</p>
                      <ul className="space-y-1 text-muted-foreground">
                        <li>• No benefit of the doubt given to marketing</li>
                        <li>• Every criticism backed by transcript quotes</li>
                        <li>• Assumes commercial intent by default</li>
                        <li>• Still recognizes genuinely good content</li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Arrow */}
          <div className="flex justify-center">
            <ArrowRight className="h-8 w-8 text-muted-foreground/50 rotate-90" />
          </div>

          {/* Agent 2: Extractor */}
          <Card className="relative overflow-hidden">
            <div className="absolute top-0 left-0 w-1 h-full bg-blue-500" />
            <CardContent className="pt-6 pl-8">
              <div className="flex items-start gap-4">
                <div className="rounded-full bg-blue-500/10 p-3 shrink-0">
                  <Target className="h-6 w-6 text-blue-500" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2">
                    <h3 className="text-xl font-bold">The Extractor</h3>
                    <span className="text-xs bg-blue-500/10 text-blue-500 px-2 py-0.5 rounded-full">
                      Claude Sonnet 4.5
                    </span>
                  </div>
                  <p className="text-muted-foreground mb-4">
                    A pragmatic translator who takes <em>only</em> the Critic's validated insights
                    and transforms them into something you can actually use.
                  </p>
                  <div className="grid sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="font-medium mb-2">What it produces:</p>
                      <ul className="space-y-1 text-muted-foreground">
                        <li>• Step-by-step action playbooks</li>
                        <li>• Copy-paste templates and checklists</li>
                        <li>• Time and cost estimates</li>
                        <li>• Failure modes to watch for</li>
                      </ul>
                    </div>
                    <div>
                      <p className="font-medium mb-2">What it strips out:</p>
                      <ul className="space-y-1 text-muted-foreground">
                        <li>• Self-promotion and upsells</li>
                        <li>• Vague motivational fluff</li>
                        <li>• Unnecessary storytelling</li>
                        <li>• "Subscribe for more" filler</li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Arrow */}
          <div className="flex justify-center">
            <ArrowRight className="h-8 w-8 text-muted-foreground/50 rotate-90" />
          </div>

          {/* Agent 3: Verifier */}
          <Card className="relative overflow-hidden">
            <div className="absolute top-0 left-0 w-1 h-full bg-green-500" />
            <CardContent className="pt-6 pl-8">
              <div className="flex items-start gap-4">
                <div className="rounded-full bg-green-500/10 p-3 shrink-0">
                  <Scale className="h-6 w-6 text-green-500" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2">
                    <h3 className="text-xl font-bold">The Verifier</h3>
                    <span className="text-xs bg-green-500/10 text-green-500 px-2 py-0.5 rounded-full">
                      Claude Sonnet 4.5
                    </span>
                  </div>
                  <p className="text-muted-foreground mb-4">
                    The fairness guard. Not here to soften criticism—here to ensure we're <em>right</em>.
                    A wrong harsh take is worse than a right mild one.
                  </p>
                  <div className="grid sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="font-medium mb-2">What it checks:</p>
                      <ul className="space-y-1 text-muted-foreground">
                        <li>• Did the Critic misrepresent anything?</li>
                        <li>• Are quotes accurate and in context?</li>
                        <li>• Were any fair defenses overlooked?</li>
                        <li>• Are scores properly calibrated?</li>
                      </ul>
                    </div>
                    <div>
                      <p className="font-medium mb-2">Why this matters:</p>
                      <ul className="space-y-1 text-muted-foreground">
                        <li>• Catches unfair dunks before you see them</li>
                        <li>• Can adjust scores up or down</li>
                        <li>• Produces the "fair take" for public display</li>
                        <li>• Our credibility depends on accuracy</li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Why This Is Different */}
      <section className="mb-16">
        <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
          <Zap className="h-6 w-6 text-yellow-500" />
          Why This Actually Works
        </h2>
        <div className="grid sm:grid-cols-2 gap-6">
          <Card>
            <CardContent className="pt-6">
              <Brain className="h-8 w-8 text-purple-500 mb-4" />
              <h3 className="font-bold mb-2">Adversarial by Design</h3>
              <p className="text-sm text-muted-foreground">
                Single AI systems are sycophantic—they tend to agree with whatever they're
                analyzing. Our agents argue with each other. The Critic assumes the worst.
                The Verifier pushes back if that's unfair.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <Target className="h-8 w-8 text-blue-500 mb-4" />
              <h3 className="font-bold mb-2">Structured, Not Summarized</h3>
              <p className="text-sm text-muted-foreground">
                We don't produce fluffy summaries. Every agent outputs structured data:
                scores, arrays of claims, actionable playbooks. This makes the analysis
                searchable, comparable, and actually useful.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <Quote className="h-8 w-8 text-orange-500 mb-4" />
              <h3 className="font-bold mb-2">Evidence-Based Claims</h3>
              <p className="text-sm text-muted-foreground">
                Every criticism must cite the transcript. No vague accusations.
                You can verify every claim we make by checking the exact quotes
                and timestamps we provide.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <Scale className="h-8 w-8 text-green-500 mb-4" />
              <h3 className="font-bold mb-2">Calibrated Scoring</h3>
              <p className="text-sm text-muted-foreground">
                A 90+ deception score means something specific: demonstrably false claims,
                predatory tactics. A 0-9 score is reserved for genuinely educational content.
                We don't inflate scores for drama.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Score Guide */}
      <section className="mb-16">
        <h2 className="text-2xl font-bold mb-6">Understanding the Scores</h2>
        <div className="space-y-4">
          <Card>
            <CardContent className="pt-6">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-red-500" />
                Deception Score (0-100)
              </h3>
              <div className="grid gap-2 text-sm">
                <div className="flex items-center gap-4 p-2 rounded bg-red-500/10">
                  <span className="font-mono font-bold w-16">90-100</span>
                  <span className="text-muted-foreground">Pure grift. Demonstrably false claims, predatory tactics.</span>
                </div>
                <div className="flex items-center gap-4 p-2 rounded bg-orange-500/10">
                  <span className="font-mono font-bold w-16">70-89</span>
                  <span className="text-muted-foreground">Heavy grift. Exaggerated claims, selective truth-telling.</span>
                </div>
                <div className="flex items-center gap-4 p-2 rounded bg-yellow-500/10">
                  <span className="font-mono font-bold w-16">50-69</span>
                  <span className="text-muted-foreground">Marketing-heavy. Good content buried under hype and upsells.</span>
                </div>
                <div className="flex items-center gap-4 p-2 rounded bg-blue-500/10">
                  <span className="font-mono font-bold w-16">30-49</span>
                  <span className="text-muted-foreground">Moderately promotional. Substantive with commercial elements.</span>
                </div>
                <div className="flex items-center gap-4 p-2 rounded bg-green-500/10">
                  <span className="font-mono font-bold w-16">10-29</span>
                  <span className="text-muted-foreground">Mostly legitimate. Minor promotion, transparent about it.</span>
                </div>
                <div className="flex items-center gap-4 p-2 rounded bg-emerald-500/10">
                  <span className="font-mono font-bold w-16">0-9</span>
                  <span className="text-muted-foreground">Genuinely educational. Rare. Like finding a unicorn.</span>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-green-500" />
                Substance Score (0-100)
              </h3>
              <p className="text-sm text-muted-foreground mb-4">
                How much actionable, useful content is actually here? Would someone benefit
                from this even without buying anything the creator sells?
              </p>
              <p className="text-sm text-muted-foreground">
                High deception + high substance = valuable content packaged with manipulation.
                High deception + low substance = avoid entirely.
                Low deception + high substance = the rare gem worth your time.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* CTA */}
      <section className="text-center">
        <Card className="bg-gradient-to-br from-primary/5 to-primary/10 border-primary/20">
          <CardContent className="pt-8 pb-8">
            <h2 className="text-2xl font-bold mb-4">Ready to Stop Getting Played?</h2>
            <p className="text-muted-foreground mb-6 max-w-lg mx-auto">
              Paste any YouTube URL and get an honest, evidence-based analysis
              in minutes. Free to use.
            </p>
            <a
              href="/"
              className="inline-flex items-center gap-2 bg-primary text-primary-foreground px-6 py-3 rounded-lg font-medium hover:bg-primary/90 transition-colors"
            >
              Analyze a Video
              <ArrowRight className="h-4 w-4" />
            </a>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
