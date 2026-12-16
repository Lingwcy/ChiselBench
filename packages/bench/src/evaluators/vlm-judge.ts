import fs from "node:fs";
import path from "node:path";
import type { ChiselBenchTask, EvaluationRecord } from "../schema/types.ts";

export type VlmRubricScores = {
  /** Overall proportion, massing, and non-boxy silhouette quality (1-5). */
  readonly silhouette_and_massing: number;
  /** Architectural depth, roof overhangs, window/door framing, trim detail (1-5). */
  readonly facade_articulation: number;
  /** Palette contrast, material coherence, and surface richness (1-5). */
  readonly material_harmony: number;
  /** Visual fidelity to the architectural style & intent requested in the prompt (1-5). */
  readonly prompt_style_fidelity: number;
};

export type VlmSingleJudgment = {
  readonly instance_id: string;
  readonly judgeModel: string;
  readonly scores: VlmRubricScores;
  /** Unweighted mean normalized to [0, 100]. */
  readonly rawAestheticScore: number;
  /**
   * Hierarchical Validity gated score (NeurIPS 2025 pattern):
   * full score when `strictPass=true`, halved when engineering constraints failed.
   */
  readonly gatedAestheticScore: number;
  readonly strictPass: boolean;
  readonly rationale: string;
};

export type VlmRunJudgeSummary = {
  readonly judgeModel: string;
  readonly judgedTasks: number;
  readonly meanRawAesthetic: number;
  readonly meanGatedAesthetic: number;
  readonly meanByDimension: VlmRubricScores;
  readonly judgments: readonly VlmSingleJudgment[];
};

export type PairwiseWinner = "A" | "B" | "tie";

export type VlmPairwiseItem = {
  readonly instance_id: string;
  readonly pass1Winner: PairwiseWinner;
  readonly pass2Winner: PairwiseWinner;
  /** True when swapped-order evaluation (A,B) and (B,A) agree on the same candidate. */
  readonly positionConsistent: boolean;
  readonly finalWinner: PairwiseWinner;
  readonly rationale: string;
};

export type VlmPairwiseSummary = {
  readonly judgeModel: string;
  readonly labelA: string;
  readonly labelB: string;
  readonly comparedTasks: number;
  readonly winsA: number;
  readonly winsB: number;
  readonly ties: number;
  readonly winRateAPct: number;
  readonly winRateBPct: number;
  /** Percentage of pairs where A/B and B/A swapped passes agreed (position-bias audit). */
  readonly positionConsistencyPct: number;
  /** GPTEval3D-style Elo ratings (initial 1000, K=32). */
  readonly eloA: number;
  readonly eloB: number;
  readonly items: readonly VlmPairwiseItem[];
};

export type VlmJudgeClientOptions = {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  readonly fetchImpl?: typeof fetch;
};

function clampScore(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(5, Math.round(n * 10) / 10));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function loadPngDataUri(pngPath: string): string {
  const bytes = fs.readFileSync(pngPath);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fence = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(trimmed);
  const candidate = fence ? fence[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error(`VLM judge returned non-JSON response: ${trimmed.slice(0, 160)}`);
  }
}

function isRetryableVlmStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 504);
}

async function callVisionJudge(
  client: VlmJudgeClientOptions,
  systemPrompt: string,
  userContent: ReadonlyArray<
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
  >,
): Promise<Record<string, unknown>> {
  const fetchFn = client.fetchImpl ?? fetch;
  const url = `${client.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const maxRetries = client.maxRetries ?? 3;
  const baseDelayMs = client.retryBaseDelayMs ?? 400;
  let lastErr: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetchFn(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${client.apiKey}`,
        },
        body: JSON.stringify({
          model: client.model,
          temperature: 0,
          max_tokens: 512,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userContent },
          ],
        }),
        signal: AbortSignal.timeout(client.timeoutMs ?? 60_000),
      });
      if (!resp.ok) {
        const err = new Error(
          `VLM judge API error (${resp.status}): ${(await resp.text()).slice(0, 240)}`,
        );
        if (isRetryableVlmStatus(resp.status) && attempt < maxRetries) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt)));
          continue;
        }
        throw err;
      }
      const data = (await resp.json()) as {
        readonly choices?: ReadonlyArray<{ readonly message?: { readonly content?: string | null } }>;
      };
      return extractJsonObject(data.choices?.[0]?.message?.content ?? "");
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      lastErr = error;
      const nonRetryableHttp =
        /VLM judge API error \(4\d\d\)/.test(error.message) &&
        !error.message.includes("(408)") &&
        !error.message.includes("(429)");
      if (attempt < maxRetries && !nonRetryableHttp) {
        await new Promise((r) => setTimeout(r, baseDelayMs * Math.pow(2, attempt)));
        continue;
      }
      throw error;
    }
  }
  throw lastErr ?? new Error("VLM judge API request failed after retries.");
}

