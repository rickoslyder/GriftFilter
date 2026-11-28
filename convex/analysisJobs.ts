import { v } from "convex/values";
import {
  query,
  mutation,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import {
  STUCK_JOB_THRESHOLD_MS,
  MAX_RECOVERY_ATTEMPTS,
  MAX_RETRY_ATTEMPTS,
} from "./domain/constants";
import {
  decideClaimJob,
  decideWebhookCompletion,
  decideWebhookFailure,
  decideDispatchFailure,
  decideStuckJobRecovery,
  decideSubmitExistingVideo,
  lookupJobTransition,
  projectVideoStatusForStep,
} from "./domain/analysisLifecycle";
import {
  categorizeNugget,
  clampScore,
  clampUnitInterval,
  computeChannelMetrics,
} from "./domain/scoring";

// ============================================
// QUERIES
// ============================================

export const getJobByVideo = query({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();
  },
});

export const getJobByVideoInternal = internalQuery({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();
  },
});

export const getNextQueuedJob = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .order("desc") // Higher priority first
      .first();
  },
});

export const getStuckJobs = internalQuery({
  args: {},
  handler: async (ctx) => {
    const cutoffTime = Date.now() - STUCK_JOB_THRESHOLD_MS;

    const processingJobs = await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "processing"))
      .collect();

    return processingJobs.filter(
      (job) => job.startedAt !== undefined && job.startedAt < cutoffTime
    );
  },
});

export const getJobHealthStats = query({
  args: {},
  handler: async (ctx) => {
    const cutoffTime = Date.now() - STUCK_JOB_THRESHOLD_MS;

    const [queued, processing, completed, failed] = await Promise.all([
      ctx.db
        .query("analysisJobs")
        .withIndex("by_status", (q) => q.eq("status", "queued"))
        .collect(),
      ctx.db
        .query("analysisJobs")
        .withIndex("by_status", (q) => q.eq("status", "processing"))
        .collect(),
      ctx.db
        .query("analysisJobs")
        .withIndex("by_status", (q) => q.eq("status", "completed"))
        .collect(),
      ctx.db
        .query("analysisJobs")
        .withIndex("by_status", (q) => q.eq("status", "failed"))
        .collect(),
    ]);

    const stuckCount = processing.filter(
      (job) => job.startedAt !== undefined && job.startedAt < cutoffTime
    ).length;

    return {
      queued: queued.length,
      processing: processing.length,
      completed: completed.length,
      failed: failed.length,
      stuck: stuckCount,
      thresholdMinutes: STUCK_JOB_THRESHOLD_MS / 60000,
    };
  },
});

export const listFailedJobs = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();
  },
});

// ============================================
// INTERNAL OWNER HELPERS (SAME-TRANSACTION COMPOSITION)
// ============================================

/**
 * Single canonical owner for inserting an initial analysisJob when a new video is submitted.
 */
export async function createInitialJobForVideo(
  ctx: MutationCtx,
  videoId: Id<"videos">,
  priority: number
): Promise<Id<"analysisJobs">> {
  return await ctx.db.insert("analysisJobs", {
    videoId,
    status: "queued",
    attempts: 0,
    runGeneration: 0,
    priority,
    createdAt: Date.now(),
  });
}

/**
 * Single canonical owner for reconciling an already-existing video submission with its job.
 */
