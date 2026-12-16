import type { BenchmarkTrack } from "../schema/types.ts";
import type { LeaderboardEntry } from "./stats.ts";

function escapeLatex(text: string): string {
  return text
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([_&#%${}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function fmtBest(val: number, best: number, suffix = ""): string {
  const s = `${val.toFixed(1)}${suffix}`;
  return val >= best ? `\\textbf{${s}}` : s;
}

function sortEntries(entries: readonly LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.summary.overall.strictPassRate !== a.summary.overall.strictPassRate) {
      return b.summary.overall.strictPassRate - a.summary.overall.strictPassRate;
    }
    return b.summary.overall.meanComposite - a.summary.overall.meanComposite;
  });
}

/**
 * Exports a camera-ready LaTeX `booktabs` leaderboard table directly from verified run summaries
 * and 95% Wilson CIs — eliminating manual transcription errors in academic manuscripts.
 */
export function exportLeaderboardLatex(
  entries: readonly LeaderboardEntry[],
  options: {
    readonly caption?: string;
    readonly label?: string;
  } = {},
): string {
  const sorted = sortEntries(entries);
  const hasVlm = sorted.some((e) => e.vlmGatedAesthetic !== undefined);

  const bestPass = Math.max(...sorted.map((e) => e.summary.overall.strictPassRate), -1);
  const bestAgs = Math.max(...sorted.map((e) => e.summary.overall.meanAgs ?? -1), -1);
  const bestVlm = Math.max(...sorted.map((e) => e.vlmGatedAesthetic ?? -1), -1);
  const bestComp = Math.max(...sorted.map((e) => e.summary.overall.meanComposite), -1);
  const caption =
    options.caption ?? "ChiselBench v1.0 overall evaluation results with 95\\% Wilson confidence intervals.";
  const label = options.label ?? "tab:chiselbench-main";

  const rows = sorted.map((entry) => {
    const o = entry.summary.overall;
    const ci = entry.stats
      ? `[${entry.stats.wilson95CI[0].toFixed(1)}, ${entry.stats.wilson95CI[1].toFixed(1)}]`
      : "---";
    const elp = o.meanElp !== undefined ? o.meanElp.toFixed(1) : "---";
    const ags = o.meanAgs !== undefined ? fmtBest(o.meanAgs, bestAgs) : "---";
    const vlm = entry.vlmGatedAesthetic !== undefined ? fmtBest(entry.vlmGatedAesthetic, bestVlm) : "---";
    const cols = [
      `\\texttt{${escapeLatex(entry.summary.label)}}`,
      `\\texttt{${escapeLatex(entry.summary.regime)}}`,
      String(entry.summary.taskCount),
      fmtBest(o.strictPassRate, bestPass),
      ci,
      o.esrRate.toFixed(1),
      o.meanTsi.toFixed(1),
      o.meanFcs.toFixed(1),
      elp,
      ags,
      ...(hasVlm ? [vlm] : []),
      fmtBest(o.meanComposite, bestComp),
    ];
    return cols.join(" & ");
  });

  const colSpec = hasVlm ? "llrrrrrrrrrrr" : "llrrrrrrrrrr";
  const header = hasVlm
    ? "Model / Run & Regime & $N$ & Strict Pass (\\%) & 95\\% CI & ESR (\\%) & TSI & FCS & ELP & AGS & VLM & Composite \\\\"
    : "Model / Run & Regime & $N$ & Strict Pass (\\%) & 95\\% CI & ESR (\\%) & TSI & FCS & ELP & AGS & Composite \\\\";

  return [
    "\\begin{table*}[t]",
    "\\centering",
    "\\small",
    `\\caption{${caption}}`,
    `\\label{${label}}`,
    `\\begin{tabular}{${colSpec}}`,
    "\\toprule",
    header,
    "\\midrule",
    ...rows.map((r) => `${r} \\\\`),
    "\\bottomrule",
    "\\end{tabular}",
    "\\end{table*}",
    "",
  ].join("\n");
}

/**
 * Exports a per-track composite & strict-pass LaTeX `booktabs` breakdown table across runs,
 * sorted consistently with `exportLeaderboardLatex`.
 */
export function exportTrackBreakdownLatex(
  entries: readonly LeaderboardEntry[],
  options: {
    readonly caption?: string;
    readonly label?: string;
  } = {},
): string {
  const sorted = sortEntries(entries);
  const tracks: readonly BenchmarkTrack[] = [
    "arch_gen",
    "spatial_repair",
    "modular_edit",
    "organic_sculpt",
  ];
  const caption =
    options.caption ?? "ChiselBench v1.0 per-track breakdown (Strict Pass \\% / Composite).";
  const label = options.label ?? "tab:chiselbench-tracks";

  const rows = sorted.map((entry) => {
    const byTrack = new Map(entry.summary.byTrack.map((t) => [t.track, t]));
    const cells = tracks.map((tr) => {
      const t = byTrack.get(tr);
      return t ? `${t.strictPassRate.toFixed(1)} / ${t.meanComposite.toFixed(1)}` : "---";
    });
    return [
      `\\texttt{${escapeLatex(entry.summary.label)}}`,
      ...cells,
      `${entry.summary.overall.strictPassRate.toFixed(1)} / \\textbf{${entry.summary.overall.meanComposite.toFixed(1)}}`,
    ].join(" & ");
  });

  return [
    "\\begin{table*}[t]",
    "\\centering",
    "\\small",
    `\\caption{${caption}}`,
    `\\label{${label}}`,
    "\\begin{tabular}{lccccc}",
    "\\toprule",
    "Model / Run & Arch Gen & Spatial Repair & Modular Edit & Organic Sculpt & Overall \\\\",
    "\\midrule",
    ...rows.map((r) => `${r} \\\\`),
    "\\bottomrule",
    "\\end{tabular}",
    "\\end{table*}",
    "",
  ].join("\n");
}