const SINGLE_RUBRIC_SYSTEM_PROMPT = `You are a strict 3D architectural critic evaluating a Minecraft voxel build shown in a 4-panel orthographic + isometric image (Top Plan, Isometric 3D, Front Elevation, Side Elevation).
Penalize defensive "minimal boxes" (flat walls, flat roofs, zero trim/overhangs, monotone slabs).
Score each dimension from 1 (poor/minimal box) to 5 (publication-grade architectural craft):
- silhouette_and_massing: proportion, roof/tower profile, non-boxy 3D massing
- facade_articulation: depth relief, eaves/overhangs, window/door framing, trim details
- material_harmony: coherent multi-material palette and visual contrast
- prompt_style_fidelity: how faithfully the visual design captures the requested architectural theme
Return ONLY valid JSON:
{"silhouette_and_massing":1..5,"facade_articulation":1..5,"material_harmony":1..5,"prompt_style_fidelity":1..5,"rationale":"1 concise sentence"}`;

/**
 * Runs multi-view VLM-as-a-Judge rubric evaluation on a completed run directory (requires
 * `artifacts/<id>/preview.png` exported via `--export-artifacts`) with NeurIPS-2025-style
 * Hierarchical Validity gating.
 */
export async function judgeSingleRunWithVlm(params: {
  readonly runDir: string;
  readonly tasks: readonly ChiselBenchTask[];
  readonly evaluations: readonly EvaluationRecord[];
  readonly client: VlmJudgeClientOptions;
}): Promise<VlmRunJudgeSummary> {
  const { runDir, tasks, evaluations, client } = params;
  const evalById = new Map(evaluations.map((e) => [e.instance_id, e]));
  const judgments: VlmSingleJudgment[] = [];

  for (const task of tasks) {
    const pngPath = path.join(runDir, "artifacts", task.id, "preview.png");
    if (!fs.existsSync(pngPath)) continue;
    const evalRec = evalById.get(task.id);
    const strictPass = evalRec?.strictPass ?? false;

    const raw = await callVisionJudge(client, SINGLE_RUBRIC_SYSTEM_PROMPT, [
      {
        type: "text",
        text: `Task (${task.track} / ${task.difficulty}): ${task.title}\nPrompt: ${task.prompt}\nEvaluate the 4-panel build image below.`,
      },
      { type: "image_url", image_url: { url: loadPngDataUri(pngPath) } },
    ]);

    const scores: VlmRubricScores = {
      silhouette_and_massing: clampScore(raw.silhouette_and_massing),
      facade_articulation: clampScore(raw.facade_articulation),
      material_harmony: clampScore(raw.material_harmony),
      prompt_style_fidelity: clampScore(raw.prompt_style_fidelity),
    };
    const mean1to5 =
      (scores.silhouette_and_massing +
        scores.facade_articulation +
        scores.material_harmony +
        scores.prompt_style_fidelity) /
      4;
    const rawAestheticScore = round1(((mean1to5 - 1) / 4) * 100);
    const gatedAestheticScore = strictPass ? rawAestheticScore : round1(rawAestheticScore * 0.5);

    judgments.push({
      instance_id: task.id,
      judgeModel: client.model,
      scores,
      rawAestheticScore,
      gatedAestheticScore,
      strictPass,
      rationale: typeof raw.rationale === "string" ? raw.rationale : "",
    });
  }

  const n = judgments.length;
  const meanOf = (fn: (j: VlmSingleJudgment) => number) =>
    n === 0 ? 0 : round1(judgments.reduce((s, j) => s + fn(j), 0) / n);

  return {
    judgeModel: client.model,
    judgedTasks: n,
    meanRawAesthetic: meanOf((j) => j.rawAestheticScore),
    meanGatedAesthetic: meanOf((j) => j.gatedAestheticScore),
    meanByDimension: {
      silhouette_and_massing: meanOf((j) => j.scores.silhouette_and_massing),
      facade_articulation: meanOf((j) => j.scores.facade_articulation),
      material_harmony: meanOf((j) => j.scores.material_harmony),
      prompt_style_fidelity: meanOf((j) => j.scores.prompt_style_fidelity),
    },
    judgments,
  };
}

