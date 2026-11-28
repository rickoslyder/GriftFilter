import GriftFilter.GeneratedTables

namespace GriftFilter

-- Canonical projection from JobStatus to VideoStatus
def canonicalVideoStatus : JobStatus → VideoStatus
  | .queued => .pending
  | .processing => .analyzing
  | .completed => .completed
  | .failed => .failed

def bandRank : ScoreBand → Nat
  | .low => 0
  | .medium => 1
  | .high => 2

def deceptionTierRank : DeceptionTier → Nat
  | .genuinelyEducational => 0
  | .mostlyLegitimate => 1
  | .moderatelyPromotional => 2
  | .marketingHeavy => 3
  | .heavyGrift => 4
  | .pureGrift => 5

def trustRatingRank : TrustRating → Nat
  | .low => 0
  | .medium => 1
  | .high => 2

def countJobRules (s : JobStatus) (e : JobEvent) : Nat :=
  (jobTransitionTable.filter (fun r => r.fromStatus == s && r.event == e)).length

def countVerdictRules (d s : ScoreBand) : Nat :=
  (verdictMatrix.filter (fun r => r.deceptionBand == d && r.substanceBand == s)).length

def isMonotoneNat : List Nat → Bool
  | [] => true
  | [_] => true
  | x :: y :: rest => decide (x ≤ y) && isMonotoneNat (y :: rest)

def isAntitoneNat : List Nat → Bool
  | [] => true
  | [_] => true
  | x :: y :: rest => decide (y ≤ x) && isAntitoneNat (y :: rest)

-- ============================================================================
-- 1. ANALYSIS JOB TRANSITION MATRIX PROOFS (32 cells = 4 statuses x 8 events)
-- ============================================================================

theorem job_table_exact_size :
    jobTransitionTable.length = 32 := by
  decide

theorem job_table_exhaustive_and_deterministic :
    allJobStatuses.all (fun s =>
      allJobEvents.all (fun e => countJobRules s e == 1)) = true := by
  decide

theorem completed_strictly_terminal :
    jobTransitionTable.all (fun r =>
      if r.fromStatus == .completed then
        !r.allowed && r.nextJobStatus == .completed && r.nextVideoStatus == .completed
      else true) = true := by
  decide

theorem video_job_projection_coherent :
    jobTransitionTable.all (fun r =>
      r.nextVideoStatus == canonicalVideoStatus r.nextJobStatus) = true := by
  decide

theorem disallowed_transitions_preserve_state :
    jobTransitionTable.all (fun r =>
      if !r.allowed then r.nextJobStatus == r.fromStatus else true) = true := by
  decide

theorem claim_uniquely_bumps_run_generation :
    jobTransitionTable.all (fun r =>
      r.bumpRunGeneration == (r.fromStatus == .queued && r.event == .claim && r.allowed)) = true := by
  decide

theorem requeue_always_clears_started_at :
    jobTransitionTable.all (fun r =>
      if r.allowed && r.nextJobStatus == .queued then r.clearStartedAt else true) = true := by
  decide

theorem failed_state_is_recoverable :
    jobTransitionTable.any (fun r =>
      r.fromStatus == .failed && r.allowed && r.nextJobStatus == .queued) = true := by
  decide

theorem processing_can_reach_completed :
    jobTransitionTable.any (fun r =>
      r.fromStatus == .processing && r.event == .complete && r.allowed && r.nextJobStatus == .completed) = true := by
  decide

-- ============================================================================
-- 2. CONTENT VERDICT MATRIX PROOFS (9 cells = 3 deception x 3 substance)
-- ============================================================================

theorem verdict_matrix_exact_size :
    verdictMatrix.length = 9 := by
  decide

theorem verdict_matrix_exhaustive_and_deterministic :
    allScoreBands.all (fun d =>
      allScoreBands.all (fun s => countVerdictRules d s == 1)) = true := by
  decide

theorem verdict_matrix_distinct_outcomes :
    (verdictMatrix.map (fun r => r.verdict)).eraseDups.length = 9 := by
  decide

theorem high_deception_never_labeled_gem_or_solid :
    verdictMatrix.all (fun r =>
      if r.deceptionBand == .high then
        r.verdict != .gem && r.verdict != .solidValue && r.verdict != .honestLightweight
      else true) = true := by
  decide

-- ============================================================================
-- 3. 101-POINT SCORE CLASSIFICATION PROOFS (scores 0..100)
-- ============================================================================

theorem score_band_table_complete_and_monotone :
    scoreBandTable.length = 101 ∧
    isMonotoneNat (scoreBandTable.map bandRank) = true := by
  decide

theorem deception_tier_table_complete_and_monotone :
    deceptionTierTable.length = 101 ∧
    isMonotoneNat (deceptionTierTable.map deceptionTierRank) = true := by
  decide

theorem trust_rating_table_complete_and_antitone :
    trustRatingTable.length = 101 ∧
    isAntitoneNat (trustRatingTable.map trustRatingRank) = true := by
  decide

theorem high_band_iff_grift_tier :
    (List.zip scoreBandTable deceptionTierTable).all (fun pair =>
      (pair.1 == .high) == (pair.2 == .heavyGrift || pair.2 == .pureGrift)) = true := by
  decide

end GriftFilter