export async function reconcileExistingVideoJob(
  ctx: MutationCtx,
  videoId: Id<"videos">,
  priority: number
): Promise<{
  videoId: Id<"videos">;
  alreadyExists: true;
  jobCreated?: boolean;
  jobReset?: boolean;
}> {
  const video = await ctx.db.get(videoId);
  if (!video) {
    throw new Error("Video not found");
  }

  const existingJob = await ctx.db
    .query("analysisJobs")
    .withIndex("by_video", (q) => q.eq("videoId", videoId))
    .first();

  const decision = decideSubmitExistingVideo(video.status, existingJob);

  if (decision.action === "create_job") {
    await createInitialJobForVideo(ctx, videoId, priority);
    if (decision.resetVideoToPending) {
      await ctx.db.patch(videoId, {
        status: "pending",
        errorMessage: undefined,
      });
    }
    return { videoId, alreadyExists: true, jobCreated: true };
  }

  if (decision.action === "reset_failed_job" && existingJob) {
    await ctx.db.patch(existingJob._id, {
      status: "queued",
      attempts: 0,
      priority,
      lastError: undefined,
      currentStep: undefined,
      startedAt: undefined,
      completedAt: undefined,
    });
    await ctx.db.patch(videoId, {
      status: "pending",
      errorMessage: undefined,
    });
    return { videoId, alreadyExists: true, jobReset: true };
  }

  return { videoId, alreadyExists: true };
}

/**
 * Single canonical owner for explicit admin/testing reset for re-analysis.
 * Bumps runGeneration so any in-flight webhook from a prior run is rejected.
 */
export async function resetVideoAndJobAtomically(
  ctx: MutationCtx,
  videoId: Id<"videos">
): Promise<{ reset: boolean }> {
  await ctx.db.patch(videoId, {
    status: "pending",
    errorMessage: undefined,
    analyzedAt: undefined,
  });

  const job = await ctx.db
    .query("analysisJobs")
    .withIndex("by_video", (q) => q.eq("videoId", videoId))
    .first();

  if (job) {
    await ctx.db.patch(job._id, {
      status: "queued",
      attempts: 0,
      runGeneration: (job.runGeneration ?? 0) + 1,
      lastError: undefined,
      currentStep: undefined,
      startedAt: undefined,
      completedAt: undefined,
    });
  } else {
    await createInitialJobForVideo(ctx, videoId, 0);
  }

  const analyses = await ctx.db
    .query("analyses")
    .withIndex("by_video", (q) => q.eq("videoId", videoId))
    .collect();
  for (const analysis of analyses) {
    await ctx.db.delete(analysis._id);
  }

  const nuggets = await ctx.db
    .query("nuggets")
    .withIndex("by_video", (q) => q.eq("videoId", videoId))
    .collect();
  for (const nugget of nuggets) {
    await ctx.db.delete(nugget._id);
  }

  return { reset: true };
}

/**
 * Helper to recompute and patch channel metrics inside the same Convex transaction.
 */
async function recomputeChannelMetricsInTx(
  ctx: MutationCtx,
  channelId: Id<"channels">
): Promise<void> {
  const videos = await ctx.db
    .query("videos")
    .withIndex("by_channel", (q) => q.eq("channelId", channelId))
    .filter((q) => q.eq(q.field("status"), "completed"))
    .collect();

  if (videos.length === 0) return;

  const sortedVideos = videos.sort((a, b) => (b.analyzedAt ?? 0) - (a.analyzedAt ?? 0));

  const analyses = await Promise.all(
    sortedVideos.map((video) =>
      ctx.db
        .query("analyses")
        .withIndex("by_video", (q) => q.eq("videoId", video._id))
        .order("desc")
        .first()
    )
  );

  const validAnalyses = analyses.filter((a): a is NonNullable<typeof a> => a !== null);
  if (validAnalyses.length === 0) return;

  const nuggets = await ctx.db
    .query("nuggets")
    .withIndex("by_channel", (q) => q.eq("channelId", channelId))
    .collect();

  const metrics = computeChannelMetrics({
    analysesMostRecentFirst: validAnalyses,
    nuggetInsights: nuggets.map((n) => n.insight),
  });

  if (!metrics) return;

  await ctx.db.patch(channelId, {
    avgDeceptionScore: metrics.avgDeceptionScore,
    avgSubstanceScore: metrics.avgSubstanceScore,
    totalVideosAnalyzed: metrics.totalVideosAnalyzed,
    lastAnalyzedAt: Date.now(),
    substanceTrend: metrics.substanceTrend,
    topRepeatedPhrases: metrics.topRepeatedPhrases,
  });
}

