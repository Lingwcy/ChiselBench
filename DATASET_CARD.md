# ChiselBench Dataset Card (v1.0.0)

## 1. Overview
**ChiselBench** is a deterministic, verifiable benchmark evaluating programmatic 3D architectural reasoning, spatial debugging, modular scene editing, and parametric sculpting inside a voxel sandbox. Every instance is verified purely by deterministic geometric, topological, and functional verifiers — with zero LLM-as-a-Judge subjectivity.

## 2. Dataset Composition & Splits
ChiselBench v1.0.0 contains **32 symmetric instances** split evenly across `dev` (16) and `test` (16), with **exactly 4 tasks per track in each split**:

| Track | `dev` (16) | `test` (16) | Core Capability Tested |
| --- | --- | --- | --- |
| `arch_gen` | `arch-01-cottage` (easy), `arch-02-duplex-villa` (hard), `arch-05-blacksmith-forge` (easy), `arch-06-glass-conservatory` (medium) | `arch-03-courtyard-pavilion` (medium), `arch-04-watchtower-keep` (hard), `arch-07-canal-townhouse` (hard), `arch-08-desert-courtyard-riad` (medium) | From-scratch walkable multi-room/multi-story architecture, roof enclosure, indoor lighting, anti-boxiness AGS |
| `spatial_repair` | `repair-01-leaky-floating-cabin` (medium), `repair-02-blocked-door-and-stairs` (medium), `repair-05-chapel-roof-and-door` (easy), `repair-06-tavern-stairs-and-floating` (hard) | `repair-03-schem-cottage-leak` (medium, `.schem`), `repair-04-schem-villa-door` (hard, `.schem`), `repair-07-schem-forge-defects` (medium, `.schem`), `repair-08-schem-manor-defects` (hard, `.schem`) | Diagnosing & surgically repairing planted 3D structural defects while preserving >=88–90% of existing geometry |
| `modular_edit` | `edit-01-modular-roof-swap` (medium), `edit-02-interior-fireplace-and-lighting` (hard), `edit-05-garden-pergola-addition` (easy), `edit-06-attic-dormer-roof` (hard) | `edit-03-porch-canopy-upgrade` (medium), `edit-04-library-interior-overhaul` (hard), `edit-07-balcony-terrace-retrofit` (medium), `edit-08-workshop-interior-furnish` (hard) | Scoped single-module replacement with 100% zero-contamination isolation on protected sibling modules |
| `organic_sculpt` | `sculpt-01-jade-dragon` (hard), `sculpt-02-river-arch-bridge` (hard), `sculpt-05-sakura-waterfall-cliff` (medium), `sculpt-06-ancient-stone-archway` (easy) | `sculpt-03-alpine-shrine-grove` (medium), `sculpt-04-twisting-crystal-spire` (hard), `sculpt-07-coastal-lighthouse-rock` (hard), `sculpt-08-zen-lantern-garden` (medium) | Grounded parametric spline sculpting, terrain erosion/grading, water/botanical composition, anti-boxiness AGS |

Difficulty distribution across all 32 tasks: **6 easy**, **14 medium**, **12 hard** (with 4 binary `.schem` test tasks and `minAgsScore` anti-boxiness gates on all newly added generation/sculpting tasks).

## 3. Experimental Axes
1. **Tool Regime (`ToolRegime`)**: `full_dsl` (primitives + Chisel architectural/spline/terrain/flora DSL) vs. `primitive_only` (strictly low-level block/box/fill primitives, enforced statically with comment-stripping and bracket/destructuring bypass prevention).
2. **Feedback Regime (`FeedbackRegime`)**: `single_shot` (no inspection tools) vs. `lint_only` (deterministic 3D topological linter) vs. `lint_slice2d` (3D linter + coordinate-labeled 2D ASCII floor/section slices).

## 4. Deterministic Metrics & Anti-Gaming Design
- **ESR (Execution Success Rate)**: Binary indicator of clean sandbox execution without runtime or regime violations.
- **TSI (Topological & Structural Integrity, 0–100)**: Equal 20-point deductions across 5 deterministic 3D checks: 26-neighbor grounding, indoor sky-raycast roof watertightness, `0.6x1.8` doorway clearance, stair headroom, and 3D walkability BFS reachability.
- **FCS (Functional Constraint Satisfaction, 0–100)**: Fraction of task-specific geometric, semantic-element, material-diversity, doorway/window/stair, and indoor floor lighting-coverage checks passed.
- **ELP (Edit Locality & Preservation, 0–100; edit tracks only)**: Combines voxel preservation recall, 100% protected-module isolation (`isolationFactor = 0.3` penalty on any protected mismatch), and **preservation-gated defect resolution** (`effectiveDefectResolution = defectResolutionRate * recallNormalized * isolationFactor`), mathematically preventing delete-and-rebuild reward hacking.
- **Composite Score**:
  - Generation/Sculpting tracks: `10 * ESR + 0.45 * TSI + 0.45 * FCS`
  - Repair/Edit tracks: `10 * ESR + 0.30 * TSI + 0.25 * FCS + 0.35 * ELP`
- **Strict Pass**: `lint.passed && allConstraintsPassed && editLocalityPassed`.
- **Statistical Reporting**: 95% Wilson score confidence intervals, Chen et al. (2021) unbiased `pass@k`, and paired two-sided exact McNemar test (`cli.ts compare`).

## 5. Integrity & Reproducibility Guarantees
- Every task directory (`task.json` + `.js` + `.schem`) is SHA-256 hashed in `dataset/manifest.json`; `cli.ts validate` and `cli.ts eval` automatically verify disk integrity against the manifest before scoring.
- `ChiselEnv.exportSubmission()` records the exact surviving post-`undo` action stack so offline `cli.ts eval --predictions=...` matches live multi-step episodes bit-for-bit.
- Untrusted submissions can be evaluated inside memory-capped (256 MB) and wall-clock-bounded V8 `worker_threads` isolates (`--isolated`).
- Cross-language consumption is supported via `dataset/instances.jsonl`, JSON Schema Draft 2020-12 (`dataset/task.schema.json`, `dataset/prediction.schema.json`), NDJSON Stdio RPC (`cli.ts serve-env`), and the zero-dependency Python SDK (`sdk/python/chisel_env.py`).
