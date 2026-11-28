-- AUTO-GENERATED FILE — DO NOT EDIT MANUALLY.
-- Generated from production TypeScript sources:
--   * convex/domain/analysisLifecycle.ts (JOB_TRANSITION_TABLE)
--   * convex/domain/scoring.ts (CONTENT_VERDICT_MATRIX, classifyScoreBand, classifyDeceptionTier, classifyTrustRating)
-- Regenerate via: npm run export:lean

namespace GriftFilter

inductive JobStatus where
  | queued
  | processing
  | completed
  | failed
  deriving DecidableEq, Repr, BEq

def allJobStatuses : List JobStatus :=
  [.queued, .processing, .completed, .failed]

inductive VideoStatus where
  | pending
  | fetchingTranscript
  | analyzing
  | completed
  | failed
  deriving DecidableEq, Repr, BEq

inductive JobEvent where
  | claim
  | advanceStep
  | complete
  | failRetryable
  | failPermanent
  | recoverRequeue
  | recoverFail
  | resubmit
  deriving DecidableEq, Repr, BEq

def allJobEvents : List JobEvent :=
  [.claim, .advanceStep, .complete, .failRetryable, .failPermanent, .recoverRequeue, .recoverFail, .resubmit]

structure JobTransitionRule where
  fromStatus : JobStatus
  event : JobEvent
  allowed : Bool
  nextJobStatus : JobStatus
  nextVideoStatus : VideoStatus
  bumpRunGeneration : Bool
  clearStartedAt : Bool
  deriving DecidableEq, Repr, BEq

def jobTransitionTable : List JobTransitionRule := [
  { fromStatus := .queued, event := .claim, allowed := true, nextJobStatus := .processing, nextVideoStatus := .analyzing, bumpRunGeneration := true, clearStartedAt := false },
  { fromStatus := .queued, event := .advanceStep, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .queued, event := .complete, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .queued, event := .failRetryable, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .queued, event := .failPermanent, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .queued, event := .recoverRequeue, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .queued, event := .recoverFail, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .queued, event := .resubmit, allowed := false, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .processing, event := .claim, allowed := false, nextJobStatus := .processing, nextVideoStatus := .analyzing, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .processing, event := .advanceStep, allowed := true, nextJobStatus := .processing, nextVideoStatus := .analyzing, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .processing, event := .complete, allowed := true, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .processing, event := .failRetryable, allowed := true, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := true },
  { fromStatus := .processing, event := .failPermanent, allowed := true, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .processing, event := .recoverRequeue, allowed := true, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := true },
  { fromStatus := .processing, event := .recoverFail, allowed := true, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .processing, event := .resubmit, allowed := false, nextJobStatus := .processing, nextVideoStatus := .analyzing, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .claim, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .advanceStep, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .complete, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .failRetryable, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .failPermanent, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .recoverRequeue, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .recoverFail, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .completed, event := .resubmit, allowed := false, nextJobStatus := .completed, nextVideoStatus := .completed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .claim, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .advanceStep, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .complete, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .failRetryable, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .failPermanent, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .recoverRequeue, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .recoverFail, allowed := false, nextJobStatus := .failed, nextVideoStatus := .failed, bumpRunGeneration := false, clearStartedAt := false },
  { fromStatus := .failed, event := .resubmit, allowed := true, nextJobStatus := .queued, nextVideoStatus := .pending, bumpRunGeneration := false, clearStartedAt := true }
]

inductive ScoreBand where
  | low
  | medium
  | high
  deriving DecidableEq, Repr, BEq

def allScoreBands : List ScoreBand :=
  [.low, .medium, .high]

inductive DeceptionTier where
  | genuinelyEducational
  | mostlyLegitimate
  | moderatelyPromotional
  | marketingHeavy
  | heavyGrift
  | pureGrift
  deriving DecidableEq, Repr, BEq

inductive TrustRating where
  | high
  | medium
  | low
  deriving DecidableEq, Repr, BEq

inductive ContentVerdict where
  | gem
  | solidValue
  | honestLightweight
  | valuableButHyped
  | mixedPromo
  | promotionalFluff
  | manipulativeNuggets
  | heavyGriftMixed
  | pureGrift
  deriving DecidableEq, Repr, BEq

structure VerdictRule where
  deceptionBand : ScoreBand
  substanceBand : ScoreBand
  verdict : ContentVerdict
  deriving DecidableEq, Repr, BEq

def verdictMatrix : List VerdictRule := [
  { deceptionBand := .low, substanceBand := .high, verdict := .gem },
  { deceptionBand := .low, substanceBand := .medium, verdict := .solidValue },
  { deceptionBand := .low, substanceBand := .low, verdict := .honestLightweight },
  { deceptionBand := .medium, substanceBand := .high, verdict := .valuableButHyped },
  { deceptionBand := .medium, substanceBand := .medium, verdict := .mixedPromo },
  { deceptionBand := .medium, substanceBand := .low, verdict := .promotionalFluff },
  { deceptionBand := .high, substanceBand := .high, verdict := .manipulativeNuggets },
  { deceptionBand := .high, substanceBand := .medium, verdict := .heavyGriftMixed },
  { deceptionBand := .high, substanceBand := .low, verdict := .pureGrift }
]

def scoreBandTable : List ScoreBand := [
  .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high
]

def deceptionTierTable : List DeceptionTier := [
  .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .genuinelyEducational, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .mostlyLegitimate, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .moderatelyPromotional, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .marketingHeavy, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .heavyGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift, .pureGrift
]

def trustRatingTable : List TrustRating := [
  .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .high, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .medium, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low, .low
]

end GriftFilter
