# ChiselBench (v1.0)

**A Verifiable, Data-Driven Benchmark for Programmatic 3D Architectural Reasoning, Spatial Debugging, and Modular Scene Editing**

ChiselBench v1.0 is a self-contained, **zero-runtime-dependency** benchmark (requiring only Node.js `>=22.18`) engineered to match the core architecture of mainstream agent & 3D code benchmarks (SWE-bench, OSWorld-V2, 3DCodeBench, 3DHarnessBench, BlenderGym, GPTEval3D):

1. **Data ≠ Code + SHA-256 Pinning + JSON Schema (`dataset/`, `src/schema/validate.ts`)**:
   - **32 symmetric verified tasks** across 4 tracks (`arch_gen`, `spatial_repair`, `modular_edit`, `organic_sculpt`) and 2 splits (**16 `dev` + 16 `test`**, 4 tasks per track in each split, including 4 `.schem`-backed binary blueprint repair tasks).
   - Tasks live as self-contained JSON manifests + script/blueprint assets (`.js`, `.schem`, `.litematic`) with SHA-256 hashes pinned in `dataset/manifest.json` and verified automatically before `eval`, `run`, and `matrix` to detect silent dataset drift or tampering.
   - Ships machine-readable JSON Schema (Draft 2020-12) files (`dataset/task.schema.json`, `dataset/prediction.schema.json`), a NeurIPS-style `DATASET_CARD.md`, and a HuggingFace-compatible flat export (`src/cli.ts export-dataset` → `dataset/instances.jsonl`).
2. **Frozen Zero-Dependency Voxel Engine + Stateful Environment + Cross-Language RPC (`src/engine/`, `src/env/`, `sdk/python/`)**:
   - Bundles a version-pinned v1.0 snapshot of the pure-Node voxel sandbox, architectural DSL, 3D structural linter, and `.schem`/`.litematic` codec under `src/engine/`, ensuring long-term score reproducibility independent of upstream product changes.
   - `ChiselEnv` exposes a clean `reset(task) -> step(action) -> evaluate()` contract (`execute`, `module_upsert`, `module_read`, `inspect_lint`, `inspect_slice2d`, `undo`, `finish`) with strict `ToolRegime` (`full_dsl` | `primitive_only`) and `FeedbackRegime` (`single_shot` | `lint_only` | `lint_slice2d`) isolation.
   - `stdio-server.ts` (`src/cli.ts serve-env`) + zero-dependency Python SDK (`sdk/python/chisel_env.py`) let external Python/Go/Rust agent and RL harnesses drive `ChiselEnv` directly over NDJSON stdio.
   - `isolated-eval.ts` (`--isolated`) evaluates untrusted submissions inside parallel `worker_threads` V8 isolates with hard heap caps (256 MB) and wall-clock termination.
3. **Composable Deterministic Verifiers, Anti-Boxiness AGS, Multi-View VLM Judge & Statistical Rigor (`src/evaluators/`, `src/io/`)**:
   - **TSI (`structural-lint.ts`)**: 26-neighbor grounding, sky-raycast roof leaks, doorway clearance, stair headroom, 3D walkability BFS.
   - **FCS (`functional-features.ts` + `room-topology.ts`)**: Bounding volume, semantic tagging, doors, glass, lights, stairs, material diversity, interior floor lighting coverage.
   - **ELP (`edit-locality.ts`)**: Preservation recall, 100% protected-module isolation, and preservation-gated defect resolution.
   - **AGS (`geometric-richness.ts`)**: Deterministic Architectural Geometric Sophistication (0–100) measuring sub-block trim ratio, 4-facade depth relief, 3-view silhouette non-boxiness, and material Shannon entropy — with `minimal_box` tagging and optional `minAgsScore` hard-gating.
   - **Spatial Similarity (`spatial-similarity.ts`)**: Translation-aligned 3D Occupancy IoU, 3-view Orthographic Silhouette IoU, symmetric surface Chamfer distance, and palette cosine similarity (`--with-similarity`).
   - **VLM-as-a-Judge (`render-ortho.ts`, `render-png.ts`, `vlm-judge.ts`)**: Zero-dependency 4-panel SVG (`blueprint.svg`) and pure-Node PNG (`preview.png`) renderers feeding multi-view rubric scoring with Hierarchical Validity gating (`judge`) and swapped-order blind pairwise Elo (`judge-pairwise`).
   - **Statistics & Paper Tables (`stats.ts`, `trajectory-analytics.ts`, `latex-export.ts`)**: Unbiased `pass@k`, 95% Wilson CI, token cost estimation, git/Node/dataset fingerprints, exact McNemar A/B diffs (`compare`), trajectory recovery analytics (`inspect-run`), ranked Markdown leaderboard (`leaderboard`), and camera-ready LaTeX `booktabs` export (`export-latex`).
