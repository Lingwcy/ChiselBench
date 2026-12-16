# ChiselBench (v1.0) — Monorepo

**A Verifiable, Data-Driven Benchmark for Programmatic 3D Architectural Reasoning, Spatial Debugging, and Modular Scene Editing — with a Local Material Design 3 Web Studio**

ChiselBench v1.0 is organized as a clean **Monorepo** (`packages/bench` + `apps/web`) combining a **zero-runtime-dependency** 3D voxel benchmark harness with a modern **Next.js 15 Local Studio** for guided runs, Leaderboard, Pareto Frontier Graphboard, and 4-view architectural blueprint inspection.

## Monorepo Layout

```text
chisel-bench/
├── package.json                           # Root Monorepo workspaces & unified CLI/Web scripts
├── pnpm-workspace.yaml                    # pnpm workspaces config
├── .github/workflows/ci.yml               # GitHub Actions CI (validate, matrix, typecheck, test, web build)
├── packages/
│   └── bench/                             # @chisel-bench/core — Zero-runtime-dependency benchmark harness
│       ├── package.json
│       ├── tsconfig.json
│       ├── Dockerfile                     # Minimal non-root node:22-slim CLI runtime
│       ├── DATASET_CARD.md                # NeurIPS-style dataset documentation & protocol card
│       ├── dataset/                       # 32 symmetric verified tasks (16 dev + 16 test, 4 .schem) + SHA-256 manifest
│       ├── experiments/                   # Declarative multi-config ablation matrix samples
│       ├── sdk/python/chisel_env.py       # Zero-dependency Python Gym/Agent client over NDJSON stdio
│       ├── src/
│       │   ├── engine/                    # Frozen v1.0 zero-dependency voxel sandbox, DSL, linter & .schem codec
│       │   ├── env/                       # ChiselEnv, tool-protocol, worker isolate & stdio RPC server
│       │   ├── evaluators/                # TSI, FCS, ELP, AGS, Spatial Similarity, VLM Judge, Stats & LaTeX export
│       │   ├── runners/                   # Resilient openai-runner + declarative matrix-runner
│       │   └── cli.ts                     # 15 CLI commands
│       └── chisel-bench.test.ts           # 31-test Vitest unit + E2E + isolation + VLM judge + matrix suite
├── apps/
│   └── web/                               # @chisel-bench/web — Next.js 15 Local Benchmark Studio (Material Design 3)
│       ├── src/app/                       # App Router pages & local API routes (/api/overview, /api/runs, /api/compare, /api/execute)
│       ├── src/components/                # Antigravity Hero, Guided Runner, Leaderboard, VALS Pareto Graphboard, Run Inspector
│       └── src/lib/                       # Local run loader, McNemar comparator & live CLI job manager
└── runs/                                  # Shared evaluation outputs, leaderboard.md & tables.tex
```

## Quick Start

Requires **Node.js `>=22.18`**.

### 1. Launch the Local Web Studio (Material Design 3)

```sh
npm install
npm run dev
# Open http://localhost:3000
```

Inside the Web Studio you can:
- **评测引导（Guided Runner）**：One-click dataset validation, offline baselines (`reference-gold` / `naive-box`), or live OpenAI-compatible LLM runs with real-time terminal logs (API keys are passed strictly via ephemeral subprocess env and never written to disk).
- **Leaderboard**：Sortable table with Strict Pass %, 95% Wilson CI, ESR, TSI, FCS, ELP, AGS, optional VLM score, Composite, estimated USD cost, and one-click LaTeX table copy.
- **Graphboard**：VALS-inspired interactive **Pareto Frontier** view (`EFFICIENT` / `INEFFICIENT` quadrants, `LOWEST COST` / `BEST PERFORMANCE` reference lines, zoom/reset controls) + 4-track comparative bar chart.
- **报告与产物（Run Inspector）**：Paired A/B **McNemar** significance comparison, failure taxonomy breakdown, per-task constraint table, and live **4-panel SVG Architectural Blueprint** & **Multi-View PNG** previews.

### 2. Zero-Dependency CLI (No `npm install` Required)

```sh
# Validate all 32 tasks + SHA-256 manifest + planted defects + gold 100% + anti-gaming
npm run validate

# Run offline reference & naive baselines with isolated worker sandbox
npm run eval:ref
npm run eval:naive

# Generate Markdown leaderboard & camera-ready LaTeX tables
npm run leaderboard
npm run export-latex

# Dry-run declarative multi-config ablation matrix
npm run matrix:dry

# Run strict TypeScript check & 31-test Vitest suite
npm run typecheck
npm test
```

## Docker Usage (CLI Runtime)

```sh
docker build -f packages/bench/Dockerfile -t chisel-bench:1.0 .
docker run --rm chisel-bench:1.0 validate
```
