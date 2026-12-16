"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, Check, Copy, RefreshCw, Trophy } from "lucide-react";
import type { RunListItem } from "@/lib/types";

type SortKey = "strictPass" | "composite" | "ags" | "tsi" | "cost";

export function LeaderboardView(props: {
  readonly runs: readonly RunListItem[];
  readonly onRefresh: () => void;
  readonly onInspectRun: (runId: string) => void;
}) {
  const [filter, setFilter] = useState<"all" | "models" | "baselines">("all");
  const [sortBy, setSortBy] = useState<SortKey>("strictPass");
  const [copiedLatex, setCopiedLatex] = useState(false);

  const filtered = useMemo(() => {
    const base = props.runs.filter((r) => {
      if (filter === "models") return !r.isBaseline;
      if (filter === "baselines") return r.isBaseline;
      return true;
    });

    return [...base].sort((a, b) => {
      switch (sortBy) {
        case "composite":
          return b.summary.overall.meanComposite - a.summary.overall.meanComposite;
        case "ags":
          return (b.summary.overall.meanAgs ?? 0) - (a.summary.overall.meanAgs ?? 0);
        case "tsi":
          return b.summary.overall.meanTsi - a.summary.overall.meanTsi;
        case "cost":
          return a.estimatedCostUsd - b.estimatedCostUsd;
        default:
          if (b.summary.overall.strictPassRate !== a.summary.overall.strictPassRate) {
            return b.summary.overall.strictPassRate - a.summary.overall.strictPassRate;
          }
          return b.summary.overall.meanComposite - a.summary.overall.meanComposite;
      }
    });
  }, [props.runs, filter, sortBy]);

  const hasAnyVlm = filtered.some((r) => r.vlmGatedAesthetic !== undefined);

  const handleCopyLatex = async () => {
    const rows = filtered.map((r) => {
      const o = r.summary.overall;
      const ci = r.stats
        ? `[${r.stats.wilson95CI[0].toFixed(1)}, ${r.stats.wilson95CI[1].toFixed(1)}]`
        : "---";
      return `\\texttt{${r.summary.label.replaceAll("_", "\\_")}} & \\texttt{${r.summary.regime.replaceAll("_", "\\_")}} & ${r.summary.taskCount} & ${o.strictPassRate.toFixed(1)} & ${ci} & ${o.meanTsi.toFixed(1)} & ${o.meanFcs.toFixed(1)} & ${(o.meanElp ?? 0).toFixed(1)} & ${(o.meanAgs ?? 0).toFixed(1)} & \\textbf{${o.meanComposite.toFixed(1)}} \\\\`;
    });
    const tex = [
      "\\begin{table*}[t]",
      "\\centering\\small",
      "\\begin{tabular}{llrrrrrrrr}",
      "\\toprule",
      "Model / Run & Regime & $N$ & Strict Pass (\\%) & 95\\% CI & TSI & FCS & ELP & AGS & Composite \\\\",
      "\\midrule",
      ...rows,
      "\\bottomrule",
      "\\end{tabular}",
      "\\end{table*}",
    ].join("\n");
    await navigator.clipboard.writeText(tex);
    setCopiedLatex(true);
    setTimeout(() => setCopiedLatex(false), 1800);
  };

  return (
    <div className="m3-card">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
          marginBottom: 18,
        }}
      >
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
            <Trophy size={19} color="#1a73e8" />
            ChiselBench Leaderboard
          </h2>
          <p style={{ fontSize: 13.5, color: "var(--md-on-surface-variant)", marginTop: 3 }}>
            汇总本地 `runs/` 下所有模型的严格通过率、95% Wilson 置信区间、AGS 防方盒子分与估算成本。
          </p>
        </div>

        <div className="chip-row">
          <button
            className={`m3-chip ${filter === "all" ? "selected" : ""}`}
            onClick={() => setFilter("all")}
          >
            全部 ({props.runs.length})
          </button>
          <button
            className={`m3-chip ${filter === "models" ? "selected" : ""}`}
            onClick={() => setFilter("models")}
          >
            仅模型实测
          </button>
          <button
            className={`m3-chip ${filter === "baselines" ? "selected" : ""}`}
            onClick={() => setFilter("baselines")}
          >
            仅离线基线
          </button>
          <select
            className="m3-select"
            style={{ height: 34, fontSize: 13, borderRadius: 9999 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
          >
            <option value="strictPass">按 Strict Pass 排序</option>
            <option value="composite">按 Composite 排序</option>
            <option value="ags">按 AGS 几何精致度排序</option>
            <option value="tsi">按 TSI 结构分排序</option>
            <option value="cost">按 Cost 由低到高</option>
          </select>
          <button className="btn-pill btn-outlined btn-sm" onClick={handleCopyLatex}>
            {copiedLatex ? <Check size={14} color="#188038" /> : <Copy size={14} />}
            {copiedLatex ? "已复制 LaTeX" : "复制 LaTeX"}
          </button>
          <button className="btn-pill btn-tonal btn-sm" onClick={props.onRefresh}>
            <RefreshCw size={14} />
            刷新
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="m3-card-tonal" style={{ textAlign: "center", padding: 36 }}>
          <p style={{ color: "var(--md-on-surface-variant)" }}>
            当前筛选条件下暂无评测记录。请前往「评测引导」运行离线基线或大模型评测。
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="m3-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Model / Run</th>
                <th>Regime</th>
                <th className="num-col">N</th>
                <th className="num-col">Strict Pass (%)</th>
                <th className="num-col">95% Wilson CI</th>
                <th className="num-col">ESR</th>
                <th className="num-col">TSI</th>
                <th className="num-col">FCS</th>
                <th className="num-col">ELP</th>
                <th className="num-col">AGS</th>
                {hasAnyVlm && <th className="num-col">VLM</th>}
                <th className="num-col">Composite</th>
                <th className="num-col">Est. Cost</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item, idx) => {
                const o = item.summary.overall;
                const ci = item.stats
                  ? `[${item.stats.wilson95CI[0]}%, ${item.stats.wilson95CI[1]}%]`
                  : "—";
                return (
                  <tr key={item.runId}>
                    <td className="tabular" style={{ fontWeight: 600, color: "var(--md-on-surface-variant)" }}>
                      {idx + 1}
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <span style={{ fontWeight: 600 }}>{item.summary.label}</span>
                        <span
                          style={{
                            fontSize: 12,
                            fontFamily: "var(--font-mono)",
                            color: "var(--md-on-surface-variant)",
                          }}
                        >
                          {item.runId}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="status-badge status-neutral">{item.summary.regime}</span>
                    </td>
                    <td className="num-col">{item.summary.taskCount}</td>
                    <td className="num-col">
                      <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                        <strong style={{ color: o.strictPassRate >= 50 ? "#188038" : "var(--md-on-surface)" }}>
                          {o.strictPassRate.toFixed(1)}%
                        </strong>
                        <div
                          style={{
                            width: 72,
                            height: 5,
                            borderRadius: 99,
                            background: "var(--md-surface-container-high)",
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, o.strictPassRate)}%`,
                              height: "100%",
                              background: o.strictPassRate >= 50 ? "#188038" : "#1a73e8",
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="num-col" style={{ fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>
                      {ci}
                    </td>
                    <td className="num-col">{o.esrRate.toFixed(1)}%</td>
                    <td className="num-col">{o.meanTsi.toFixed(1)}</td>
                    <td className="num-col">{o.meanFcs.toFixed(1)}</td>
                    <td className="num-col">{o.meanElp !== undefined ? o.meanElp.toFixed(1) : "—"}</td>
                    <td className="num-col">{o.meanAgs !== undefined ? o.meanAgs.toFixed(1) : "—"}</td>
                    {hasAnyVlm && (
                      <td className="num-col">
                        {item.vlmGatedAesthetic !== undefined ? item.vlmGatedAesthetic.toFixed(1) : "—"}
                      </td>
                    )}
                    <td className="num-col">
                      <strong>{o.meanComposite.toFixed(1)}</strong>
                    </td>
                    <td className="num-col" style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}>
                      {item.estimatedCostUsd > 0 ? `$${item.estimatedCostUsd.toFixed(4)}` : "$0.00"}
                    </td>
                    <td>
                      <button
                        className="btn-pill btn-tonal btn-sm"
                        onClick={() => props.onInspectRun(item.runId)}
                      >
                        详情
                        <ArrowUpRight size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