// ============================================
// ATOMIC STATE-MACHINE MUTATIONS
// ============================================

export const createJob = internalMutation({
  args: {
    videoId: v.id("videos"),
    priority: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (existing) {
      return existing._id;
    }

    return await createInitialJobForVideo(ctx, args.videoId, args.priority ?? 0);
  },
});

/**
 * Atomically claim the highest-priority queued job.
 * Eliminates the TOCTOU double-claim race between overlapping cron ticks and manual triggers.
 */
export const claimNextQueuedJob = internalMutation({
  args: {},
  handler: async (ctx) => {
    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .order("desc")
      .first();

    if (!job) {
      return { claimed: false as const, reason: "no_queued_jobs" as const };
    }

    const decision = decideClaimJob(job);
    if (!decision.allowed) {
      return { claimed: false as const, reason: decision.reason };
    }

    const video = await ctx.db.get(job.videoId);
    if (!video) {
      await ctx.db.patch(job._id, {
        status: "failed",
        completedAt: Date.now(),
        lastError: "Video not found",
        attempts: job.attempts + 1,
      });
      return { claimed: false as const, reason: "video_not_found" as const };
    }

    const now = Date.now();
    await ctx.db.patch(job._id, {
      status: decision.nextJobStatus,
      startedAt: now,
      completedAt: undefined,
      currentStep: undefined,
      runGeneration: decision.nextRunGeneration,
    });

    await ctx.db.patch(job.videoId, {
      status: decision.nextVideoStatus,
      errorMessage: undefined,
    });

    return {
      claimed: true as const,
      jobId: job._id,
      videoId: job.videoId,
      runGeneration: decision.nextRunGeneration,
    };
  },
});

/**
 * Atomically claim a specific video's job for manual triggerAnalysis.
 */
export const claimJobForVideo = internalMutation({
  args: { videoId: v.id("videos") },
  handler: async (ctx, args) => {
    const video = await ctx.db.get(args.videoId);
    if (!video) {
      return { claimed: false as const, reason: "video_not_found" as const };
    }

    if (video.status === "completed") {
      return {
        claimed: false as const,
        alreadyCompleted: true as const,
        reason: "already_completed" as const,
      };
    }

    let job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (!job) {
      const jobId = await createInitialJobForVideo(ctx, args.videoId, 0);
      job = await ctx.db.get(jobId);
      if (!job) {
        return { claimed: false as const, reason: "job_creation_failed" as const };
      }
    }

    // Allow manual trigger on a failed job by transitioning failed -> queued first
    let claimCandidate = job;
    if (job.status === "failed") {
      const resubmitRule = lookupJobTransition("failed", "resubmit");
      if (resubmitRule.allowed) {
        await ctx.db.patch(job._id, {
          status: "queued",
          attempts: 0,
          lastError: undefined,
          currentStep: undefined,
          startedAt: undefined,
          completedAt: undefined,
        });
        claimCandidate = { ...job, status: "queued", attempts: 0 };
      }
    }

    const decision = decideClaimJob(claimCandidate);
    if (!decision.allowed) {
      return {
        claimed: false as const,
        alreadyCompleted: claimCandidate.status === "completed",
        alreadyProcessing: claimCandidate.status === "processing",
        reason: decision.reason,
      };
    }

    const now = Date.now();
    await ctx.db.patch(job._id, {
      status: decision.nextJobStatus,
      startedAt: now,
      completedAt: undefined,
      currentStep: undefined,
      runGeneration: decision.nextRunGeneration,
    });

    await ctx.db.patch(args.videoId, {
      status: decision.nextVideoStatus,
      errorMessage: undefined,
    });

    return {
      claimed: true as const,
      jobId: job._id,
      videoId: args.videoId,
      runGeneration: decision.nextRunGeneration,
    };
  },
});

