import Lake
open Lake DSL

package «griftfilter» where
  -- Pure Lean 4 finite verification package (no Mathlib dependency)

@[default_target]
lean_lib «GriftFilter» where
  roots := #[`GriftFilter]