const PAIRWISE_SYSTEM_PROMPT = `You are a blind 3D architectural judge comparing Candidate 1 (first image) vs Candidate 2 (second image) for the same architectural prompt.
Each image shows 4 views (Top Plan, Isometric 3D, Front Elevation, Side Elevation).
Prefer richer architectural silhouette, facade depth/trim, material harmony, and style fidelity over plain minimal boxes.
Return ONLY valid JSON:
{"winner":"1"|"2"|"tie","rationale":"1 concise sentence"}`;

function parsePairwiseChoice(raw: Record<string, unknown>): "1" | "2" | "tie" {
  const w = String(raw.winner ?? "tie").trim().toLowerCase();
  if (w === "1" || w === "a" || w === "left") return "1";
  if (w === "2" || w === "b" || w === "right") return "2";
  return "tie";
}

/**
 * Position-bias-mitigated blind pairwise VLM judge (GPTEval3D / Chatbot Arena pattern):
 * runs BOTH `(A, B)` and swapped `(B, A)` passes per task, awards a win only when both passes
 * agree, and computes Elo ratings + position consistency rate.
 */
export async function judgePairwiseRunsWithVlm(params: {
  readonly labelA: string;
  readonly runDirA: string;
  readonly labelB: string;
  readonly runDirB: string;
  readonly tasks: readonly ChiselBenchTask[];
  readonly client: VlmJudgeClientOptions;
}): Promise<VlmPairwiseSummary> {
  const { labelA, runDirA, labelB, runDirB, tasks, client } = params;
  const items: VlmPairwiseItem[] = [];
  let winsA = 0;
  let winsB = 0;
  let ties = 0;
  let consistentCount = 0;
  let eloA = 1000;
  let eloB = 1000;
  const K = 32;

  for (const task of tasks) {
    const pngA = path.join(runDirA, "artifacts", task.id, "preview.png");
    const pngB = path.join(runDirB, "artifacts", task.id, "preview.png");
    if (!fs.existsSync(pngA) || !fs.existsSync(pngB)) continue;

    const uriA = loadPngDataUri(pngA);
    const uriB = loadPngDataUri(pngB);
    const header = `Task (${task.track}): ${task.title}\nPrompt: ${task.prompt}\nCompare Candidate 1 vs Candidate 2.`;

    // Pass 1: Candidate 1 = A, Candidate 2 = B
    const r1 = await callVisionJudge(client, PAIRWISE_SYSTEM_PROMPT, [
      { type: "text", text: header },
      { type: "image_url", image_url: { url: uriA } },
      { type: "image_url", image_url: { url: uriB } },
    ]);
    const c1 = parsePairwiseChoice(r1);
    const pass1Winner: PairwiseWinner = c1 === "1" ? "A" : c1 === "2" ? "B" : "tie";

    // Pass 2 (swapped order): Candidate 1 = B, Candidate 2 = A
    const r2 = await callVisionJudge(client, PAIRWISE_SYSTEM_PROMPT, [
      { type: "text", text: header },
      { type: "image_url", image_url: { url: uriB } },
      { type: "image_url", image_url: { url: uriA } },
    ]);
    const c2 = parsePairwiseChoice(r2);
    const pass2Winner: PairwiseWinner = c2 === "1" ? "B" : c2 === "2" ? "A" : "tie";

    const positionConsistent = pass1Winner === pass2Winner;
    if (positionConsistent) consistentCount++;

    const finalWinner: PairwiseWinner = positionConsistent ? pass1Winner : "tie";
    let scoreA = 0.5;
    if (finalWinner === "A") {
      winsA++;
      scoreA = 1;
    } else if (finalWinner === "B") {
      winsB++;
      scoreA = 0;
    } else {
      ties++;
    }

    const expectedA = 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
    eloA += K * (scoreA - expectedA);
    eloB += K * (1 - scoreA - (1 - expectedA));

    items.push({
      instance_id: task.id,
      pass1Winner,
      pass2Winner,
      positionConsistent,
      finalWinner,
      rationale: typeof r1.rationale === "string" ? r1.rationale : "",
    });
  }

  const n = items.length;
  return {
    judgeModel: client.model,
    labelA,
    labelB,
    comparedTasks: n,
    winsA,
    winsB,
    ties,
    winRateAPct: n === 0 ? 0 : round1((winsA / n) * 100),
    winRateBPct: n === 0 ? 0 : round1((winsB / n) * 100),
    positionConsistencyPct: n === 0 ? 0 : round1((consistentCount / n) * 100),
    eloA: Math.round(eloA),
    eloB: Math.round(eloB),
    items,
  };
}