/**
 * Advance current pipeline step for an active processing run (fenced by runGeneration).
 */
export const advanceJobStep = internalMutation({
  args: {
    videoId: v.id("videos"),
    currentStep: v.union(
      v.literal("fetching_transcript"),
      v.literal("running_critic"),
      v.literal("running_extractor"),
      v.literal("running_verifier"),
      v.literal("indexing_nuggets")
    ),
    runGeneration: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (!job || job.status !== "processing") {
      return { updated: false as const };
    }

    if (
      args.runGeneration !== undefined &&
      job.runGeneration !== undefined &&
      args.runGeneration !== job.runGeneration
    ) {
      return { updated: false as const, stale: true as const };
    }

    await ctx.db.patch(job._id, { currentStep: args.currentStep });
    await ctx.db.patch(args.videoId, {
      status: projectVideoStatusForStep("processing", args.currentStep),
    });

    return { updated: true as const };
  },
});

/**
 * Atomically record a dispatch/transcript failure with fresh attempt accounting.
 * Requeues if under MAX_RETRY_ATTEMPTS (clearing startedAt & currentStep), else marks failed.
 */
export const recordDispatchFailure = internalMutation({
  args: {
    videoId: v.id("videos"),
    errorMessage: v.string(),
    runGeneration: v.optional(v.number()),
    allowRetry: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (!job) {
      return { action: "noop" as const, reason: "job_not_found" };
    }

    const decision = decideDispatchFailure(job, {
      incomingRunGeneration: args.runGeneration,
      allowRetry: args.allowRetry ?? true,
      maxRetryAttempts: MAX_RETRY_ATTEMPTS,
    });

    if (decision.action === "noop") {
      return { action: "noop" as const, reason: decision.reason };
    }

    if (decision.action === "requeue") {
      await ctx.db.patch(job._id, {
        status: decision.nextJobStatus,
        attempts: decision.nextAttempts,
        startedAt: undefined,
        currentStep: undefined,
        lastError: `Attempt ${decision.nextAttempts}: ${args.errorMessage}`,
      });
      await ctx.db.patch(args.videoId, {
        status: decision.nextVideoStatus,
        errorMessage: undefined,
      });
      return {
        action: "requeued" as const,
        attempts: decision.nextAttempts,
      };
    }

    await ctx.db.patch(job._id, {
      status: decision.nextJobStatus,
      attempts: decision.nextAttempts,
      completedAt: Date.now(),
      lastError:
        args.allowRetry === false
          ? args.errorMessage
          : `Max retries exceeded. Last error: ${args.errorMessage}`,
    });
    await ctx.db.patch(args.videoId, {
      status: decision.nextVideoStatus,
      errorMessage:
        args.allowRetry === false
          ? args.errorMessage
          : `Analysis failed after ${MAX_RETRY_ATTEMPTS} attempts`,
    });

    return {
      action: "marked_failed" as const,
      attempts: decision.nextAttempts,
    };
  },
});

/**
 * Atomically commit a completed analysis webhook:
 *   - Guards status === "processing" and matching runGeneration (idempotent if already completed)
 *   - Inserts analyses + nuggets rows
 *   - Marks analysisJobs & videos completed
 *   - Recomputes channel metrics
 * All within ONE atomic Convex transaction (zero split-brain, zero duplicate rows).
 */
