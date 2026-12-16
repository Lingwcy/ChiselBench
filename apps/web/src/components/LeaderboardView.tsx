"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, Code2, Copy, Play, RefreshCw } from "lucide-react";
import type { RunListItem } from "@/lib/types";
import { Button, Dialog, IconButton, SelectMenu } from "./md3";

type SortKey = "strictPass" | "composite" | "ags" | "tsi" | "cost";

export function LeaderboardView(props: {
  readonly runs: readonly RunListItem[];
  readonly onRefresh: () => void;
  readonly onInspectRun: (runId: string) => void;
  readonly onOpenRunDialog?: () => void;
  readonly onNotify: (msg: string) => void;
  readonly compact?: boolean;
}) {
  const [sortBy, setSortBy] = useState<SortKey>("strictPass");
  const [latexOpen, setLatexOpen] = useState(false);

  // Only real evaluated models belong on the Leaderboard (exclude synthetic sanity baselines)
  const modelRuns = useMemo(() => {
    const models = props.runs.filter((r) => !r.isBaseline);
    return [...models].sort((a, b) => {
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
  }, [props.runs, sortBy]);

  const hasAnyVlm = modelRuns.some((r) => r.vlmGatedAesthetic !== undefined);

  const latexSnippet = useMemo(() => {
    const rows = modelRuns.map((r) => {
      const o = r.summary.overall;
      const ci = r.stats
        ? `[${r.stats.wilson95CI[0].toFixed(1)}, ${r.stats.wilson95CI[1].toFixed(1)}]`
        : "---";
      return `\\texttt{${r.summary.label.replaceAll("_", "\\_")}} & \\texttt{${r.summary.regime.replaceAll("_", "\\_")}} & ${r.summary.taskCount} & ${o.strictPassRate.toFixed(1)} & ${ci} & ${o.meanTsi.toFixed(1)} & ${o.meanFcs.toFixed(1)} & ${(o.meanElp ?? 0).toFixed(1)} & ${(o.meanAgs ?? 0).toFixed(1)} & \\textbf{${o.meanComposite.toFixed(1)}} \\\\`;
    });
    return [
      "\\begin{table*}[t]",
      "\\centering\\small",
      "\\begin{tabular}{llrrrrrrrr}",
      "\\toprule",
      "Model & Regime & $N$ & Strict Pass (\\%) & 95\\% CI & TSI & FCS & ELP & AGS & Composite \\\\",
      "\\midrule",
      ...rows,
      "\\bottomrule",
      "\\end{tabular}",
      "\\end{table*}",
    ].join("\n");
  }, [modelRuns]);

  const handleCopyLatex = async () => {
    await navigator.clipboard.writeText(latexSnippet);
    props.onNotify("已复制 LaTeX 表格代码");
    setLatexOpen(false);
  };

  return (
    <section className="clean-section">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
          marginBottom: 20,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <h2 style={{ fontSize: props.compact ? 18 : 22, fontWeight: 600, letterSpacing: "-0.02em" }}>
            Leaderboard
          </h2>
          <span style={{ fontSize: 13, color: "var(--md-on-surface-muted)" }} className="tabular">
            {modelRuns.length} Models
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <SelectMenu<SortKey>
            value={sortBy}
            onChange={setSortBy}
            align="right"
            options={[
              { value: "strictPass", label: "Strict Pass 优先" },
              { value: "composite", label: "Composite 优先" },
              { value: "ags", label: "AGS 几何分优先" },
              { value: "tsi", label: "TSI 结构分优先" },
              { value: "cost", label: "成本由低到高" },
            ]}
          />

          <IconButton label="导出 LaTeX 表格" tonal onClick={() => setLatexOpen(true)}>
            <Code2 size={16} />
          </IconButton>
          <IconButton label="刷新记录" tonal onClick={props.onRefresh}>
            <RefreshCw size={15} />
          </IconButton>
        </div>
      </div>

      {modelRuns.length === 0 ? (
        <div
          className="tonal-surface"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 14,
            textAlign: "center",
            padding: "56px 24px",
            color: "var(--md-on-surface-variant)",
          }}
        >
          <p style={{ fontSize: 14 }}>暂无大模型实测记录，发起你的首次评测即可生成榜单。</p>
          {props.onOpenRunDialog && (
            <Button variant="filled" size="sm" onClick={props.onOpenRunDialog}>
              <Play size={13} />
              新建评测
            </Button>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="m3-table">
            <thead>
              <tr>
                <th style={{ width: 42 }}>#</th>
                <th>Model</th>
                <th>Regime</th>
                <th className="num-col">N</th>
                <th className="num-col">Strict Pass</th>
                <th className="num-col">95% CI</th>
                <th className="num-col">TSI</th>
                <th className="num-col">FCS</th>
                <th className="num-col">ELP</th>
                <th className="num-col">AGS</th>
                {hasAnyVlm && <th className="num-col">VLM</th>}
                <th className="num-col">Composite</th>
                <th className="num-col">Cost</th>
                <th style={{ width: 44 }}></th>
              </tr>
            </thead>
            <tbody>
              {modelRuns.map((item, idx) => {
                const o = item.summary.overall;
                const ci = item.stats
                  ? `${item.stats.wilson95CI[0]}–${item.stats.wilson95CI[1]}%`
                  : "—";
                return (
                  <tr
                    key={item.runId}
                    style={{ cursor: "pointer" }}
                    onClick={() => props.onInspectRun(item.runId)}
                  >
                    <td className="tabular" style={{ color: "var(--md-on-surface-muted)", fontWeight: 500 }}>
                      {idx + 1}
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <span style={{ fontWeight: 600 }}>{item.summary.label}</span>
                        <span
                          style={{
                            fontSize: 12,
                            fontFamily: "var(--font-mono)",
                            color: "var(--md-on-surface-muted)",
                          }}
                        >
                          {item.runId}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="pill pill-neutral">{item.summary.regime}</span>
                    </td>
                    <td className="num-col">{item.summary.taskCount}</td>
                    <td className="num-col">
                      <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                        <strong style={{ color: o.strictPassRate >= 50 ? "var(--md-accent-green)" : "var(--md-on-surface)" }}>
                          {o.strictPassRate.toFixed(1)}%
                        </strong>
                        <div
                          style={{
                            width: 64,
                            height: 4,
                            borderRadius: 99,
                            background: "var(--md-surface-container-high)",
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, o.strictPassRate)}%`,
                              height: "100%",
                              borderRadius: 99,
                              background: o.strictPassRate >= 50 ? "var(--md-accent-green)" : "var(--md-accent-blue)",
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="num-col" style={{ fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>
                      {ci}
                    </td>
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
                    <td className="num-col" style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>
                      {item.estimatedCostUsd > 0 ? `$${item.estimatedCostUsd.toFixed(4)}` : "$0.00"}
                    </td>
                    <td className="num-col">
                      <IconButton
                        label="查看报告"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onInspectRun(item.runId);
                        }}
                      >
                        <ArrowUpRight size={16} />
                      </IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={latexOpen}
        onClose={() => setLatexOpen(false)}
        title="导出 LaTeX 表格"
        subtitle="可直接粘贴至论文（需 booktabs 宏包）"
        maxWidth={680}
        footer={
          <>
            <span style={{ fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>
              共 {modelRuns.length} 个模型
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="text" onClick={() => setLatexOpen(false)}>
                关闭
              </Button>
              <Button variant="filled" onClick={handleCopyLatex} disabled={modelRuns.length === 0}>
                <Copy size={14} />
                复制代码
              </Button>
            </div>
          </>
        }
      >
        <pre className="code-preview" style={{ whiteSpace: "pre", maxHeight: 360 }}>
          {latexSnippet}
        </pre>
      </Dialog>
    </section>
  );
}