4. **Resilient Inference Runner, Declarative Ablation Matrix & Containerized Runtime (`src/runners/`, `experiments/`, `Dockerfile`)**:
   - Exponential backoff retry on HTTP 429/5xx, request timeouts, per-task error isolation, bounded concurrency, multi-sample `--n-samples=k`, and append-only `--resume` with automatic compaction.
   - Declarative multi-configuration matrix runner (`src/cli.ts matrix --config=experiments/baseline-matrix.json`) and non-root `node:22-slim` `Dockerfile`.

## Directory Layout

```text
chisel-bench/
├── package.json                           # Standalone ESM package & CLI scripts
├── tsconfig.json                          # Standalone strict TypeScript config
├── Dockerfile                             # Minimal non-root node:22-slim runtime
├── DATASET_CARD.md                        # NeurIPS-style dataset documentation & protocol card
├── .github/workflows/ci.yml               # GitHub Actions CI (validate, matrix, typecheck, test)
├── dataset/
│   ├── manifest.json                      # Dataset v1.0.0 split index & SHA-256 hashes
│   ├── task.schema.json                   # JSON Schema (Draft 2020-12) for task.json
│   ├── prediction.schema.json             # JSON Schema (Draft 2020-12) for predictions.jsonl
│   ├── instances.jsonl                    # HuggingFace-compatible flat JSONL export
│   └── tasks/<track>/<id>/                # task.json + init.js/init.schem + reference.js
├── experiments/
│   └── baseline-matrix.json               # Sample multi-config ablation matrix
├── sdk/python/chisel_env.py               # Zero-dependency Python Gym/Agent client over NDJSON stdio
├── src/
│   ├── engine/                            # Frozen v1.0 zero-dependency voxel sandbox, DSL, linter & .schem codec
│   ├── schema/{types,validate}.ts         # Core types + strict runtime schema validators
│   ├── dataset/{loader,validator}.ts      # Data loader, SHA-256 verification, JSONL export & audit
│   ├── env/                               # ChiselEnv, tool-protocol, worker isolate & stdio RPC server
│   ├── agents/                            # Pluggable ChiselAgentAdapter interface & runner
│   ├── evaluators/                        # Verifier plugins + AGS + VLM judge + stats & LaTeX export
│   ├── pipeline/fault-injector.ts         # Reproducible .schem/.litematic fault-injection synthesizer
│   ├── io/                                # JSONL store, .schem exporter, 4-panel SVG & pure-Node PNG renderers
│   ├── runners/                           # Resilient openai-runner + declarative matrix-runner
│   └── cli.ts                             # 15 CLI commands
├── runs/                                  # Reference leaderboard.md & tables.tex
└── chisel-bench.test.ts                   # 31-test Vitest unit + E2E + isolation + VLM judge + matrix suite
```

## Quick Start (Zero `npm install` Required for CLI)

Requires **Node.js `>=22.18`**.

```sh
# 1. Audit dataset integrity (schema, SHA-256 manifest, planted defects, gold 100%, anti-gaming)
npm run validate

# 2. Offline baseline scoring (with --isolated worker sandbox & .schem / SVG / PNG export)
npm run eval:ref
npm run eval:naive

# 3. Paired A/B ablation diff with task flips & exact McNemar p-value
node --no-warnings --experimental-strip-types src/cli.ts compare \
  --run-a=runs/baseline_naive --run-b=runs/baseline_reference

# 4. Aggregate runs into a ranked Markdown leaderboard & camera-ready LaTeX tables
npm run leaderboard
npm run export-latex

# 5. Run an OpenAI-compatible model (tool_calling or json_loop) with concurrency, pass@k & --resume
DEEPSEEK_API_KEY=... node --no-warnings --experimental-strip-types src/cli.ts run \
  --model=deepseek-chat --agent-mode=tool_calling --split=test \
  --regime=full_dsl --feedback=lint_slice2d --max-turns=5 --concurrency=2 --isolated --resume

# 6. Run a declarative multi-configuration ablation matrix
npm run matrix:dry

# 7. Run Vitest regression suite & strict TypeScript typecheck (devDependencies only)
npm install
npm run typecheck
npm test
```

## Docker Usage

```sh
docker build -t chisel-bench:1.0 .
docker run --rm chisel-bench:1.0 validate
```