export const completeAnalysisRun = internalMutation({
  args: {
    videoId: v.id("videos"),
    runGeneration: v.optional(v.number()),
    overallTake: v.string(),
    misleadingPoints: v.string(),
    validNuggetsRaw: v.string(),
    hardPartsSkipped: v.string(),
    deceptionScore: v.number(),
    substanceScore: v.number(),
    noveltyScore: v.optional(v.number()),
    rigorScore: v.optional(v.number()),
    marketingRatio: v.optional(v.number()),
    actionPlaybook: v.optional(v.string()),
    checklists: v.optional(v.string()),
    templates: v.optional(v.string()),
    whatToIgnore: v.optional(v.string()),
    verifierCorrections: v.optional(v.string()),
    fairTake: v.optional(v.string()),
    modelsUsed: v.optional(v.string()),
    totalTokensUsed: v.optional(v.number()),
    totalCost: v.optional(v.number()),
    nuggets: v.array(
      v.object({
        insight: v.string(),
        quote: v.string(),
        timestamp: v.optional(v.string()),
        conditions_when_true: v.string(),
        confidence: v.number(),
      })
    ),
    extractorOutput: v.optional(
      v.object({
        tools: v.array(
          v.object({
            tool: v.string(),
            purpose: v.string(),
            alternatives: v.array(v.string()),
            pricing: v.string(),
          })
        ),
        principles: v.array(
          v.object({
            principle: v.string(),
            explanation: v.string(),
            application: v.string(),
          })
        ),
      })
    ),
  },
  handler: async (ctx, args) => {
    const video = await ctx.db.get(args.videoId);
    if (!video) {
      return { status: "not_found" as const, reason: "Video not found" };
    }

    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (!job) {
      return { status: "rejected" as const, reason: "Job not found for video" };
    }

    const decision = decideWebhookCompletion(job, args.runGeneration);

    if (decision.action === "ignore_already_completed") {
      const existingAnalysis = await ctx.db
        .query("analyses")
        .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
        .order("desc")
        .first();
      return {
        status: "already_completed" as const,
        analysisId: existingAnalysis?._id,
        reason: decision.reason,
      };
    }

    if (decision.action !== "commit") {
      return {
        status: "rejected" as const,
        reason: decision.reason,
      };
    }

    const now = Date.now();

    const analysisId = await ctx.db.insert("analyses", {
      videoId: args.videoId,
      overallTake: args.overallTake,
      misleadingPoints: args.misleadingPoints,
      validNuggetsRaw: args.validNuggetsRaw,
      hardPartsSkipped: args.hardPartsSkipped,
      deceptionScore: clampScore(args.deceptionScore),
      substanceScore: clampScore(args.substanceScore),
      noveltyScore: args.noveltyScore !== undefined ? clampScore(args.noveltyScore) : undefined,
      rigorScore: args.rigorScore !== undefined ? clampScore(args.rigorScore) : undefined,
      marketingRatio:
        args.marketingRatio !== undefined ? clampUnitInterval(args.marketingRatio, 0.5) : undefined,
      actionPlaybook: args.actionPlaybook,
      checklists: args.checklists,
      templates: args.templates,
      whatToIgnore: args.whatToIgnore,
      verifierCorrections: args.verifierCorrections,
      fairTake: args.fairTake,
      modelsUsed: args.modelsUsed,
      totalTokensUsed: args.totalTokensUsed,
      totalCost: args.totalCost,
      createdAt: now,
      completedAt: now,
    });

    const channelId = video.channelId;
    const insertPromises: Array<Promise<Id<"nuggets">>> = [];

    for (const nugget of args.nuggets) {
      insertPromises.push(
        ctx.db.insert("nuggets", {
          videoId: args.videoId,
          analysisId,
          channelId,
          insight: nugget.insight,
          category: categorizeNugget(nugget.insight),
          sourceQuote: nugget.quote,
          timestamp: nugget.timestamp,
          conditionsWhenTrue: nugget.conditions_when_true,
          confidence: clampUnitInterval(nugget.confidence, 0.5),
          isVerified: false,
          createdAt: now,
        })
      );
    }

    if (args.extractorOutput) {
      for (const tool of args.extractorOutput.tools) {
        insertPromises.push(
          ctx.db.insert("nuggets", {
            videoId: args.videoId,
            analysisId,
            channelId,
            insight: `Tool: ${tool.tool} - ${tool.purpose}`,
            category: "tool",
            conditionsWhenTrue: `Pricing: ${tool.pricing}. Alternatives: ${tool.alternatives.join(", ")}`,
            confidence: 0.9,
            isVerified: false,
            createdAt: now,
          })
        );
      }

      for (const principle of args.extractorOutput.principles) {
        insertPromises.push(
          ctx.db.insert("nuggets", {
            videoId: args.videoId,
            analysisId,
            channelId,
            insight: principle.principle,
            category: "principle",
            conditionsWhenTrue: `${principle.explanation} Application: ${principle.application}`,
            confidence: 0.7,
            isVerified: false,
            createdAt: now,
          })
        );
      }
    }

    await Promise.all(insertPromises);

    await ctx.db.patch(job._id, {
      status: decision.nextJobStatus,
      currentStep: "indexing_nuggets",
      completedAt: now,
      lastError: undefined,
    });

    await ctx.db.patch(args.videoId, {
      status: decision.nextVideoStatus,
      analyzedAt: now,
      errorMessage: undefined,
    });

    if (channelId) {
      await recomputeChannelMetricsInTx(ctx, channelId);
    }

    return {
      status: "committed" as const,
      analysisId,
    };
  },
});

/**
 * Atomically record a failure webhook, guarded against stale runGeneration and terminal completed state.
 */
export const failAnalysisRun = internalMutation({
  args: {
    videoId: v.id("videos"),
    errorMessage: v.string(),
    runGeneration: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", args.videoId))
      .first();

    if (!job) {
      return { status: "rejected" as const, reason: "Job not found for video" };
    }

    const decision = decideWebhookFailure(job, args.runGeneration);

    if (decision.action === "ignore_already_completed") {
      return { status: "already_completed" as const, reason: decision.reason };
    }

    if (decision.action !== "mark_failed") {
      return { status: "rejected" as const, reason: decision.reason };
    }

    await ctx.db.patch(job._id, {
      status: decision.nextJobStatus,
      completedAt: Date.now(),
      lastError: args.errorMessage,
      attempts: decision.nextAttempts,
    });

    await ctx.db.patch(args.videoId, {
      status: decision.nextVideoStatus,
      errorMessage: args.errorMessage,
    });

    return { status: "failed" as const, attempts: decision.nextAttempts };
  },
});

/**
 * Legacy-compatible status updater guarded by the canonical state machine.
 * Never reverts a completed job and clears startedAt whenever moving back to queued.
 */
export const updateStatus = internalMutation({
  args: {
    videoId: v.id("videos"),
    status: v.optional(
      v.union(
        v.literal("queued"),
        v.literal("processing"),
        v.literal("completed"),
        v.literal("failed")
      )
    ),
    currentStep: v.optional(
      v.union(
        v.literal("fetching_transcript"),
        v.literal("running_critic"),
        v.literal("running_extractor"),
        v.literal("running_verifier"),
        v.literal("indexing_nuggets")
      )
    ),
    lastError: v.optional(v.string()),
    agentThreadId: v.optional(v.string()),
    lastCheckpoint: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { videoId, ...updates } = args;

    const job = await ctx.db
      .query("analysisJobs")
      .withIndex("by_video", (q) => q.eq("videoId", videoId))
      .first();

    if (!job) {
      throw new Error("Job not found for video");
    }

    // Completed is strictly terminal under automated updates
    if (job.status === "completed") {
      return;
    }

    const patchData: Record<string, unknown> = {};

    if (updates.status !== undefined) {
      patchData.status = updates.status;
      if (updates.status === "processing" && !job.startedAt) {
        patchData.startedAt = Date.now();
      }
      if (updates.status === "queued") {
        patchData.startedAt = undefined;
        patchData.currentStep = undefined;
      }
      if (updates.status === "completed" || updates.status === "failed") {
        patchData.completedAt = Date.now();
      }
    }

    if (updates.currentStep !== undefined && updates.status !== "queued") {
      patchData.currentStep = updates.currentStep;
    }

    if (updates.lastError !== undefined) {
      patchData.lastError = updates.lastError;
      patchData.attempts = job.attempts + 1;
    }

    if (updates.agentThreadId !== undefined) {
      patchData.agentThreadId = updates.agentThreadId;
    }

    if (updates.lastCheckpoint !== undefined) {
      patchData.lastCheckpoint = updates.lastCheckpoint;
    }

    await ctx.db.patch(job._id, patchData);
  },
});

export const markJobStarted = internalMutation({
  args: { jobId: v.id("analysisJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) return { started: false };
    const decision = decideClaimJob(job);
    if (!decision.allowed) return { started: false };

    await ctx.db.patch(args.jobId, {
      status: decision.nextJobStatus,
      startedAt: Date.now(),
      runGeneration: decision.nextRunGeneration,
    });
    return { started: true, runGeneration: decision.nextRunGeneration };
  },
});

/**
 * Atomically recover a stuck job.
 * Re-verifies BOTH status === "processing" AND elapsed time > STUCK_JOB_THRESHOLD_MS
 * inside the mutation, and updates BOTH analysisJobs and videos in one transaction.
 */
export const resetStuckJob = internalMutation({
  args: {
    jobId: v.id("analysisJobs"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return { success: false, error: "Job not found" };
    }

    const decision = decideStuckJobRecovery(job, Date.now(), {
      thresholdMs: STUCK_JOB_THRESHOLD_MS,
      maxRecoveryAttempts: MAX_RECOVERY_ATTEMPTS,
    });

    if (decision.action === "noop") {
      return {
        success: true,
        action: "noop" as const,
        attempts: job.attempts,
        reason: decision.reason,
      };
    }

    if (decision.action === "marked_failed") {
      await ctx.db.patch(args.jobId, {
        status: decision.nextJobStatus,
        completedAt: Date.now(),
        lastError: `Job stuck and exceeded max recovery attempts (${MAX_RECOVERY_ATTEMPTS}). Last reason: ${args.reason}`,
        attempts: decision.nextAttempts,
      });

      await ctx.db.patch(job.videoId, {
        status: decision.nextVideoStatus,
        errorMessage: "Analysis failed after multiple recovery attempts",
      });

      return {
        success: true,
        action: "marked_failed" as const,
        attempts: decision.nextAttempts,
      };
    }

    await ctx.db.patch(args.jobId, {
      status: decision.nextJobStatus,
      startedAt: undefined,
      currentStep: undefined,
      lastError: `Recovery attempt ${decision.nextAttempts}: ${args.reason}`,
      attempts: decision.nextAttempts,
    });

    await ctx.db.patch(job.videoId, {
      status: decision.nextVideoStatus,
      errorMessage: undefined,
    });

    return {
      success: true,
      action: "requeued" as const,
      attempts: decision.nextAttempts,
    };
  },
});

/**
 * Reset all failed jobs back to queued status (atomic per-job + video).
 */
export const resetAllFailedJobs = mutation({
  args: {},
  handler: async (ctx) => {
    const failed = await ctx.db
      .query("analysisJobs")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .collect();

    const rule = lookupJobTransition("failed", "resubmit");
    const results = [];

    for (const job of failed) {
      await ctx.db.patch(job._id, {
        status: rule.nextJobStatus,
        attempts: 0,
        lastError: undefined,
        currentStep: undefined,
        startedAt: undefined,
        completedAt: undefined,
      });

      await ctx.db.patch(job.videoId, {
        status: rule.nextVideoStatus,
        errorMessage: undefined,
      });

      results.push({ jobId: job._id, videoId: job.videoId });
    }

    return { reset: results.length, jobs: results };
  },
});
